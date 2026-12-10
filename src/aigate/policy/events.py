"""Eventos evaluables: un flujo completado con sus endpoints, evidencia y procedencia.

Fuentes admitidas:

* **Replay de una sesión Zeek** (:func:`replay_session`): tupla de red y ``service``
  desde la fila de ``conn.log``; SNI (``ssl.log``) y ``Host`` (``http.log``) unidos por
  ``uid`` y conservados como evidencias distintas; features del artefacto de features desde
  :func:`aigate.features.dataset.session_observations`, unidas por la clave
  ``(session_id, flow_index)`` y comprobadas con ``uid``. El ámbito solo es
  ``historical`` si el manifiesto de **esa** sesión registró punto de observación,
  namespace e IP, y la fila es coherente con ese perímetro (dirección ``outbound`` o
  ``inbound``). Nunca se usan etiquetas experimentales.
* **Fichero JSON/JSONL** (:func:`load_events`): fixtures sintéticos o eventos de otra
  fuente, validados campo a campo.

La evidencia de ámbito nunca es «verificada» en el motor de políticas: ``historical``
(registrada al capturar), ``declared`` (afirmada por el cliente), ``external`` (fuera del
perímetro) o ``unknown``. Solo el laboratorio de red podrá acreditar pertenencia actual.

Scores ML (:func:`score_events`): contrato del clasificador ML (``load_bundle``/``predict``).
Modelo ausente, incompatible o fila inválida → estado explícito, sin score inventado.
"""

from __future__ import annotations

import ipaddress
import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Final

import pandas as pd
import yaml

from aigate.capture.provenance import classify_flow
from aigate.features import schema as feature_schema
from aigate.features.dataset import PROCESSED_ROOT, read_conn, session_observations
from aigate.features.direction import DIRECTIONS, UNKNOWN, Perimeter, classify_direction
from aigate.features.zeek import ZeekLogError, parse_log
from aigate.models import inference
from aigate.policy.rules import CATEGORIES, PROTOCOLS, normalize_domain

PROVENANCES: Final[tuple[str, ...]] = ("historical", "declared", "external", "unknown")
CREDITED_FOR_MATCH: Final[frozenset[str]] = frozenset({"historical"})
ORIGIN_KINDS: Final[tuple[str, ...]] = ("replay", "synthetic", "file")
#: Servicios Zeek que pueden llevar un nombre observable (SNI TLS/QUIC o HTTP Host).
NAME_SERVICES: Final[frozenset[str]] = frozenset({"ssl", "http", "quic"})
COHERENT_DIRECTIONS: Final[frozenset[str]] = frozenset({"outbound", "inbound"})
ML_STATES: Final[tuple[str, ...]] = (
    "ok",
    "absent",
    "incompatible",
    "invalid_input",
    "no_features",
    "disabled",
)
EVENT_KEYS: Final[frozenset[str]] = frozenset(
    {
        "event_id",
        "origin",
        "ts",
        "orig_h",
        "orig_p",
        "resp_h",
        "resp_p",
        "proto",
        "direction",
        "sni",
        "http_host",
        "service",
        "category",
        "scope",
        "features",
        "session_id",
        "flow_index",
        "uid",
    }
)


class EvidenceError(ValueError):
    """Evento, unión o lote de evidencia incoherente; ``key`` identifica el caso."""

    def __init__(self, message: str, key: str | None = None):
        self.key = key
        super().__init__(message if key is None else f"{key}: {message}")


@dataclass(frozen=True)
class ScopeEvidence:
    agent: str | None
    provenance: str
    evidence: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "agent": self.agent,
            "provenance": self.provenance,
            "evidence": self.evidence,
            "credits_current_membership": False,
        }


@dataclass(frozen=True)
class MLEvidence:
    status: str
    reason: str = ""
    score: float | None = None
    predicted_class: int | None = None
    model_threshold: float | None = None
    model_version: str | None = None
    contract_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "reason": self.reason,
            "score": self.score,
            "predicted_class": self.predicted_class,
            "model_threshold": self.model_threshold,
            "model_version": self.model_version,
            "contract_id": self.contract_id,
        }


ML_DISABLED: Final = MLEvidence("disabled", "clasificación ML no solicitada")


@dataclass(frozen=True)
class Event:
    event_id: str
    origin_kind: str
    origin_source: str
    ts: float | None
    orig_h: str | None
    orig_p: int | None
    resp_h: str | None
    resp_p: int | None
    proto: str | None
    direction: str
    sni: str | None
    http_host: str | None
    service: tuple[str, ...]
    category: str | None
    scope: ScopeEvidence
    features: Mapping[str, Any] | None = None
    session_id: str | None = None
    flow_index: int | None = None
    uid: str | None = None

    @property
    def historical(self) -> bool:
        return self.origin_kind in ("replay", "synthetic", "file")

    @property
    def names(self) -> tuple[str, ...]:
        """Nombres observados distintos (SNI y/o Host), ya normalizados."""
        return tuple(dict.fromkeys(n for n in (self.sni, self.http_host) if n))

    @property
    def domain_conflict(self) -> bool:
        return len(self.names) > 1

    @property
    def domain(self) -> str | None:
        """Nombre efectivo: el único observado; ``None`` si falta o si SNI y Host discrepan."""
        return self.names[0] if len(self.names) == 1 else None

    @property
    def name_capable(self) -> bool | None:
        """¿Puede este flujo llevar SNI o Host? ``None`` si no se sabe.

        ``False`` si es ICMP o si Zeek identificó servicios que no transportan nombre
        (p. ej. ``dns``): un selector de dominio es entonces incompatible, no desconocido.
        """
        if self.proto == "icmp":
            return False
        if not self.service:
            return None
        return bool(set(self.service) & NAME_SERVICES)

    def to_dict(self) -> dict[str, Any]:
        return {
            "event_id": self.event_id,
            "origin": {
                "kind": self.origin_kind,
                "source": self.origin_source,
                "historical": self.historical,
            },
            "ts": self.ts,
            "flow": {
                "orig_h": self.orig_h,
                "orig_p": self.orig_p,
                "resp_h": self.resp_h,
                "resp_p": self.resp_p,
                "proto": self.proto,
                "direction": self.direction,
                "session_id": self.session_id,
                "flow_index": self.flow_index,
                "uid": self.uid,
            },
            "observed": {
                "sni": self.sni,
                "http_host": self.http_host,
                "domain": self.domain,
                "domain_conflict": self.domain_conflict,
                "service": list(self.service),
                "category": self.category,
            },
            "scope": self.scope.to_dict(),
        }


def _addr(value: Any, key: str, event_id: str) -> str | None:
    if value in (None, ""):
        return None
    try:
        return str(ipaddress.ip_address(str(value).split("%", 1)[0]))
    except ValueError as error:
        raise EvidenceError(f"{key} inválida {value!r}", event_id) from error


def _port(value: Any, key: str, event_id: str) -> int | None:
    if value in (None, ""):
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 65535:
        raise EvidenceError(f"{key} inválido {value!r}", event_id)
    return value


def _observed_category(resp_h: str | None, domain: str | None) -> str | None:
    """Categoría de servicio por reglas de procedencia v1; ``None`` si falta evidencia."""
    if resp_h is None and domain is None:
        return None
    category = classify_flow(resp_host=resp_h, sni=domain)
    if category == "UNKNOWN_IN_SESSION" and domain is None:
        return None
    return category


def observed_name(value: Any) -> str | None:
    """Normalize an observed SNI/Host: lowercase, no final dot, no port; IP literal → None.

    Raises:
        ValueError: nombre DNS inválido.
    """
    if value in (None, ""):
        return None
    text = str(value).strip()
    if text.startswith("["):  # [IPv6]:puerto
        return None
    if text.count(":") == 1:
        text = text.split(":", 1)[0]
    try:
        ipaddress.ip_address(text)
    except ValueError:
        return normalize_domain(text, allow_wildcard=False)
    return None


def _services(value: Any, event_id: str | None = None) -> tuple[str, ...]:
    if value in (None, ""):
        return ()
    items = value if isinstance(value, list | tuple) else str(value).split(",")
    services = tuple(sorted({str(s).strip().lower() for s in items if str(s).strip()}))
    if not all(s.replace("-", "").replace("_", "").isalnum() for s in services):
        raise EvidenceError(f"service inválido {value!r}", event_id)
    return services


def _single(names: Mapping[str, str | None]) -> str | None:
    """El único nombre observado; ``None`` si no hay ninguno o si SNI y Host discrepan."""
    distinct = {n for n in names.values() if n}
    return distinct.pop() if len(distinct) == 1 else None


def event_from_dict(data: Mapping[str, Any], default_source: str = "") -> Event:
    """Validate one event mapping (fixture or external source)."""
    if not isinstance(data, Mapping):
        raise EvidenceError("un evento debe ser un mapa")
    event_id = data.get("event_id")
    if not (isinstance(event_id, str) and event_id.strip()):
        raise EvidenceError("evento sin event_id")
    unknown = set(data) - EVENT_KEYS
    if unknown:
        raise EvidenceError(f"campos no admitidos {sorted(unknown)}", event_id)
    origin = data.get("origin") or {}
    kind = origin.get("kind", "file")
    if kind not in ORIGIN_KINDS:
        raise EvidenceError(f"origin.kind {kind!r} ∉ {ORIGIN_KINDS}", event_id)
    ts = data.get("ts")
    if ts is not None and (isinstance(ts, bool) or not isinstance(ts, int | float)):
        raise EvidenceError(f"ts inválido {ts!r}", event_id)
    proto = data.get("proto")
    if proto is not None and str(proto).lower() not in PROTOCOLS:
        raise EvidenceError(f"proto {proto!r} ∉ {PROTOCOLS}", event_id)
    direction = data.get("direction") or UNKNOWN
    if direction not in DIRECTIONS:
        raise EvidenceError(f"direction {direction!r} ∉ {DIRECTIONS}", event_id)
    names: dict[str, str | None] = {}
    for key in ("sni", "http_host"):
        try:
            names[key] = observed_name(data.get(key))
        except ValueError as error:
            raise EvidenceError(f"{key}: {error}", event_id) from error
    domain = _single(names)
    resp_h = _addr(data.get("resp_h"), "resp_h", event_id)
    category = data.get("category", ...)
    if category is ...:
        category = _observed_category(resp_h, domain)
    elif category is not None and category not in CATEGORIES:
        raise EvidenceError(f"category {category!r} ∉ {CATEGORIES}", event_id)
    scope_raw = data.get("scope") or {}
    provenance = scope_raw.get("provenance", "unknown")
    if provenance not in PROVENANCES:
        raise EvidenceError(
            f"scope.provenance {provenance!r} ∉ {PROVENANCES}; la pertenencia actual solo la "
            "acredita el laboratorio de red en vivo",
            event_id,
        )
    features = data.get("features")
    if features is not None and not isinstance(features, Mapping):
        raise EvidenceError("features debe ser un mapa", event_id)
    return Event(
        event_id=event_id,
        origin_kind=kind,
        origin_source=str(origin.get("source") or default_source),
        ts=None if ts is None else float(ts),
        orig_h=_addr(data.get("orig_h"), "orig_h", event_id),
        orig_p=_port(data.get("orig_p"), "orig_p", event_id),
        resp_h=resp_h,
        resp_p=_port(data.get("resp_p"), "resp_p", event_id),
        proto=None if proto is None else str(proto).lower(),
        direction=direction,
        sni=names["sni"],
        http_host=names["http_host"],
        service=_services(data.get("service"), event_id),
        category=category,
        scope=ScopeEvidence(
            agent=scope_raw.get("agent"),
            provenance=provenance,
            evidence=str(scope_raw.get("evidence") or provenance),
        ),
        features=features,
        session_id=data.get("session_id"),
        flow_index=data.get("flow_index"),
        uid=data.get("uid"),
    )


def check_unique(events: Sequence[Event]) -> None:
    seen: set[str] = set()
    for event in events:
        if event.event_id in seen:
            raise EvidenceError("clave de evento duplicada", event.event_id)
        seen.add(event.event_id)


def load_events(path: str | Path) -> list[Event]:
    """Load a JSON list, a ``{"events": [...]}`` document, YAML or JSONL."""
    source = Path(path)
    text = source.read_text(encoding="utf-8")
    if source.suffix == ".jsonl":
        items = [json.loads(line) for line in text.splitlines() if line.strip()]
    else:
        loaded = yaml.safe_load(text) if source.suffix in (".yaml", ".yml") else json.loads(text)
        items = loaded.get("events") if isinstance(loaded, Mapping) else loaded
    if not isinstance(items, list):
        raise EvidenceError(f"{source}: se esperaba una lista de eventos")
    events = [event_from_dict(item, default_source=str(source)) for item in items]
    check_unique(events)
    return events


# --- Replay Zeek -------------------------------------------------------------------------


def _uid_map(path: Path, field: str) -> dict[str, str]:
    if not path.is_file():
        return {}
    try:
        log = parse_log(path)
    except ZeekLogError as error:
        raise EvidenceError(f"{path}: {error}") from error
    if field not in log.fields or "uid" not in log.fields:
        return {}
    out: dict[str, str] = {}
    for row in log.rows:
        if row.get("uid") and row.get(field):
            out.setdefault(row["uid"], row[field])
    return out


def _manifest_perimeter(
    manifest: Mapping[str, Any] | None, session_id: str
) -> tuple[dict[str, str], str] | tuple[None, str]:
    """Registered observation point and perimeter of *this* session, or why not."""
    if not manifest:
        return None, "sin manifiesto de captura"
    if manifest.get("session_id") != session_id:
        raise EvidenceError(
            f"el manifiesto es de {manifest.get('session_id')!r}, no de la sesión reproducida",
            session_id,
        )
    missing = [k for k in ("veth_host", "source_namespace", "ns_ip") if not manifest.get(k)]
    if missing:
        return None, f"manifiesto sin {', '.join(missing)}: punto de observación o perímetro"
    return {
        "observation_point": str(manifest["veth_host"]),
        "netns": str(manifest["source_namespace"]),
        "ns_ip": str(ipaddress.ip_interface(str(manifest["ns_ip"])).ip),
    }, ""


def replay_session(
    session_id: str,
    processed_root: str | Path = PROCESSED_ROOT,
    manifest: Mapping[str, Any] | None = None,
    agent: str | None = None,
) -> list[Event]:
    """Events of one captured session, in ``conn.log`` order, with features attached.

    ``manifest`` (v2) debe ser el de ``session_id``. Si registra punto de observación
    (``veth_host``), namespace e IP, las filas coherentes con ese perímetro (``outbound``
    o ``inbound``) reciben ámbito ``historical``; las contradictorias o indeterminadas
    (``internal``, ``external``, ``unknown``) quedan ``unknown``. ``agent`` es el nombre
    de política del perímetro registrado (por defecto, el del namespace). Sin manifiesto
    utilizable, un ``agent`` dado por el usuario queda como ``declared``.

    Raises:
        EvidenceError: el manifiesto corresponde a otra sesión.
    """
    registered, why_not = _manifest_perimeter(manifest, session_id)
    conn = read_conn(session_id, processed_root)
    logdir = Path(processed_root) / session_id / "zeek"
    sni = _uid_map(logdir / "ssl.log", "server_name")
    host = _uid_map(logdir / "http.log", "host")
    perimeter = Perimeter.parse([registered["ns_ip"]]) if registered else None
    events: list[Event] = []
    for index, row in enumerate(conn.rows):
        uid = row.get("uid") or ""
        names = {}
        for key, source in (("sni", sni), ("http_host", host)):
            try:
                names[key] = observed_name(source.get(uid))
            except ValueError:
                names[key] = None
        orig_h, resp_h = row.get("id.orig_h"), row.get("id.resp_h")
        direction = classify_direction(orig_h, resp_h, perimeter) if perimeter else UNKNOWN
        if registered and direction in COHERENT_DIRECTIONS:
            scope = ScopeEvidence(
                agent or registered["netns"],
                "historical",
                f"manifiesto de {session_id}: observado en {registered['observation_point']}, "
                f"netns {registered['netns']}, perímetro {registered['ns_ip']}; flujo {direction}",
            )
        elif registered:
            scope = ScopeEvidence(
                None,
                "unknown",
                f"dirección {direction} incoherente con el perímetro registrado "
                f"{registered['ns_ip']}",
            )
        elif agent:
            scope = ScopeEvidence(agent, "declared", f"ámbito indicado por el usuario; {why_not}")
        else:
            scope = ScopeEvidence(None, "unknown", why_not)
        proto = row.get("proto")
        events.append(
            Event(
                event_id=f"{session_id}:{index}:{uid}",
                origin_kind="replay",
                origin_source=session_id,
                ts=row["ts"],
                orig_h=orig_h,
                orig_p=row.get("id.orig_p"),
                resp_h=resp_h,
                resp_p=row.get("id.resp_p"),
                proto=proto if proto in PROTOCOLS else None,
                direction=direction,
                sni=names["sni"],
                http_host=names["http_host"],
                service=_services(row.get("service")),
                category=_observed_category(resp_h, _single(names)),
                scope=scope,
                session_id=session_id,
                flow_index=index,
                uid=uid,
            )
        )
    observations = session_observations({"session_id": session_id, "label": ""}, processed_root)
    return attach_features(events, observations)


def attach_features(
    events: Sequence[Event], observations: Iterable[Mapping[str, Any]]
) -> list[Event]:
    """Join artefact observations to events by ``(session_id, flow_index)``, checking ``uid``.

    Raises:
        EvidenceError: clave duplicada, observación sin evento, o ``uid`` distinto.
    """
    check_unique(events)
    by_key: dict[tuple[str, int], Mapping[str, Any]] = {}
    for obs in observations:
        key = (str(obs["session_id"]), int(obs["flow_index"]))
        if key in by_key:
            raise EvidenceError("observación duplicada", f"{key[0]}:{key[1]}")
        by_key[key] = obs
    out: list[Event] = []
    for event in events:
        key = (str(event.session_id), event.flow_index)
        obs = by_key.pop(key, None) if event.flow_index is not None else None
        if obs is None:
            raise EvidenceError(
                "sin observación del artefacto de features para el flujo", event.event_id
            )
        if str(obs.get("uid") or "") != str(event.uid or ""):
            raise EvidenceError(
                f"uid incoherente: evento {event.uid!r} ≠ observación {obs.get('uid')!r}",
                event.event_id,
            )
        features = {name: obs[name] for name in feature_schema.MODEL_FEATURES}
        out.append(replace(event, features=features))
    if by_key:
        orphan = next(iter(by_key))
        raise EvidenceError("observación sin evento", f"{orphan[0]}:{orphan[1]}")
    return out


# --- ML ----------------------------------------------------------------------------------


def _frame(rows: dict[str, Mapping[str, Any]]) -> pd.DataFrame:
    return pd.DataFrame.from_dict(
        {key: dict(value) for key, value in rows.items()},
        orient="index",
        columns=list(feature_schema.MODEL_FEATURES),
    )


def score_events(
    events: Sequence[Event], bundle: inference.Bundle | str | Path | None
) -> dict[str, MLEvidence]:
    """ML evidence per ``event_id``; never raises for absent/incompatible model or bad rows.

    Las predicciones se indexan por ``event_id`` (no por posición ni timestamp), así que
    reordenar los eventos no mueve un score a otro flujo.
    """
    check_unique(events)
    if bundle is None:
        return {e.event_id: ML_DISABLED for e in events}
    if not isinstance(bundle, inference.Bundle):
        try:
            bundle = inference.load_bundle(bundle)
        except inference.ModelNotFoundError as error:
            evidence = MLEvidence("absent", f"sin clasificación ML: {error}")
            return {e.event_id: evidence for e in events}
        except inference.IncompatibleModelError as error:
            evidence = MLEvidence("incompatible", f"sin clasificación ML: {error}")
            return {e.event_id: evidence for e in events}
    out: dict[str, MLEvidence] = {}
    rows: dict[str, Mapping[str, Any]] = {}
    for event in events:
        if event.features is None:
            out[event.event_id] = MLEvidence("no_features", "evento sin features del artefacto")
        else:
            rows[event.event_id] = event.features
    if not rows:
        return out
    valid: dict[str, Mapping[str, Any]] = {}
    for key, features in rows.items():
        try:
            if set(features) != set(feature_schema.MODEL_FEATURES):
                raise inference.InvalidInputError(
                    f"features {sorted(set(features) ^ set(feature_schema.MODEL_FEATURES))}"
                )
            inference.validate_features(_frame({key: features}))
        except inference.InvalidInputError as error:
            out[key] = MLEvidence("invalid_input", f"entrada inválida para el modelo: {error}")
        else:
            valid[key] = features
    if valid:
        predictions = inference.predict(bundle, _frame(valid))
        if list(predictions.index) != list(valid):
            raise EvidenceError("predict() no conservó el índice de eventos")
        for key, row in predictions.iterrows():
            out[str(key)] = MLEvidence(
                "ok",
                "",
                float(row["score"]),
                int(row["predicted_class"]),
                float(row["threshold"]),
                str(row["model_version"]),
                str(row["contract_id"]),
            )
    return {e.event_id: out[e.event_id] for e in events}


def load_manifest(path: str | Path) -> dict[str, Any]:
    with Path(path).open(encoding="utf-8") as handle:
        data = yaml.safe_load(handle)
    if not isinstance(data, dict):
        raise EvidenceError(f"{path}: manifiesto no es un mapa")
    return data

"""Carga de tráfico, MONITOR, agregación, filtros de dominio y replay.

No reimplementa el clasificador ML: las decisiones las produce
:func:`aigate.policy.api.run_monitor`; aquí solo se elige la fuente, se guarda su identidad
(huella + procedencia) y se preparan las vistas de lectura (facetas, filtros, reproducción
temporal) sobre esas decisiones.
"""

from __future__ import annotations

import hashlib
import json
import time
from collections import Counter
from pathlib import Path
from typing import Any, Final

from aigate.features.dataset import DatasetError
from aigate.policy import api
from aigate.policy.events import Event, EvidenceError
from aigate.policy.store import PolicyStore, StoreError

from ..config import ConsoleConfig, ConsoleError
from .operations import now_iso
from .revisions import ref_identity
from .sources import LoadedSource, Source, available_sources, inventory_rows

FILTER_KEYS: Final = ("scope", "category", "action", "rule", "protocol", "direction")


def load_traffic(cfg: ConsoleConfig, source: Source, manifest_agent: bool = True) -> LoadedSource:
    """Load a server-listed source; the key is re-validated against the fixed directories.

    ``manifest_agent``: en un replay con manifiesto, nombra el perímetro registrado como
    ``lab-agent`` (como la CLI documentada); si es ``False``, conserva el nombre del netns.
    """
    allowed = {s.id: s for s in available_sources(cfg)}
    if source.id not in allowed:
        raise ConsoleError(f"fuente no disponible: {source.id}")
    notes: list[str] = []
    session = None
    # Un replay del corpus no trae documento de procedencia; `provenance` debe existir siempre.
    provenance: dict[str, Any] | None = None
    try:
        if source.kind == "fixture":
            events = api.load_source(events_path=cfg.fixtures_dir / source.key)
            provenance = _document_provenance(cfg.fixtures_dir / source.key)
        elif source.kind == "upload":
            events = api.load_source(events_path=cfg.uploads_dir / source.key)
            provenance = _document_provenance(cfg.uploads_dir / source.key)
        else:
            manifest = cfg.manifests_dir / f"{source.key}.yaml"
            if not manifest.is_file():
                notes.append("sin manifiesto v2: el ámbito queda unknown (evidencia ausente)")
            events = api.load_source(
                replay=source.key,
                processed_root=cfg.processed_root,
                manifest=manifest if manifest.is_file() else None,
                agent=cfg.agent if manifest_agent else None,
            )
            session = next((r for r in inventory_rows(cfg) if r["session_id"] == source.key), None)
    except (EvidenceError, DatasetError, StoreError, OSError, ValueError) as error:
        raise ConsoleError(f"no se pudo cargar {source.label}: {error}") from error
    if provenance and provenance.get("kind"):
        notes.append(f"procedencia {provenance['kind']}: {provenance.get('note') or 'sin nota'}")
    return LoadedSource(source, events, now_iso(), _fingerprint(events), notes, session, provenance)


def _document_provenance(path: Path) -> dict[str, Any] | None:
    """``provenance`` del documento de eventos (solo JSON objeto), sin romper si falta."""
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError, UnicodeDecodeError:
        return None
    if not isinstance(document, dict):
        return None
    provenance = document.get("provenance")
    return provenance if isinstance(provenance, dict) else None


def _fingerprint(events: list[Event]) -> str:
    canonical = json.dumps(
        [e.to_dict() | {"features": e.features} for e in events], sort_keys=True, default=str
    )
    return hashlib.sha256(canonical.encode()).hexdigest()[:16]


def model_path(cfg: ConsoleConfig, use_model: bool) -> Path | None:
    """Only the fixed ML bundle directory may be loaded (its trust contract applies)."""
    return cfg.model_dir if use_model else None


def monitor(
    store: PolicyStore,
    ref: str,
    loaded: LoadedSource,
    model: Path | None,
    *,
    informative_model: Path | None = None,
) -> dict:
    """MONITOR + la probabilidad informativa por evento (columna «Prob. IA (ML)»).

    ``model`` es lo que el operador declara para las reglas ``kind: ml`` y no cambia; la
    probabilidad se calcula siempre con el bundle del servidor y **no entra en el motor**, así que
    ninguna decisión depende de ella.
    """
    result = api.run_monitor(store, ref, loaded.events, model)
    summary = api.attach_probability(
        api.ml_probability(loaded.events, informative_model), result["decisions"]
    )
    return {
        "key": {"source": loaded.fingerprint, "ref": ref_identity(store, ref)},
        "ml_probability": summary,
    } | result


def category_counts(decisions: list[dict]) -> dict[str, int]:
    counts = Counter(d["observed"]["category"] or "sin evidencia" for d in decisions)
    return dict(counts.most_common())


def evidence_classes(decision: dict, session: dict[str, str] | None) -> list[dict[str, str]]:
    """Distinciones del maestro §2 para un evento, cada una con su procedencia."""
    out: list[dict[str, str]] = []
    category = decision["observed"]["category"]
    if category in ("PROVIDER_API", "PROVIDER_AUX"):
        out.append(
            {
                "class": "Servicio de IA (destino)",
                "basis": f"categoría {category} por provenance-rules-v1 (nombre o IP observados)",
            }
        )
    scope = decision["scope"]
    if scope["provenance"] == "historical" and scope["agent"]:
        out.append(
            {
                "class": "Contexto de agente (histórico)",
                "basis": "perímetro registrado en el manifiesto; no acredita pertenencia actual",
            }
        )
    elif scope["provenance"] == "external":
        out.append({"class": "Fuera del perímetro", "basis": scope["evidence"]})
    ml = decision["ml"]
    if ml["status"] == "ok" and ml["predicted_class"] == 1:
        out.append(
            {
                "class": "Comportamiento agent-like (estadístico)",
                "basis": f"score {ml['score']:.3f} ≥ umbral del modelo {ml['model_threshold']:.3f};"
                " no es identidad ni probabilidad calibrada",
            }
        )
    if session:
        label = session["label"]
        meaning = {
            "AGENT_ASSOCIATED_SESSION": "agente (etiqueta experimental de la sesión)",
            "AUTOMATION_NON_AI": "automatización convencional (etiqueta experimental)",
            "HUMAN_REFERENCE": "referencia humana (etiqueta experimental)",
        }.get(label, f"{label} (etiqueta experimental)")
        out.append(
            {
                "class": meaning,
                "basis": "inventario de la sesión; describe la sesión, no este flujo, y no "
                "acredita identidad",
            }
        )
    if not out:
        out.append({"class": "Desconocido", "basis": "sin evidencia de categoría, ámbito ni ML"})
    return out


# --- filtros y replay (puros) ---------------------------------------------------------------


def facets(decision: dict[str, Any]) -> dict[str, str]:
    """Filterable values of one decision; missing evidence is an explicit value."""
    scope = decision["scope"]
    return {
        "scope": f"{scope['agent'] or 'sin agente'} ({scope['provenance']})",
        "category": decision["observed"]["category"] or "sin evidencia",
        "action": decision["action"],
        "rule": decision["rule_id"] or "por defecto",
        "protocol": decision["flow"]["proto"] or "sin dato",
        "direction": decision["flow"]["direction"],
    }


def facet_options(decisions: list[dict[str, Any]]) -> dict[str, list[str]]:
    values: dict[str, set[str]] = {k: set() for k in FILTER_KEYS}
    for decision in decisions:
        for key, value in facets(decision).items():
            values[key].add(value)
    return {k: sorted(v) for k, v in values.items()}


def filter_decisions(
    decisions: list[dict[str, Any]],
    selected: dict[str, list[str]],
    time_range: tuple[float, float] | None = None,
) -> list[dict[str, Any]]:
    """AND across dimensions, OR within one; an empty selection does not restrict.

    Con intervalo de tiempo, los eventos sin ``ts`` quedan fuera (no se inventa su momento).
    """
    out = []
    for decision in decisions:
        values = facets(decision)
        if any(selected.get(k) and values[k] not in selected[k] for k in FILTER_KEYS):
            continue
        if time_range is not None:
            ts = decision["ts"]
            if ts is None or not time_range[0] <= ts <= time_range[1]:
                continue
        out.append(decision)
    return out


def replay_frame(decisions: list[dict[str, Any]], position: float) -> dict[str, Any]:
    """Decisions revealed after ``position`` seconds of the historical timeline.

    Orden y separaciones relativas de los timestamps; los eventos sin ``ts`` no se
    reproducen (se cuentan aparte). Solo presentación: no instala ni modifica nada.
    """
    timed = sorted((d for d in decisions if d["ts"] is not None), key=lambda d: d["ts"])
    if not timed:
        return {"revealed": [], "duration": 0.0, "untimed": len(decisions), "done": True}
    start = timed[0]["ts"]
    duration = timed[-1]["ts"] - start
    revealed = [d for d in timed if d["ts"] - start <= position]
    return {
        "revealed": revealed,
        "duration": duration,
        "untimed": len(decisions) - len(timed),
        "start": start,
        "done": position >= duration,
    }


def replay_position(started: float | None, offset: float, speed: float) -> float:
    """Replay clock: seconds of the historical source reproduced so far."""
    if started is None:
        return offset
    return offset + max(0.0, time.monotonic() - started) * speed

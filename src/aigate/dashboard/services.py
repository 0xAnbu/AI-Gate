"""Servicios de aplicación de la consola: fuentes, MONITOR/SIMULATE, revisiones y aplicación.

Única capa que la presentación (Streamlit) consume. No reimplementa nada de E5, E6 ni E7.1:

* tráfico y decisiones → :mod:`aigate.policy.api` (``load_source``, ``run_monitor``,
  ``run_simulate``, ``run_plan``, ``run_validate``) y ``score_events`` (contrato E5);
* reglas y revisiones → :class:`~aigate.policy.store.PolicyStore` con precondiciones de
  revisión y versión del borrador;
* aplicación → :class:`~aigate.enforcement.client.EnforcementClient` + el registro de
  :mod:`aigate.dashboard.operations` (confirmación → petición persistida → envío idempotente).

Todo lo que decide qué fichero, transporte, agente o destino se usa sale de la configuración
del servidor (:class:`ConsoleConfig`, variables de entorno), nunca del navegador.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final
from aigate import platform
from aigate.enforcement import demo
from aigate.enforcement.client import (
    EnforcementClient,
    EnforcementUnavailable,
    LocalTransport,
    SudoTransport,
    Transport,
    agent_process,
    build_default_transport,
    expected_effective,
)
from aigate.enforcement.engine import select as select_engine
from aigate.enforcement.helper import CONFIG_PATH, HELPER_VERSION, Enforcer, Rejected, load_config
from aigate.enforcement.nft import PlanError
from aigate.execution import IdentityError, backend_support, identity_backend
from aigate.features.dataset import DatasetError, load_inventory
from aigate.policy import api
from aigate.policy.events import Event, EvidenceError, load_events
from aigate.policy.store import EMPTY, HEAD, PolicyStore, StoreError, rules_digest

from .operations import Journal, now_iso
from ._compat import install_forwarding

    "Console",
    "ConsoleConfig",
    "ConsoleError",
    "Journal",
    "LoadedSource",
    "Source",
    "SudoTransport",

ROOT: Final = Path(__file__).resolve().parents[3]
AGENT: Final = demo.AGENT
CONSOLE_ENV: Final = "AIGATE_CONSOLE_DIR"
TRANSPORT_ENV: Final = "AIGATE_ENFORCER_TRANSPORT"
#: Alias corto del transporte: lo usan los scripts de Windows (``run.ps1``).
TRANSPORT_ENV_SHORT: Final = "AIGATE_TRANSPORT"
LAB_CONFIG_ENV: Final = "AIGATE_ENFORCER_LAB_CONFIG"
RUN_DIR_ENV: Final = "AIGATE_LAB_RUN_DIR"
EXECUTION_RECORD_ENV: Final = "AIGATE_EXECUTION_RECORD"
TRANSPORTS: Final = ("sudo", "userns-lab", "pipe")
#: Nombre del named pipe del helper en Windows si su configuración no lo indica.
PIPE_NAME: Final = "aigate-enforcer"
#: Configuración del helper en Windows: la misma ruta que deja ``install-helper.ps1``.
PIPE_CONFIG: Final = Path("C:/ProgramData/AIGate/enforcer.json")
#: Nombre del ámbito acreditado según el tipo de identidad del backend.
SCOPE_LABELS: Final[dict[str, str]] = {"netns": "Namespace", "sid": "Identidad (SID)"}
UPLOAD_MAX_BYTES: Final = 5 * 1024 * 1024
UPLOAD_SUFFIXES: Final = (".json", ".jsonl", ".yaml", ".yml")
_FIXTURE_RE: Final = re.compile(r"^events-[a-z0-9-]+\.json$")
_UPLOAD_RE: Final = re.compile(r"^[0-9a-f]{16}\.(json|jsonl|yaml|yml)$")
_SESSION_RE: Final = re.compile(r"^[0-9]{8}T[0-9]{6}Z-[a-z0-9-]+$")
#: Estado efectivo correlacionado con el almacén (C05).
CORRELATION_LABELS: Final[dict[str, str]] = {
    "none": "Sin revisión de AIGate instalada",
    "reconciled": "Reconciliada con el almacén",
    "external": "Externa: el id no existe en este almacén",
    "mismatch": "Discrepancia: mismo id, digest distinto",
    "plan_mismatch": "No reconciliada: el plan instalado difiere del plan de la revisión",
    "unknown": "Desconocida: sin consulta al helper",
}

class ConsoleError(RuntimeError):
    """Error accionable para el operador (configuración, entrada o precondición)."""
#: Backend de ejecución de la plataforma (``aigate.execution.backend_support``). Las pruebas
#: lo sustituyen por un ``Support`` sintético para fijar cada estado de la vista.
execution_support = backend_support
# --- configuración del servidor ---------------------------------------------------------------


def _absolute(env: dict[str, str], name: str) -> Path | None:
    value = env.get(name)
    if not value:
        return None
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ConsoleError(f"{name} debe ser una ruta absoluta, no {value!r}")
    return path


@dataclass(frozen=True)
class ConsoleConfig:
    root: Path
    store_dir: Path | None
    console_dir: Path
    run_dir: Path
    transport: str = "sudo"
    lab_config: Path | None = None
    agent: str = AGENT
    execution_record: Path | None = None

    @property
    def processed_root(self) -> Path:
        return self.root / "data" / "processed"

    @property
    def inventory(self) -> Path:
        return self.processed_root / "dataset_sessions.tsv"

    @property
    def manifests_dir(self) -> Path:
        return self.root / "data" / "manifests" / "v2"

    @property
    def model_dir(self) -> Path:
        return self.root / "models" / "flow-classifier"

    @property
    def fixtures_dir(self) -> Path:
        return self.root / "fixtures" / "policy"

    @property
    def uploads_dir(self) -> Path:
        return self.console_dir / "uploads"

    @property
    def execution(self) -> Path:
        """Registro de identidad de la ejecución del agente (solo lectura desde la consola)."""
        return self.execution_record or self.console_dir / "execution.json"

    def lab(self) -> demo.LabConfig:
        """Destino y sondas del laboratorio E7: fijos en el servidor (no los elige la web)."""
        return demo.LabConfig(
            agent_socket=self.run_dir / "agent.sock",
            agent_info=self.run_dir / "agent.json",
            fixture_server=self.root / "fixtures" / "fixture_server.py",
        )

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> ConsoleConfig:
        env = dict(os.environ if env is None else env)
        transport = env.get(TRANSPORT_ENV) or env.get(TRANSPORT_ENV_SHORT) or default_transport()
        if transport not in TRANSPORTS:
            raise ConsoleError(f"{TRANSPORT_ENV} debe ser uno de {TRANSPORTS}")
        lab_config = _absolute(env, LAB_CONFIG_ENV)
        if transport == "userns-lab" and lab_config is None:
            raise ConsoleError(f"{TRANSPORT_ENV}=userns-lab exige {LAB_CONFIG_ENV}")
        console_dir = _absolute(env, CONSOLE_ENV) or ROOT / "var" / "console"
        return cls(
            root=ROOT,
            store_dir=None,  # PolicyStore: $AIGATE_POLICY_STORE o var/policy del checkout
            console_dir=console_dir,
            run_dir=_absolute(env, RUN_DIR_ENV) or platform.run_dir(console_dir),
            transport=transport,
            lab_config=lab_config,
            execution_record=_absolute(env, EXECUTION_RECORD_ENV),
        )


def default_transport() -> str:
    """Transporte por defecto: named pipe del helper en Windows, ``sudo`` en Linux."""
    return "pipe" if platform.WINDOWS else "sudo"


def capabilities(cfg: ConsoleConfig) -> dict[str, str]:
    """Backend activo por responsabilidad del sistema, con plataforma y transporte elegido."""
    return platform.capabilities() | {"platform": platform.name(), "transport": cfg.transport}


def scope_label(evidence: dict[str, Any] | None) -> str:
    """Nombre del ámbito acreditado: namespace de red en Linux, SID en Windows."""
    return SCOPE_LABELS.get(str((evidence or {}).get("scope_kind")), "Ámbito")


def build_transport(cfg: ConsoleConfig) -> Transport:
    """Transporte del helper que fija la configuración del servidor.

    * ``pipe`` (Windows): helper privilegiado por named pipe local;
    * ``sudo`` (Linux): la regla fija ``sudo -n /usr/local/libexec/aigate-enforcer``;
    * ``userns-lab`` (Linux): núcleo en proceso, solo dentro de un namespace de usuario.

    ``pipe`` lo resuelve ``build_default_transport`` con el nombre que declara la
    configuración del helper; ``sudo`` es la regla fija de Linux.
    """
    if cfg.transport == "pipe":
        return build_default_transport(pipe_name=helper_pipe_name(cfg))
    if cfg.transport == "sudo":
        return SudoTransport()
    if not platform.sandboxed():
        raise ConsoleError("userns-lab solo se admite dentro de un namespace de usuario (unshare)")
    config = load_config(cfg.lab_config, require_root=False)
    return LocalTransport(Enforcer(config, select_engine(config)), platform.current_uid())


def helper_config(cfg: ConsoleConfig) -> Path:
    """Configuración del helper que puede leer la consola: la del laboratorio o la instalada."""
    if cfg.lab_config is not None:
        return cfg.lab_config
    return PIPE_CONFIG if platform.WINDOWS else Path(CONFIG_PATH)


def helper_pipe_name(cfg: ConsoleConfig) -> str:
    """Nombre del named pipe declarado por el helper; el valor por defecto fuera de Windows."""
    if not platform.WINDOWS:  # pragma: no cover - el pipe solo existe en Windows
        return PIPE_NAME
    source = helper_config(cfg)
    if not source.is_file():
        return PIPE_NAME
    try:
        return load_config(source, require_root=False).get("pipe_name") or PIPE_NAME
    except (OSError, ValueError, Rejected) as error:
        raise ConsoleError(f"configuración del helper ilegible ({source}): {error}") from error


# --- fuentes de tráfico -----------------------------------------------------------------------


@dataclass(frozen=True)
class Source:
    kind: str  # fixture | upload | replay
    key: str
    label: str
    detail: str = ""

    @property
    def id(self) -> str:
        return f"{self.kind}:{self.key}"


@dataclass
class LoadedSource:
    source: Source
    events: list[Event]
    loaded_at: str
    fingerprint: str
    notes: list[str] = field(default_factory=list)
    session: dict[str, str] | None = None
    #: ``provenance`` declarada por el fichero de eventos (``LAB_DEMO``, ``FIXTURE``…), si la hay.
    provenance: dict[str, Any] | None = None

    @property
    def interval(self) -> tuple[float, float] | None:
        stamps = [e.ts for e in self.events if e.ts is not None]
        return (min(stamps), max(stamps)) if stamps else None


def inventory_rows(cfg: ConsoleConfig) -> list[dict[str, str]]:
    """Sesiones del inventario (D-029: único punto de entrada; nunca se globea processed/)."""
    if not cfg.inventory.is_file():
        return []
    try:
        return load_inventory(cfg.inventory)
    except DatasetError:
        return []


def available_sources(cfg: ConsoleConfig) -> list[Source]:
    sources = [
        Source("fixture", p.name, f"Fixture sintético · {p.name}", "FIXTURE público, no captura")
        for p in sorted(cfg.fixtures_dir.glob("events-*.json"))
        if _FIXTURE_RE.match(p.name)
    ]
    if cfg.uploads_dir.is_dir():
        sources += [
            Source("upload", p.name, f"Fichero cargado · {p.name}", "eventos E6 subidos")
            for p in sorted(cfg.uploads_dir.iterdir())
            if _UPLOAD_RE.match(p.name)
        ]
    sources += [
        Source(
            "replay",
            row["session_id"],
            f"Replay · {row['session_id']}",
            f"sesión histórica privada · {row['label']} · {row['provider']} · {row['route']}",
        )
        for row in inventory_rows(cfg)
        if _SESSION_RE.match(row["session_id"])
    ]
    return sources


def _fingerprint(events: list[Event]) -> str:
    canonical = json.dumps(
        [e.to_dict() | {"features": e.features} for e in events], sort_keys=True, default=str
    )
    return hashlib.sha256(canonical.encode()).hexdigest()[:16]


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


def store_upload(cfg: ConsoleConfig, filename: str, data: bytes) -> Source:
    """Validate an uploaded E6 events file and keep it in the controlled uploads directory.

    Solo JSON/JSONL/YAML de eventos (nunca artefactos Joblib ni código); tamaño máximo
    :data:`UPLOAD_MAX_BYTES`; nombre por contenido, no el del navegador.
    """
    suffix = Path(filename).suffix.lower()
    if suffix not in UPLOAD_SUFFIXES:
        raise ConsoleError(f"formato no admitido {suffix or '(sin extensión)'}: {UPLOAD_SUFFIXES}")
    if len(data) > UPLOAD_MAX_BYTES:
        raise ConsoleError(f"el fichero supera {UPLOAD_MAX_BYTES // (1024 * 1024)} MiB")
    cfg.uploads_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    name = f"{hashlib.sha256(data).hexdigest()[:16]}{suffix}"
    fd, tmp = tempfile.mkstemp(prefix=".upload.", suffix=suffix, dir=cfg.uploads_dir)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
        try:
            events = load_events(tmp)
        except (EvidenceError, ValueError, UnicodeDecodeError) as error:
            raise ConsoleError(f"contenido no válido como eventos E6: {error}") from error
        if not events:
            raise ConsoleError("el fichero no contiene eventos")
        os.replace(tmp, cfg.uploads_dir / name)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return Source("upload", name, f"Fichero cargado · {name}", "eventos E6 subidos")


# --- MONITOR / SIMULATE ------------------------------------------------------------------------


def model_path(cfg: ConsoleConfig, use_model: bool) -> Path | None:
    """Only the fixed E5 bundle directory may be loaded (its trust contract applies)."""
    return cfg.model_dir if use_model else None


def ref_identity(store: PolicyStore, ref: str) -> dict[str, Any]:
    """What a reference resolves to now; used to detect stale results."""
    if ref == "draft":
        draft = store.draft()
        return {"ref": "draft", "version": draft["version"], "digest": rules_digest(draft["rules"])}
    if ref == EMPTY:
        return {"ref": EMPTY, "digest": None}
    label = store.head() if ref == HEAD else ref
    if label is None:
        return {"ref": EMPTY, "digest": None}
    return {"ref": label, "digest": store.revision(label).digest}


def monitor(store: PolicyStore, ref: str, loaded: LoadedSource, model: Path | None) -> dict:
    result = api.run_monitor(store, ref, loaded.events, model)
    return {"key": {"source": loaded.fingerprint, "ref": ref_identity(store, ref)}} | result


def simulation_key(store: PolicyStore, base: str, loaded: LoadedSource | None, model) -> dict:
    return {
        "source": loaded.fingerprint if loaded else None,
        "base": ref_identity(store, base),
        "candidate": ref_identity(store, "draft"),
        "model": str(model) if model else None,
    }


def simulate(store: PolicyStore, base: str, loaded: LoadedSource | None, model) -> dict:
    """SIMULATE del borrador frente a ``base`` (mismo código que la CLI) + plan del borrador.

    Sin fuente de datos se devuelve solo el plan: una revisión puede tener plan válido sin
    datos para estimar impacto empírico.
    """
    return {
        "key": simulation_key(store, base, loaded, model),
        "at": now_iso(),
        "impact": api.run_simulate(store, base, "draft", loaded.events, model) if loaded else None,
        "plan": api.run_plan(store, "draft"),
        "validation": api.run_validate(store, "draft"),
    }


def stale_reasons(result: dict, current_key: dict) -> list[str]:
    names = {
        "source": "la fuente de datos",
        "base": "la revisión base",
        "candidate": "el borrador",
        "model": "la configuración ML",
    }
    return [names[k] for k in names if result["key"].get(k) != current_key.get(k)]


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


# --- revisiones efectivas (C05) ----------------------------------------------------------------


def correlate(store: PolicyStore, agent: str, response: dict | None) -> dict[str, Any]:
    """Correlate the helper's effective revision with this store (C05).

    No basta el id ``rNNNN``: se exigen digest y huella del plan del mismo agente. Lo que
    no se asocia inequívocamente se muestra como externo, discrepante o no reconciliado.
    """
    if not response or "current" not in response:
        return {"state": "unknown", "label": CORRELATION_LABELS["unknown"]}
    current = response["current"]
    effective = current.get("effective")
    base = {
        "epoch": current["token"]["epoch"],
        "generation": current["generation"],
        "binding": (current.get("binding") or {}).get("netns_id"),
        "namespace": (response.get("namespace") or {}).get("scope_id"),
        "agent": agent,
        "effective": effective,
    }
    if effective is None:
        return base | {"state": "none", "label": CORRELATION_LABELS["none"]}
    revision_id = effective["revision"]
    try:
        revision = store.revision(revision_id)
    except StoreError:
        return base | {"state": "external", "label": CORRELATION_LABELS["external"]}
    if revision.digest != effective["digest"]:
        return base | {
            "state": "mismatch",
            "label": CORRELATION_LABELS["mismatch"],
            "store_digest": revision.digest,
        }
    try:
        plan = EnforcementClient(store, agent, _NoTransport()).revision_payload(revision_id)
    except (PlanError, StoreError) as error:
        return base | {"state": "plan_mismatch", "label": f"{error}"}
    if plan["plan_digest"] != effective["plan"]:
        return base | {
            "state": "plan_mismatch",
            "label": CORRELATION_LABELS["plan_mismatch"],
            "store_plan": plan["plan_digest"],
        }
    return base | {"state": "reconciled", "label": CORRELATION_LABELS["reconciled"]}


class _NoTransport:
    def call(self, request: dict[str, Any]) -> dict[str, Any]:  # pragma: no cover - defensivo
        raise EnforcementUnavailable("helper_missing", "cálculo local del plan sin helper")


# --- aplicación (E7.1 desde la web) ------------------------------------------------------------


def agent_identity(lab: demo.LabConfig) -> dict[str, Any]:
    """The lab agent's ``{pid, starttime}`` from its info file, re-read from ``/proc``."""
    try:
        info = json.loads(lab.agent_info.read_text(encoding="utf-8"))
        pid, recorded = int(info["pid"]), int(info["starttime"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        return {"ok": False, "problem": f"agente de laboratorio no disponible ({error})"}
    try:
        process = agent_process(pid)
    except (OSError, ValueError) as error:
        return {"ok": False, "problem": f"el proceso {pid} ya no existe ({error})"}
    if process["starttime"] != recorded:
        return {"ok": False, "problem": f"pid {pid} reutilizado: starttime distinto"}
    return {"ok": True, "process": process, "info": info}


#: Recuperaciones del helper que impiden mutar salvo ``rebind`` (POLICY §10.7).
BLOCKING_RECOVERY: Final = frozenset({"netns_changed", "legacy_unbound", "foreign_table"})
#: Qué comprobaciones exige cada operación de red (G.1). ``restore_unverified`` no bloquea:
#: aplicar o retirar el filtro es precisamente cómo se resuelve.
REQUIRED: Final[dict[str, frozenset[str]]] = {
    "apply": frozenset(
        {
            "helper",
            "versión",
            "agente acreditado",
            "namespace",
            "recuperación",
            "pendiente",
            "revisión efectiva",
        }
    ),
    "rollback": frozenset(
        {"helper", "versión", "agente acreditado", "namespace", "recuperación", "pendiente"}
    ),
    "cleanup": frozenset({"helper", "versión", "namespace", "recuperación", "pendiente"}),
    "rebind": frozenset({"helper", "versión", "agente acreditado", "pendiente"}),
}


def readiness(status: dict[str, Any] | None, correlation: dict[str, Any]) -> list[dict]:
    """Comprobaciones previas a habilitar una operación de red (G.1), con su motivo visible."""
    response = (status or {}).get("response") or {}
    current = response.get("current") or {}
    recovery = current.get("recovery") or {}
    helper_detail = (
        (status or {}).get("error")
        or (response.get("error") or {}).get("message")
        or ("helper respondió" if response else "sin consultar")
    )
    checks = [
        ("helper", bool(response.get("ok")), helper_detail),
        (
            "versión",
            response.get("helper_version") == HELPER_VERSION,
            f"helper {response.get('helper_version')} / checkout {HELPER_VERSION}",
        ),
        (
            "agente acreditado",
            bool(response.get("scope_verified")),
            ((status or {}).get("identity") or {}).get("problem") or "proceso y namespace en vivo",
        ),
        (
            "namespace",
            bool((response.get("namespace") or {}).get("not_host")),
            (response.get("namespace") or {}).get("scope_id") or "sin ámbito fijado",
        ),
        (
            "recuperación",
            recovery.get("code") not in BLOCKING_RECOVERY,
            recovery.get("action") or recovery.get("code") or "sin recuperación bloqueante",
        ),
        ("pendiente", current.get("pending") is None, current.get("pending") or "sin pendiente"),
        (
            "kernel coherente",
            response.get("kernel_consistent") is True,
            response.get("problems")
            or recovery.get("code")
            or ("tabla del kernel = revisión efectiva" if response else "sin consultar"),
        ),
        (
            "revisión efectiva",
            correlation["state"] in ("none", "reconciled"),
            correlation["label"],
        ),
    ]
    return [{"check": c, "ok": ok, "detail": d} for c, ok, d in checks]


def blocking(checks: list[dict], kind: str) -> list[dict]:
    """Failed checks that ``kind`` requires (empty → the operation may be prepared)."""
    return [c for c in checks if c["check"] in REQUIRED[kind] and not c["ok"]]


class Console:
    """Application facade used by the Streamlit views (and testable without Streamlit)."""

    def __init__(self, cfg: ConsoleConfig, transport: Transport | None = None):
        self.cfg = cfg
        self.store = PolicyStore(cfg.store_dir)
        self.store.init()
        self.journal = Journal(cfg.console_dir)
        self._transport = transport

    # -- helper --

    def client(self) -> EnforcementClient:
        if self._transport is None:
            self._transport = build_transport(self.cfg)
        return EnforcementClient(self.store, self.cfg.agent, self._transport)

    def refresh_status(self) -> dict[str, Any]:
        """Privileged read (explicit operator action). It may reconcile a pending operation."""
        identity = agent_identity(self.cfg.lab())
        record: dict[str, Any] = {"at": now_iso(), "identity": identity}
        try:
            client = self.client()
            response = client.status(identity["process"] if identity["ok"] else None)
            record["response"] = response
        except (EnforcementUnavailable, ConsoleError) as error:
            record["error"] = f"{getattr(error, 'code', 'config')}: {error}"
            record["response"] = None
        self.journal.record_status(record)
        return record

    def status_view(self) -> dict[str, Any]:
        record = self.journal.last_status()
        correlation = correlate(self.store, self.cfg.agent, (record or {}).get("response"))
        checks = readiness(record, correlation)
        unresolved = self.journal.unresolved(self.cfg.agent)
        return {
            "record": record,
            "correlation": correlation,
            "checks": checks,
            "apply_ready": record is not None and not blocking(checks, "apply") and not unresolved,
            "unresolved": unresolved,
        }

    # -- contexto de ejecución (cgroups v2, B.7 de E9) --

    def execution_view(self) -> dict[str, Any]:
        """Identidad del contexto de ejecución: configurada, registrada y observada **ahora**.

        Solo lectura y sin privilegios: lee un registro 0600 escrito por el lanzador y vuelve
        a observar el contexto en vivo del agente. No consulta al helper ni muta nada.
        Distingue explícitamente lo declarado por la configuración (``agent``), lo registrado
        en el lanzamiento (``record``) y lo observado en este instante (``observation``): sin
        observación no hay ``VERIFIED``. Si la plataforma no ofrece backend de ejecución
        (cgroups v2 en Linux, Job Objects en Windows) se degrada a ``UNSUPPORTED`` y el resto
        de la consola sigue funcionando igual.
        """
        support = execution_support()
        path = self.cfg.execution
        view: dict[str, Any] = {
            "supported": support.ok,
            "support_reason": support.reason,
            "record_path": str(path),
            "status": "UNSUPPORTED" if not support.ok else "NOT_RUNNING",
            "reason": support.reason if not support.ok else "sin ejecución registrada",
            "record": None,
            "observation": None,
            "limitations": [],
        }
        if not path.is_file():
            return view
        try:
            record = identity_backend.load_record(path)
        except IdentityError as error:
            return view | {"status": "UNAVAILABLE", "reason": f"registro no válido: {error}"}
        view["record"] = record
        if not support.ok:
            return view | {
                "status": "STALE",
                "reason": (
                    "backend de ejecución no disponible ahora "
                    f"({support.reason}): vigencia no garantizable"
                ),
            }
        observation = identity_backend.verify(record)
        summary = identity_backend.summarize(record, observation)
        status = observation.status
        if status == "UNAVAILABLE":
            status = "STALE"  # la comprobación falla: lo registrado no se puede reafirmar
        return view | {
            "status": status,
            "reason": observation.reason,
            "observation": observation.as_dict(),
            "execution_id": record["execution_id"],
            "agent": record["agent"],
            "limitations": summary["limitations"],
        }

    # -- confirmaciones --

    def prepare(self, kind: str, ref: str | None = None) -> dict[str, Any]:
        """Build and persist the exact request for ``kind`` from the status the operator saw."""
        view = self.status_view()
        if view["unresolved"]:
            raise ConsoleError("hay una operación sin resolver: resuélvela antes de preparar otra")
        failed = blocking(view["checks"], kind) if kind in REQUIRED else []
        if failed:
            raise ConsoleError(
                "no disponible: " + "; ".join(f"{c['check']} ({c['detail']})" for c in failed)
            )
        record = view["record"]
        response = (record or {}).get("response") or {}
        if not response.get("ok"):
            raise ConsoleError("consulta primero el estado del helper")
        identity = agent_identity(self.cfg.lab())
        if not identity["ok"]:
            raise ConsoleError(identity["problem"])
        process = identity["process"]
        if process != (record.get("identity") or {}).get("process"):
            raise ConsoleError("el agente cambió desde la última consulta: actualiza el estado")
        token = expected_effective(response)
        current = response["current"]
        context: dict[str, Any] = {
            "agent": self.cfg.agent,
            "namespace": response.get("namespace"),
            "process": process,
            "token": token,
            "status_at": record["at"],
            "effective_before": current.get("effective"),
            "correlation": view["correlation"],
        }
        client = self.client()
        if kind == "apply":
            if ref is None or not re.match(r"^r\d{4,}$", ref):
                raise ConsoleError("elige una revisión guardada rNNNN")
            if current.get("recovery"):
                raise ConsoleError(f"recuperación pendiente: {current['recovery'].get('action')}")
            try:
                payload = client.revision_payload(ref)
            except (PlanError, StoreError) as error:
                raise ConsoleError(f"revisión no aplicable: {error}") from error
            preview = client.preview(ref, process)
            if preview.get("reconciled"):
                self.journal.record_recovery("preview", preview)
            if not preview.get("ok"):
                raise ConsoleError(f"preview rechazada: {preview.get('error')}")
            removes_all = not payload["entries"] and bool(current.get("effective") or {})
            context |= {
                "revision": ref,
                "digest": payload["digest"],
                "plan_digest": payload["plan_digest"],
                "entries": payload["entries"],
                "excluded": payload["excluded"],
                "preview": {
                    k: preview.get(k)
                    for k in ("changes", "excluded", "already_effective", "scope", "op_id", "at")
                },
                "removes_all": removes_all,
            }
            if expected_effective(preview) != token:
                raise ConsoleError("el estado efectivo cambió durante la previsualización")

            def build(request_id: str) -> dict[str, Any]:
                return client.prepare_apply(ref, token, process, request_id)

        elif kind == "rollback":
            history = current.get("history") or []
            if not history:
                raise ConsoleError("el helper no tiene revisión efectiva anterior (no_history)")
            context |= {"target": history[-1]}

            def build(request_id: str) -> dict[str, Any]:
                return client.build_request(
                    "rollback", request_id, agent_process=process, expected_effective=token
                )

        elif kind == "cleanup":
            context |= {"target": None}

            def build(request_id: str) -> dict[str, Any]:
                return client.build_request("cleanup", request_id, expected_effective=token)

        elif kind == "rebind":
            code = (current.get("recovery") or {}).get("code")
            if code not in ("netns_changed", "legacy_unbound"):
                raise ConsoleError(
                    "rebind solo procede con recuperación netns_changed/legacy_unbound"
                )

            def build(request_id: str) -> dict[str, Any]:
                return client.build_request(
                    "rebind", request_id, agent_process=process, expected_effective=token
                )

        else:
            raise ConsoleError(f"operación no admitida {kind!r}")
        return self.journal.prepare(kind, self.cfg.agent, build, context)

    def confirmation_problems(self, confirmation: dict[str, Any]) -> list[str]:
        """Context checks at confirm time: anything that changed invalidates the confirmation."""
        problems = []
        context = confirmation["context"]
        record = self.journal.last_status() or {}
        response = record.get("response") or {}
        if not response.get("ok") or expected_effective(response) != context["token"]:
            problems.append("el estado efectivo consultado cambió desde la preparación")
        identity = agent_identity(self.cfg.lab())
        if not identity["ok"] or identity["process"] != context["process"]:
            problems.append("la identidad del agente cambió")
        if confirmation["kind"] == "apply":
            try:
                payload = self.client().revision_payload(context["revision"])
            except (PlanError, StoreError) as error:
                problems.append(f"la revisión ya no es aplicable: {error}")
            else:
                if (payload["digest"], payload["plan_digest"]) != (
                    context["digest"],
                    context["plan_digest"],
                ):
                    problems.append("la revisión o su plan ya no coinciden con lo confirmado")
        return problems

    def confirm(self, conf_id: str, acknowledged_removal: bool = False) -> dict[str, Any]:
        """Consume a confirmation once and send its persisted request (idempotent)."""
        confirmation = self.journal.confirmation(conf_id)
        if confirmation["state"] == "open":
            if confirmation["context"].get("removes_all") and not acknowledged_removal:
                raise ConsoleError("la revisión retira todas las reglas instaladas: confírmalo")
            problems = self.confirmation_problems(confirmation)
            if problems:
                self.journal.invalidate(conf_id, problems)
                raise ConsoleError("confirmación invalidada: " + "; ".join(problems))
        operation, _ = self.journal.consume(conf_id)
        return self.dispatch(operation["id"])

    def dispatch(self, op_id: str) -> dict[str, Any]:
        """Send (or resend, after a timeout/restart) the persisted request, then read status."""
        operation = self.journal.dispatch(op_id, self.client().send)
        response = operation.get("response") or {}
        if response.get("reconciled"):
            self.journal.record_recovery("operation", response)
        if operation["state"] in ("success", "already", "failed_restored", "failed_unverified"):
            self.refresh_status()  # estado efectivo actual, separado de la respuesta
        return operation


# --- filtros y replay (puros) ---------------------------------------------------------------

FILTER_KEYS: Final = ("scope", "category", "action", "rule", "protocol", "direction")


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

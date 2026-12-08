"""Adaptador de la consola hacia :mod:`aigate.application`: aquí ya no vive el tráfico.

La presentación (Streamlit) consume este módulo, que re-exporta los casos de uso ya extraídos
—configuración, fuentes y tráfico— desde la capa de aplicación. Lo que todavía queda aquí
(``Console``, precondiciones de aplicación y revisiones efectivas) se mueve en los ámbitos
siguientes del ticket #28; hasta entonces este módulo sigue siendo el único punto de entrada:

* tráfico y decisiones → :mod:`aigate.application.services.traffic` sobre
  :mod:`aigate.policy.api` (``load_source``, ``run_monitor``…);
* reglas y revisiones → :class:`~aigate.policy.store.PolicyStore` con precondiciones de
  revisión y versión del borrador;
* aplicación → :class:`~aigate.enforcement.client.EnforcementClient` + el registro de
  :mod:`aigate.dashboard.operations` (confirmación → petición persistida → envío idempotente).

Todo lo que decide qué fichero, transporte, agente o destino se usa sale de la configuración
del servidor (:class:`~aigate.application.config.ConsoleConfig`, variables de entorno), nunca
del navegador.
"""

from __future__ import annotations

import json
import re
from typing import Any, Final

from aigate.application import config
from aigate.application.config import (
    AGENT,
    CONSOLE_ENV,
    EXECUTION_RECORD_ENV,
    LAB_CONFIG_ENV,
    PIPE_CONFIG,
    PIPE_NAME,
    ROOT,
    RUN_DIR_ENV,
    SCOPE_LABELS,
    TRANSPORT_ENV,
    TRANSPORT_ENV_SHORT,
    TRANSPORTS,
    ConsoleConfig,
    ConsoleError,
    build_transport,
    capabilities,
    default_transport,
    helper_config,
    helper_pipe_name,
    scope_label,
)
from aigate.application.services import sources
from aigate.application.services import traffic as traffic_service
from aigate.application.services.operations import now_iso
from aigate.application.services.revisions import ref_identity
from aigate.application.services.sources import (
    UPLOAD_MAX_BYTES,
    UPLOAD_SUFFIXES,
    LoadedSource,
    Source,
    available_sources,
    inventory_rows,
    store_upload,
)
from aigate.application.services.traffic import (
    FILTER_KEYS,
    category_counts,
    evidence_classes,
    facet_options,
    facets,
    filter_decisions,
    load_traffic,
    model_path,
    monitor,
    replay_frame,
    replay_position,
)
from aigate.enforcement import demo
from aigate.enforcement.client import (
    EnforcementClient,
    EnforcementUnavailable,
    SudoTransport,
    Transport,
    agent_process,
    expected_effective,
)
from aigate.enforcement.helper import HELPER_VERSION
from aigate.enforcement.nft import PlanError
from aigate.execution import IdentityError, backend_support, identity_backend
from aigate.policy import api
from aigate.policy.store import PolicyStore, StoreError

from ._compat import install_forwarding
from .operations import Journal

__all__ = [
    "AGENT",
    "CONSOLE_ENV",
    "EXECUTION_RECORD_ENV",
    "FILTER_KEYS",
    "LAB_CONFIG_ENV",
    "PIPE_CONFIG",
    "PIPE_NAME",
    "ROOT",
    "RUN_DIR_ENV",
    "SCOPE_LABELS",
    "TRANSPORTS",
    "TRANSPORT_ENV",
    "TRANSPORT_ENV_SHORT",
    "UPLOAD_MAX_BYTES",
    "UPLOAD_SUFFIXES",
    "ConsoleConfig",
    "ConsoleError",
    "LoadedSource",
    "Source",
    "SudoTransport",
    "available_sources",
    "build_transport",
    "capabilities",
    "category_counts",
    "default_transport",
    "evidence_classes",
    "facet_options",
    "facets",
    "filter_decisions",
    "helper_config",
    "helper_pipe_name",
    "inventory_rows",
    "load_traffic",
    "model_path",
    "monitor",
    "now_iso",
    "ref_identity",
    "replay_frame",
    "replay_position",
    "scope_label",
    "store_upload",
]

#: Estado efectivo correlacionado con el almacén (C05).
CORRELATION_LABELS: Final[dict[str, str]] = {
    "none": "Sin revisión de AIGate instalada",
    "reconciled": "Reconciliada con el almacén",
    "external": "Externa: el id no existe en este almacén",
    "mismatch": "Discrepancia: mismo id, digest distinto",
    "plan_mismatch": "No reconciliada: el plan instalado difiere del plan de la revisión",
    "unknown": "Desconocida: sin consulta al helper",
}


#: Backend de ejecución de la plataforma (``aigate.execution.backend_support``). Las pruebas
#: lo sustituyen por un ``Support`` sintético para fijar cada estado de la vista.
execution_support = backend_support


# --- MONITOR / SIMULATE -----------------------------------------------------------------------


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


# Los nombres re-exportados se leen aquí pero se definen en la capa de aplicación: reenvía las
# escrituras para que sustituirlos en este módulo siga cambiando el comportamiento real.
install_forwarding(__name__, (config, sources, traffic_service))

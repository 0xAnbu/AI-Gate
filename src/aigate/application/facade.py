"""Composición explícita de la capa de aplicación.

:class:`Console` ensambla configuración + servicios en el único objeto que consumen las
interfaces (Streamlit hoy, ``aigate.api`` cuando la necesite). Todo entra por constructor
—configuración y transporte— así que no hay singletons ocultos y el objeto se puede probar
sin la interfaz, sin privilegios y con dobles de transporte.
"""

from __future__ import annotations

import re
from typing import Any

from aigate.enforcement.client import (
    EnforcementClient,
    EnforcementUnavailable,
    Transport,
    expected_effective,
)
from aigate.enforcement.nft import PlanError
from aigate.policy.store import PolicyStore, StoreError

from .config import ConsoleConfig, ConsoleError, build_transport
from .services import execution as execution_service
from .services.execution import REQUIRED, agent_identity, blocking, readiness
from .services.operations import Journal, now_iso
from .services.revisions import correlate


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
        """Identidad del contexto de ejecución, observada ahora (ver ``services.execution``)."""
        return execution_service.execution_view(self.cfg)

    # -- confirmaciones --

    def prepare(self, kind: str, ref: str | None = None) -> dict[str, Any]:
        """Build and persist the exact request for ``kind`` from the status the operator saw."""
        view = self.status_view()
        if view["unresolved"]:
            raise ConsoleError(
                f"la operación {view['unresolved'][0]['id']} sigue sin resolver: "
                "resuélvela antes de preparar otra",
                code="operation_pending",
            )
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
                raise ConsoleError(
                    "la revisión retira todas las reglas instaladas: confírmalo",
                    code="acknowledgement_required",
                )
            problems = self.confirmation_problems(confirmation)
            if problems:
                self.journal.invalidate(conf_id, problems)
                raise ConsoleError(
                    "confirmación invalidada: " + "; ".join(problems), code="invalidated"
                )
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

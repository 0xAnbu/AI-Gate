"""Fachada sin privilegios para la consola web: estado, previsualización, aplicación,
rollback y cleanup.

La consola web (y el recorrido del laboratorio de red) se ejecuta como el usuario autorizado
y habla con el helper privilegiado por un transporte:

* :class:`SudoTransport` — ``sudo -n /usr/local/libexec/aigate-enforcer`` (instalación real);
* :class:`LocalTransport` — el núcleo :class:`~aigate.enforcement.helper.Enforcer` en el
  mismo proceso (pruebas y laboratorio en un namespace de usuario).

Las peticiones se construyen desde una **revisión guardada** del ``PolicyStore`` (id
``rNNNN`` y huella inmutables) y su plan del motor de políticas. Solo viajan entradas
``translatable`` con sus condiciones tipadas, en ``install_order``; lo demás viaja como
``excluded`` con su motivo.
Un plan no representable falla aquí, antes de tocar el estado efectivo.

Ejemplo mínimo para la consola web (completo en ``docs/POLICY.md`` §10.8)::

    client = EnforcementClient(PolicyStore(), "lab-agent", SudoTransport())
    process = agent_process(pid)                   # {pid, starttime} del agente vivo
    status = client.status(process)                # current.token, kernel_consistent, scope
    preview = client.preview("r0002", process)     # qué se instala/retira y qué se excluye
    token = expected_effective(status)             # el del estado que vio el operador
    request = client.prepare_apply("r0002", token, process, request_id)  # persistir
    result = client.send(request)                  # tras un timeout: send(request) otra vez
    client.rollback(expected_effective(client.status()), process)
"""

from __future__ import annotations

import json
import os
import subprocess
import uuid
from typing import Any, Final, Protocol

from aigate import platform
from aigate.enforcement import nft
from aigate.enforcement.helper import Enforcer
from aigate.enforcement.scope import starttime_of
from aigate.policy import engine
from aigate.policy.store import EMPTY, PolicyStore

HELPER_PATH: Final = "/usr/local/libexec/aigate-enforcer"


class EnforcementUnavailable(RuntimeError):
    """No hay respuesta JSON del helper; ``code`` distingue la causa para la consola web.

    * ``helper_missing``: el ejecutable instalado no existe;
    * ``sudo_denied``: sudo no permite la llamada sin contraseña (regla ausente o distinta);
    * ``transport_timeout``: **resultado desconocido**; reenviar la misma petición (mismo
      ``request_id``) y consultar ``status``;
    * ``invalid_response``: el helper terminó sin JSON válido.
    """

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


class Transport(Protocol):
    def call(self, request: dict[str, Any]) -> dict[str, Any]: ...


class SudoTransport:
    """Call the installed helper through a fixed sudo rule; never passes arguments."""

    def __init__(
        self,
        command: tuple[str, ...] = ("sudo", "-n", HELPER_PATH),
        timeout: float = 60,
        helper_path: str = HELPER_PATH,
    ):
        self.command = command
        self.timeout = timeout
        self.helper_path = helper_path

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        if not os.path.exists(self.helper_path):
            raise EnforcementUnavailable(
                "helper_missing",
                f"{self.helper_path} no existe: sudo scripts/enforcer_install.sh install",
            )
        try:
            result = subprocess.run(
                list(self.command),
                input=json.dumps(request),
                capture_output=True,
                text=True,
                timeout=self.timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise EnforcementUnavailable(
                "transport_timeout",
                "sin respuesta del helper: el resultado es desconocido; reenviar la misma "
                "petición y consultar status",
            ) from error
        except OSError as error:
            raise EnforcementUnavailable(
                "helper_missing", f"no se pudo ejecutar: {error}"
            ) from error
        try:
            return json.loads(result.stdout)
        except ValueError as error:
            stderr = result.stderr.strip()
            code = "sudo_denied" if "sudo" in stderr.lower() else "invalid_response"
            raise EnforcementUnavailable(
                code, f"helper sin respuesta JSON (exit {result.returncode}): {stderr}"
            ) from error


class LocalTransport:
    """In-process core, with a JSON round trip to mimic the wire format."""

    def __init__(self, enforcer: Enforcer, caller: int | str):
        self.enforcer = enforcer
        # ``caller`` se pasa tal cual al núcleo: uid numérico en Linux, texto del SID en
        # Windows (``S-1-5-21-…``). El motor compara contra ``authorized_uid`` o
        # ``authorized_sid`` según la plataforma; nunca se convierte ni se reinterpreta aquí.
        self.caller = caller

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        response = self.enforcer.handle(json.loads(json.dumps(request)), self.caller)
        return json.loads(json.dumps(response))


def build_default_transport(pipe_name: str = "aigate-enforcer", timeout: float = 60.0) -> Transport:
    """Transporte de la plataforma: ``sudo -n`` en Linux, Named Pipe del helper en Windows."""
    if platform.WINDOWS:
        from aigate.enforcement.winpipe import PipeTransport

        return PipeTransport(pipe_name, timeout)
    return SudoTransport()


def agent_process(pid: int) -> dict[str, int]:
    """``{pid, starttime}`` of a live process; the helper re-verifies it against the kernel."""
    return {"pid": pid, "starttime": starttime_of(pid)}


def expected_effective(response: dict[str, Any]) -> dict[str, Any]:
    """Concurrency token ``{epoch, generation, revision, digest}`` of a helper response.

    Debe salir de la respuesta que vio el operador al confirmar, no recalcularse justo antes
    de enviar: así una pestaña antigua recibe ``stale_request``.
    """
    return dict(response["current"]["token"])


class EnforcementClient:
    def __init__(self, store: PolicyStore, agent: str, transport: Transport):
        self.store = store
        self.agent = agent
        self.transport = transport

    def revision_payload(self, ref: str) -> dict[str, Any]:
        """Typed plan of a saved revision for this agent. Raises PlanError/StoreError."""
        if ref in ("draft", EMPTY):
            raise nft.PlanError("unsaved_revision", "solo se aplican revisiones guardadas rNNNN")
        rules, label = self.store.rules_for(ref)
        revision = self.store.revision(label)
        plan = engine.assess_revision(rules, label)
        by_id = {entry["rule_id"]: entry for entry in plan["rules"]}
        raw, excluded = [], []
        for rule_id in plan["install_order"]:
            entry = by_id[rule_id]
            conditions = entry["conditions"]
            if conditions["agent"] != self.agent:
                excluded.append(
                    {
                        "rule_id": rule_id,
                        "status": "other_agent",
                        "reason": f"agent:{conditions['agent']}",
                    }
                )
                continue
            raw.append(
                {
                    "rule_id": rule_id,
                    "verdict": conditions["verdict"],
                    "agent": conditions["agent"],
                    "dst_net": conditions.get("dst_net", []),
                    "protocol": conditions.get("protocol", []),
                    "dst_port": conditions.get("dst_port", []),
                    "exceptions": entry["exceptions"] if conditions["verdict"] == "drop" else [],
                }
            )
        for entry in plan["rules"]:
            if entry["status"] in ("translatable", "translatable_dns"):
                continue
            reasons = entry["limitations"] + [c["reason"] for c in entry["conflicts"]]
            excluded.append(
                {
                    "rule_id": entry["rule_id"],
                    "status": entry["status"],
                    "reason": "; ".join(reasons) or entry["mechanism"],
                }
            )
        entries = nft.parse_entries(raw, self.agent)
        domains = sorted(
            {
                pattern
                for rule_id in plan["summary"]["translatable_dns"]
                if by_id[rule_id]["conditions"]["agent"] == self.agent
                for pattern in by_id[rule_id]["conditions"]["domains"]
            }
        )
        for rule_id in plan["summary"]["translatable_dns"]:
            conditions = by_id[rule_id]["conditions"]
            if conditions["agent"] != self.agent:
                excluded.append(
                    {
                        "rule_id": rule_id,
                        "status": "other_agent",
                        "reason": f"agent:{conditions['agent']}",
                    }
                )
        return {
            "id": label,
            "digest": revision.digest,
            "plan_digest": nft.plan_digest(entries, domains),
            "entries": [e.to_dict() for e in entries],
            "domains": list(domains),
            "excluded": excluded,
        }

    def build_request(
        self, op: str, request_id: str | None = None, **fields: Any
    ) -> dict[str, Any]:
        """Raw request; la consola web persists it and resends it unchanged after a timeout."""
        return {
            "op": op,
            "agent": self.agent,
            "request_id": request_id or uuid.uuid4().hex,
        } | fields

    def send(self, request: dict[str, Any]) -> dict[str, Any]:
        """Send a prepared request as is (también para reintentar tras un timeout)."""
        return self.transport.call(request)

    def _call(self, op: str, request_id: str | None = None, **fields: Any) -> dict[str, Any]:
        return self.send(self.build_request(op, request_id, **fields))

    def status(self, process: dict[str, int] | None = None) -> dict[str, Any]:
        """Read-only view; with ``process`` also re-accredits the scope (sin mutar)."""
        return self._call("status", **({} if process is None else {"agent_process": process}))

    def preview(self, ref: str, process: dict[str, int]) -> dict[str, Any]:
        return self._call("preview", revision=self.revision_payload(ref), agent_process=process)

    def prepare_apply(
        self,
        ref: str,
        expected: dict[str, Any],
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        """Exact apply request to persist before sending (idempotent retries)."""
        return self.build_request(
            "apply",
            request_id,
            revision=self.revision_payload(ref),
            agent_process=process,
            expected_effective=expected,
        )

    def apply(
        self,
        ref: str,
        expected: dict[str, Any],
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        return self.send(self.prepare_apply(ref, expected, process, request_id))

    def rollback(
        self,
        expected: dict[str, Any],
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        return self._call(
            "rollback", request_id, agent_process=process, expected_effective=expected
        )

    def cleanup(self, expected: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        return self._call("cleanup", request_id, expected_effective=expected)

    def rebind(
        self,
        expected: dict[str, Any],
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        """Adopt a re-created namespace (``recovery.code`` netns_changed/legacy_unbound)."""
        return self._call("rebind", request_id, agent_process=process, expected_effective=expected)

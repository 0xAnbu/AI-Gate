"""Fachada sin privilegios para E8: estado, previsualización, aplicación, rollback y cleanup.

La consola (y la demo de E7) se ejecuta como el usuario autorizado y habla con el helper
privilegiado por un transporte:

* :class:`SudoTransport` — ``sudo -n /usr/local/libexec/aigate-enforcer`` (instalación real);
* :class:`LocalTransport` — el núcleo :class:`~aigate.enforcement.helper.Enforcer` en el
  mismo proceso (pruebas y laboratorio en un namespace de usuario).

Las peticiones se construyen desde una **revisión guardada** del ``PolicyStore`` (id
``rNNNN`` y huella inmutables) y su plan E6. Solo viajan entradas ``translatable`` con sus
condiciones tipadas, en ``install_order``; lo demás viaja como ``excluded`` con su motivo.
Un plan no representable falla aquí, antes de tocar el estado efectivo.

Ejemplo mínimo para E8::

    client = EnforcementClient(PolicyStore(), "lab-agent", SudoTransport())
    status = client.status()                       # efectiva, kernel, coherencia, contadores
    process = agent_process(pid)                   # {pid, starttime} del agente vivo
    preview = client.preview("r0002", process)     # qué se instala/retira y qué se excluye
    result = client.apply("r0002", expected_effective(status), process)
    client.rollback(expected_effective(client.status()), process)
"""

from __future__ import annotations

import json
import subprocess
import uuid
from typing import Any, Final, Protocol

from aigate.enforcement import nft
from aigate.enforcement.helper import Enforcer
from aigate.enforcement.scope import starttime_of
from aigate.policy import engine
from aigate.policy.store import EMPTY, PolicyStore

HELPER_PATH: Final = "/usr/local/libexec/aigate-enforcer"


class EnforcementUnavailable(RuntimeError):
    """El helper no respondió con JSON (no instalado, sudo sin permiso, caída)."""


class Transport(Protocol):
    def call(self, request: dict[str, Any]) -> dict[str, Any]: ...


class SudoTransport:
    """Call the installed helper through a fixed sudo rule; never passes arguments."""

    def __init__(self, command: tuple[str, ...] = ("sudo", "-n", HELPER_PATH), timeout: float = 60):
        self.command = command
        self.timeout = timeout

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        try:
            result = subprocess.run(
                list(self.command),
                input=json.dumps(request),
                capture_output=True,
                text=True,
                timeout=self.timeout,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            raise EnforcementUnavailable(f"helper no disponible: {error}") from error
        try:
            return json.loads(result.stdout)
        except ValueError as error:
            raise EnforcementUnavailable(
                f"helper sin respuesta JSON (exit {result.returncode}): {result.stderr.strip()}"
            ) from error


class LocalTransport:
    """In-process core, with a JSON round trip to mimic the wire format."""

    def __init__(self, enforcer: Enforcer, caller_uid: int):
        self.enforcer = enforcer
        self.caller_uid = caller_uid

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        response = self.enforcer.handle(json.loads(json.dumps(request)), self.caller_uid)
        return json.loads(json.dumps(response))


def agent_process(pid: int) -> dict[str, int]:
    """``{pid, starttime}`` of a live process; the helper re-verifies it against the kernel."""
    return {"pid": pid, "starttime": starttime_of(pid)}


def expected_effective(status: dict[str, Any]) -> dict[str, str] | None:
    """Optimistic-concurrency token from a status response."""
    effective = status.get("effective")
    if effective is None:
        return None
    return {"revision": effective["revision"], "digest": effective["digest"]}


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
            if entry["status"] != "translatable":
                reasons = entry["limitations"] + [c["reason"] for c in entry["conflicts"]]
                excluded.append(
                    {
                        "rule_id": entry["rule_id"],
                        "status": entry["status"],
                        "reason": "; ".join(reasons) or entry["mechanism"],
                    }
                )
        entries = nft.parse_entries(raw, self.agent)
        return {
            "id": label,
            "digest": revision.digest,
            "plan_digest": nft.plan_digest(entries),
            "entries": [e.to_dict() for e in entries],
            "excluded": excluded,
        }

    def _call(self, op: str, request_id: str | None = None, **fields: Any) -> dict[str, Any]:
        request = {"op": op, "agent": self.agent, "request_id": request_id or uuid.uuid4().hex}
        return self.transport.call(request | fields)

    def status(self) -> dict[str, Any]:
        return self._call("status")

    def preview(self, ref: str, process: dict[str, int]) -> dict[str, Any]:
        return self._call("preview", revision=self.revision_payload(ref), agent_process=process)

    def apply(
        self,
        ref: str,
        expected: dict[str, str] | None,
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        return self._call(
            "apply",
            request_id,
            revision=self.revision_payload(ref),
            agent_process=process,
            expected_effective=expected,
        )

    def rollback(
        self,
        expected: dict[str, str] | None,
        process: dict[str, int],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        return self._call(
            "rollback", request_id, agent_process=process, expected_effective=expected
        )

    def cleanup(
        self, expected: dict[str, str] | None, request_id: str | None = None
    ) -> dict[str, Any]:
        return self._call("cleanup", request_id, expected_effective=expected)

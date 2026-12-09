"""Registro persistente de confirmaciones y operaciones de red de la consola (E8, C03/C04).

La consola nunca confía en el estado de la interfaz, en botones deshabilitados ni en una
repetición de la vista para no repetir una operación. La garantía está aquí, en disco::

    <console_dir>/              (0700)
      lock                      bloqueo exclusivo, solo durante secciones críticas cortas
      confirmations/<id>.json   confirmación preparada: petición exacta + contexto mostrado
      operations/<id>.json      operación creada al consumir la confirmación (mismo id)
      operations/<id>.send      bloqueo por operación mientras hay un envío en curso
      evidence/<id>.json        verificaciones de conectividad (verification.py)
      status.json               último ``status`` del helper que vio el operador
      recoveries.json           reconciliaciones observadas en status/preview/operaciones

Contrato:

* **Una confirmación = una petición.** ``prepare`` construye la petición mutante con
  ``request_id = e8-<id>`` y la guarda junto al contexto que se mostró (revisión, digest,
  plan, token, namespace). ``consume`` la convierte atómicamente en una operación; un
  segundo ``consume`` (doble clic, rerun, otra pestaña u otro proceso) devuelve la misma.
* **Persistir antes de enviar.** La operación existe en disco con la petición exacta antes
  del primer envío; ``dispatch`` marca ``sending`` antes de llamar al helper.
* **Sin segunda transición.** Reintentar (timeout, reinicio, interrupción) reenvía la
  **misma** petición con el mismo ``request_id``: el helper devuelve la respuesta registrada
  (``replayed``), reconcilia la pendiente o la ejecuta una sola vez. Mientras una operación
  del agente no esté resuelta, ``consume`` rechaza confirmaciones nuevas.
* Ningún bloqueo de fichero se mantiene durante una espera humana.
"""

from __future__ import annotations

import json
import os
import re
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from aigate import platform
from aigate.enforcement.client import EnforcementUnavailable
from aigate.policy.store import atomic_write_json

JOURNAL_FORMAT: Final = 1
CONFIRMATION_TTL: Final = 15 * 60
_ID_RE: Final = re.compile(r"^[0-9a-f]{20}$")
KINDS: Final = ("apply", "rollback", "cleanup", "rebind")
#: Resultado del helper → desenlace de la operación.
_OUTCOME: Final[dict[str, str]] = {
    "applied": "success",
    "rolled_back": "success",
    "cleaned": "success",
    "rebound": "success",
    "already_effective": "already",
    "already_clean": "already",
    "rejected": "rejected",
    "failed": "failed",
    "failed_restored": "failed_restored",
    "failed_unverified": "failed_unverified",
}
RESOLVED: Final = frozenset(_OUTCOME.values())
#: ``persisted``: consumida y aún sin enviar; ``sending``: envío iniciado (si el proceso
#: murió, resultado desconocido); ``unknown``: timeout o respuesta ilegible;
#: ``not_delivered``: el helper no llegó a ejecutarse (ausente, sudo denegado).
UNRESOLVED: Final = frozenset({"persisted", "sending", "unknown", "not_delivered"})
OUTCOME_LABELS: Final[dict[str, str]] = {
    "success": "Aplicación exitosa",
    "already": "Ya aplicada (sin transición)",
    "rejected": "Rechazada",
    "failed": "Fallida; el estado anterior se conserva",
    "failed_restored": "Fallida con restauración verificada",
    "failed_unverified": "Fallida sin restauración verificada",
    "persisted": "Pendiente de envío",
    "sending": "Envío interrumpido: resultado desconocido",
    "unknown": "Resultado desconocido",
    "not_delivered": "No entregada al helper",
}
KIND_LABELS: Final[dict[str, str]] = {
    "apply": "Aplicar revisión",
    "rollback": "Revertir aplicación",
    "cleanup": "Retirar filtro AIGate",
    "rebind": "Vincular namespace recreado",
}
_MAX_RECOVERIES: Final = 200


class ConfirmationError(RuntimeError):
    """La confirmación no puede consumirse; ``code`` explica por qué."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


class OperationInFlight(RuntimeError):
    """Otro hilo o proceso está enviando esta operación ahora mismo."""


def now_iso(clock: Callable[[], float] = time.time) -> str:
    return datetime.fromtimestamp(clock(), UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def outcome_of(response: dict[str, Any]) -> str:
    return _OUTCOME.get(str(response.get("result")), "unknown")


class Journal:
    """Persistent, process-safe record of confirmations, operations and evidence."""

    def __init__(self, root: str | Path, clock: Callable[[], float] = time.time):
        self.root = Path(root)
        self.clock = clock
        for sub in ("", "confirmations", "operations", "evidence"):
            (self.root / sub).mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(self.root / sub, 0o700)

    # -- infraestructura --

    @contextmanager
    def _locked(self) -> Iterator[None]:
        with (self.root / "lock").open("a") as handle, platform.exclusive(handle):
            yield

    @staticmethod
    def _check_id(item_id: str) -> str:
        if not isinstance(item_id, str) or not _ID_RE.match(item_id):
            raise ConfirmationError("invalid_id", f"identificador inválido {item_id!r}")
        return item_id

    def _path(self, kind: str, item_id: str) -> Path:
        return self.root / kind / f"{self._check_id(item_id)}.json"

    @staticmethod
    def _read(path: Path) -> dict[str, Any] | None:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None

    def _list(self, kind: str, limit: int | None) -> list[dict[str, Any]]:
        items = [self._read(p) for p in (self.root / kind).glob("*.json")]
        items = sorted((i for i in items if i), key=lambda i: i["created_at"], reverse=True)
        return items if limit is None else items[:limit]

    # -- confirmaciones --

    def prepare(
        self,
        kind: str,
        agent: str,
        build_request: Callable[[str], dict[str, Any]],
        context: dict[str, Any],
    ) -> dict[str, Any]:
        """Persist one confirmation bound to the exact request it will send."""
        if kind not in KINDS:
            raise ConfirmationError("invalid_kind", f"operación no admitida {kind!r}")
        conf_id = uuid.uuid4().hex[:20]
        request = build_request(f"e8-{conf_id}")
        if request.get("op") != kind or request.get("agent") != agent:
            raise ConfirmationError("invalid_request", "la petición no corresponde a la acción")
        now = self.clock()
        confirmation = {
            "format": JOURNAL_FORMAT,
            "id": conf_id,
            "kind": kind,
            "agent": agent,
            "created_at": now_iso(lambda: now),
            "expires_at": now + CONFIRMATION_TTL,
            "state": "open",
            "request": request,
            "context": context,
            "invalid_reasons": [],
        }
        with self._locked():
            atomic_write_json(self._path("confirmations", conf_id), confirmation)
        return confirmation

    def confirmation(self, conf_id: str) -> dict[str, Any]:
        found = self._read(self._path("confirmations", conf_id))
        if found is None:
            raise ConfirmationError("unknown_confirmation", f"no existe la confirmación {conf_id}")
        return found

    def invalidate(self, conf_id: str, reasons: list[str]) -> dict[str, Any]:
        with self._locked():
            confirmation = self.confirmation(conf_id)
            if confirmation["state"] == "open":
                confirmation |= {"state": "invalidated", "invalid_reasons": reasons}
                atomic_write_json(self._path("confirmations", conf_id), confirmation)
            return confirmation

    def consume(self, conf_id: str) -> tuple[dict[str, Any], bool]:
        """Turn an open confirmation into its operation, once. Returns ``(operation, created)``."""
        with self._locked():
            confirmation = self.confirmation(conf_id)
            existing = self._read(self._path("operations", conf_id))
            if existing is not None:  # ya consumida (o fallo entre las dos escrituras)
                if confirmation["state"] != "consumed":
                    confirmation["state"] = "consumed"
                    atomic_write_json(self._path("confirmations", conf_id), confirmation)
                return existing, False
            if confirmation["state"] != "open":
                raise ConfirmationError(
                    confirmation["state"],
                    "confirmación no utilizable: "
                    + ("; ".join(confirmation["invalid_reasons"]) or confirmation["state"]),
                )
            if self.clock() > confirmation["expires_at"]:
                confirmation["state"] = "expired"
                atomic_write_json(self._path("confirmations", conf_id), confirmation)
                raise ConfirmationError("expired", "la confirmación caducó; prepárala de nuevo")
            pending = self.unresolved(confirmation["agent"])
            if pending:
                raise ConfirmationError(
                    "operation_pending",
                    f"la operación {pending[0]['id']} sigue sin resolverse; resuélvela antes de "
                    "confirmar otra",
                )
            operation = {
                "format": JOURNAL_FORMAT,
                "id": conf_id,
                "kind": confirmation["kind"],
                "agent": confirmation["agent"],
                "created_at": now_iso(self.clock),
                "request": confirmation["request"],
                "context": confirmation["context"],
                "state": "persisted",
                "attempts": [],
                "response": None,
                "transport_error": None,
                "resolved_at": None,
            }
            atomic_write_json(self._path("operations", conf_id), operation)  # antes que nada
            confirmation["state"] = "consumed"
            atomic_write_json(self._path("confirmations", conf_id), confirmation)
            return operation, True

    # -- operaciones --

    def operation(self, op_id: str) -> dict[str, Any]:
        found = self._read(self._path("operations", op_id))
        if found is None:
            raise ConfirmationError("unknown_operation", f"no existe la operación {op_id}")
        return found

    def operations(self, limit: int | None = 50) -> list[dict[str, Any]]:
        return self._list("operations", limit)

    def unresolved(self, agent: str) -> list[dict[str, Any]]:
        return [
            op
            for op in self._list("operations", None)
            if op["agent"] == agent and op["state"] in UNRESOLVED
        ]

    def in_flight(self, op_id: str) -> bool:
        """``True`` if another thread/process holds the send lock of this operation."""
        with (self.root / "operations" / f"{self._check_id(op_id)}.send").open("a") as handle:
            if not platform.try_lock(handle):
                return True
            platform.unlock(handle)
            return False

    def _update(self, op_id: str, **changes: Any) -> dict[str, Any]:
        with self._locked():
            operation = self.operation(op_id) | changes
            atomic_write_json(self._path("operations", op_id), operation)
            return operation

    def dispatch(self, op_id: str, send: Callable[[dict[str, Any]], dict[str, Any]]) -> dict:
        """Send the persisted request (first time or retry) unless it is already resolved.

        Raises:
            OperationInFlight: otro envío de esta misma operación está en curso.
        """
        with (self.root / "operations" / f"{self._check_id(op_id)}.send").open("a") as handle:
            if not platform.try_lock(handle):
                raise OperationInFlight(f"la operación {op_id} se está enviando")
            try:
                operation = self.operation(op_id)
                if operation["state"] in RESOLVED:
                    return operation
                attempts = [*operation["attempts"], {"at": now_iso(self.clock)}]
                self._update(op_id, state="sending", attempts=attempts)
                try:
                    response = send(operation["request"])
                except EnforcementUnavailable as error:
                    state = (
                        "unknown"
                        if error.code in ("transport_timeout", "invalid_response")
                        else "not_delivered"
                    )
                    return self._update(
                        op_id,
                        state=state,
                        transport_error={"code": error.code, "message": str(error)},
                    )
                return self._update(
                    op_id,
                    state=outcome_of(response),
                    response=response,
                    transport_error=None,
                    resolved_at=now_iso(self.clock),
                )
            finally:
                platform.unlock(handle)

    # -- estado observado y evidencias --

    def record_status(self, record: dict[str, Any]) -> None:
        """Persist the last helper status the operator saw (and any reconciliation in it)."""
        with self._locked():
            atomic_write_json(self.root / "status.json", record)
        response = record.get("response") or {}
        if response.get("reconciled"):
            self.record_recovery("status", response)

    def last_status(self) -> dict[str, Any] | None:
        return self._read(self.root / "status.json")

    def record_recovery(self, source: str, response: dict[str, Any]) -> None:
        entry = {
            "at": now_iso(self.clock),
            "source": source,
            "op_id": response.get("op_id"),
            "reconciled": response.get("reconciled"),
            "recovery": (response.get("current") or {}).get("recovery"),
        }
        with self._locked():
            items = self._read(self.root / "recoveries.json") or []
            atomic_write_json(self.root / "recoveries.json", [entry, *items][:_MAX_RECOVERIES])

    def recoveries(self) -> list[dict[str, Any]]:
        return self._read(self.root / "recoveries.json") or []

    def save_evidence(self, evidence: dict[str, Any]) -> dict[str, Any]:
        evidence = {"id": uuid.uuid4().hex[:20], "created_at": now_iso(self.clock)} | evidence
        with self._locked():
            atomic_write_json(self._path("evidence", evidence["id"]), evidence)
        return evidence

    def evidences(self, limit: int | None = 50) -> list[dict[str, Any]]:
        return self._list("evidence", limit)


def describe_confirmation(confirmation: dict[str, Any]) -> dict[str, Any]:
    """Operator-facing view of a prepared confirmation.

    Lo que se muestra es el contexto que el operador aprobó; la petición exacta que se
    persistió (token efectivo y entradas del plan) se queda en el journal.
    """
    context = confirmation.get("context") or {}
    return {
        "id": confirmation["id"],
        "kind": confirmation["kind"],
        "label": KIND_LABELS.get(confirmation["kind"], confirmation["kind"]),
        "created_at": confirmation["created_at"],
        "expires_at": datetime.fromtimestamp(confirmation["expires_at"], UTC).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "state": confirmation["state"],
        "revision": context.get("revision"),
        "digest": context.get("digest"),
        "removes_all": bool(context.get("removes_all")),
        "preview": context.get("preview"),
        "target": context.get("target"),
        "namespace": context.get("namespace"),
        "effective_before": context.get("effective_before"),
        "invalid_reasons": list(confirmation.get("invalid_reasons") or ()),
    }


def describe_operation(operation: dict[str, Any]) -> dict[str, Any]:
    """Operator-facing summary; a replayed response is historical, never the current state."""
    response = operation.get("response") or {}
    state = operation["state"]
    return {
        "id": operation["id"],
        "kind": KIND_LABELS.get(operation["kind"], operation["kind"]),
        "created_at": operation["created_at"],
        "state": state,
        "label": OUTCOME_LABELS.get(state, state),
        "resolved": state in RESOLVED,
        "historical": bool(response.get("replayed")),
        "result": response.get("result"),
        "error": response.get("error") or operation.get("transport_error"),
        "attempts": len(operation["attempts"]),
        "request_id": operation["request"]["request_id"],
        "helper_op_id": response.get("op_id"),
        "revision": (operation["context"] or {}).get("revision"),
    }

"""Rutas de enforcement, journal de operaciones, ejecución y verificación.

Reglas del contrato que se respetan aquí, no en el navegador:

* consultar el estado devuelve **el último conocido** y no reconcilia nada;
* el refresco es una acción explícita del operador (``POST .../status/refresh``);
* preparar y confirmar conservan las garantías del journal: una confirmación equivale a
  una petición, una respuesta perdida no se reconvierte en una segunda operación y una
  confirmación caducada o de otro contexto se rechaza con un código estable;
* resolver una operación de resultado desconocido reenvía **la misma** petición
  persistida (mismo ``request_id``), que es la única forma de no duplicarla;
* la verificación independiente es un acto explícito y su resultado es evidencia, no un
  código de éxito.

Lo que se persiste en el journal —la petición exacta que viaja al helper y el token del
estado consultado— no se publica: esta ruta describe operaciones y confirmaciones, nunca
las estructuras privilegiadas que las producen.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, Field

from aigate.api.domain_errors import guard, not_found
from aigate.api.errors import VERIFICATION_UNAVAILABLE, ApiError
from aigate.application.services import verification as verification_service
from aigate.application.services.operations import (
    ConfirmationError,
    describe_confirmation,
    describe_operation,
)

router = APIRouter(tags=["enforcement"])

#: Identificador del journal (20 hex). Se rechaza en el contrato, no en el diario.
_JOURNAL_ID = r"^[0-9a-f]{20}$"


class PrepareIn(BaseModel):
    """Qué se quiere preparar y, si procede, sobre qué revisión guardada."""

    kind: Literal["apply", "rollback", "cleanup", "rebind"]
    ref: str | None = Field(default=None, max_length=32)


class ConfirmIn(BaseModel):
    """Confirmación a consumir y el reconocimiento de que retira todas las reglas."""

    confirmation_id: str = Field(pattern=_JOURNAL_ID)
    acknowledge_removal: bool = False


def _console(request: Request):
    return request.app.state.console


def _status(console) -> dict[str, Any]:
    """Estado con las operaciones sin resolver ya descritas (nunca su petición cruda)."""
    view = guard(console.status_view)
    return {**view, "unresolved": [describe_operation(op) for op in view["unresolved"]]}


@router.get("/enforcement/status")
def status(request: Request) -> dict[str, Any]:
    """Último estado conocido del helper. No ejecuta nada privilegiado."""
    return _status(_console(request))


@router.post("/enforcement/status/refresh")
def refresh_status(request: Request) -> dict[str, Any]:
    """Consulta el helper ahora (lectura privilegiada explícita)."""
    console = _console(request)
    guard(console.refresh_status)
    return _status(console)


@router.post("/enforcement/prepare", status_code=201)
def prepare(request: Request, body: PrepareIn) -> dict[str, Any]:
    """Prepara la petición exacta y la persiste antes de cualquier envío."""
    confirmation = guard(_console(request).prepare, body.kind, body.ref)
    return {"confirmation": describe_confirmation(confirmation)}


@router.post("/enforcement/confirm")
def confirm(request: Request, body: ConfirmIn) -> dict[str, Any]:
    """Consume la confirmación y envía una única petición idempotente."""
    console = _console(request)
    operation = guard(console.confirm, body.confirmation_id, body.acknowledge_removal)
    return {"operation": describe_operation(operation), "status": _status(console)}


@router.get("/operations")
def list_operations(
    request: Request, limit: int = Query(default=50, ge=1, le=500)
) -> dict[str, Any]:
    """Historial de operaciones, con los estados de seguridad tal como se registraron."""
    console = _console(request)
    return {
        "operations": [
            describe_operation(item) for item in guard(console.journal.operations, limit)
        ],
        "unresolved": [
            describe_operation(item)
            for item in guard(console.journal.unresolved, console.cfg.agent)
        ],
    }


@router.get("/operations/{op_id}")
def read_operation(request: Request, op_id: str = Path(min_length=1, max_length=64)) -> dict:
    """Una operación del journal, tal como quedó registrada."""
    return {"operation": describe_operation(_load(_console(request), op_id))}


def _load(console, op_id: str) -> dict[str, Any]:
    """Operación del journal; un identificador inexistente es un 404, no un fallo."""
    try:
        return console.journal.operation(op_id)
    except ConfirmationError as error:
        raise not_found("la operación", op_id) from error


@router.post("/operations/{op_id}/resolve")
def resolve_operation(
    request: Request, op_id: str = Path(min_length=1, max_length=64)
) -> dict[str, Any]:
    """Resuelve una operación de resultado desconocido reenviando la MISMA petición.

    No crea otra operación ni otro ``request_id``: reenvía la petición persistida, que el
    helper reconoce (``replayed``) o ejecuta una sola vez. Si otro proceso la está
    enviando ahora mismo, el conflicto es explícito; si ya estaba resuelta, la respuesta
    es la registrada y no se envía nada.
    """
    console = _console(request)
    operation = guard(console.dispatch, op_id)
    return {"operation": describe_operation(operation), "status": _status(console)}


@router.get("/execution/status")
def execution_status(request: Request) -> dict[str, Any]:
    """Identidad del contexto de ejecución observada ahora (solo lectura local).

    Sin la ruta del registro: el cliente no necesita saber dónde vive el fichero del
    servidor para representar el estado.
    """
    return {
        key: value
        for key, value in guard(_console(request).execution_view).items()
        if key != "record_path"
    }


@router.get("/verification/evidence")
def list_evidence(request: Request, limit: int = Query(default=50, ge=1, le=500)) -> dict:
    """Evidencias registradas, separadas de su vigencia actual."""
    console = _console(request)
    record = guard(console.journal.last_status)
    status_response = (record or {}).get("response")
    evidences = guard(console.journal.evidences, limit)
    return {
        "evidences": [
            {
                "evidence": item,
                "current": guard(verification_service.is_current, item, status_response),
            }
            for item in evidences
        ],
        "status_at": (record or {}).get("at"),
    }


@router.post("/verification", status_code=201)
def run_verification(request: Request) -> dict[str, Any]:
    """Verificación independiente: ejecuta las sondas del laboratorio y guarda evidencia.

    Nunca se interpreta como «la política funciona»: el veredicto distingue bloqueo
    verificado, excepción verificada y estado inconcluso.
    """
    console = _console(request)
    try:
        evidence = verification_service.run(console)
    except RuntimeError as error:
        raise ApiError(
            VERIFICATION_UNAVAILABLE,
            f"No se puede verificar ahora: {error}. Arranca el agente del laboratorio.",
            status=409,
        ) from error
    return {"evidence": evidence}

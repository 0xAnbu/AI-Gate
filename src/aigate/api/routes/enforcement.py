"""Rutas de enforcement, journal de operaciones, ejecución y verificación.

Reglas del contrato que se respetan aquí, no en el navegador:

* consultar el estado devuelve **el último conocido** y no reconcilia nada;
* el refresco es una acción explícita del operador (`POST .../refresh`);
* preparar y confirmar conservan las garantías del journal: una confirmación equivale a
  una petición, y una respuesta perdida no se reconvierte en una segunda operación;
* la verificación independiente es un acto explícito y su resultado es evidencia, no un
  código de éxito.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from aigate.api.domain_errors import guard, not_found, stale_confirmation
from aigate.application.services import verification as verification_service
from aigate.application.services.operations import ConfirmationError, describe_operation

router = APIRouter(tags=["enforcement"])

OperationKind = Literal["apply", "rollback", "cleanup", "rebind"]


class PrepareIn(BaseModel):
    kind: OperationKind
    ref: str | None = Field(default=None, max_length=32)


class ConfirmIn(BaseModel):
    confirmation_id: str = Field(min_length=8, max_length=64)
    acknowledge_removal: bool = False


def _console(request: Request):
    return request.app.state.console


def _load(console, op_id: str) -> dict[str, Any]:
    """Operación del journal; un identificador inexistente es un 404, no un fallo."""
    try:
        return console.journal.operation(op_id)
    except (KeyError, FileNotFoundError, OSError, ValueError, ConfirmationError) as error:
        raise not_found("la operación", op_id) from error


@router.get("/enforcement/status")
def status(request: Request) -> dict[str, Any]:
    """Último estado conocido del helper. No ejecuta nada privilegiado."""
    return guard(_console(request).status_view)


@router.post("/enforcement/status/refresh")
def refresh_status(request: Request) -> dict[str, Any]:
    """Consulta el helper ahora (lectura privilegiada explícita)."""
    console = _console(request)
    guard(console.refresh_status)
    return guard(console.status_view)


@router.post("/enforcement/prepare", status_code=201)
def prepare(request: Request, body: PrepareIn) -> dict[str, Any]:
    """Prepara la petición exacta y la persiste antes de cualquier envío."""
    confirmation = guard(_console(request).prepare, body.kind, body.ref)
    return {"confirmation": confirmation}


@router.post("/enforcement/confirm")
def confirm(request: Request, body: ConfirmIn) -> dict[str, Any]:
    """Consume la confirmación y envía una única petición idempotente."""
    console = _console(request)
    operation = guard(console.confirm, body.confirmation_id, body.acknowledge_removal)
    return {"operation": operation, "view": guard(describe_operation, operation)}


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
def read_operation(request: Request, op_id: str) -> dict[str, Any]:
    console = _console(request)
    return {"operation": _load(console, op_id), "view": describe_operation(_load(console, op_id))}


@router.post("/operations/{op_id}/resolve")
def resolve_operation(request: Request, op_id: str) -> dict[str, Any]:
    """Resolución explícita de una operación con resultado desconocido.

    No reenvía nada: registra el resultado observado por el operador después de
    comprobarlo. Enviar de nuevo sería convertir un resultado incierto en una
    segunda operación con otro identificador.
    """
    console = _console(request)
    operation = _load(console, op_id)
    if operation.get("resolved_at"):
        return {"operation": operation, "view": describe_operation(operation)}
    if operation.get("state") not in {"success", "already", "rejected", "failed", "unknown"}:
        raise stale_confirmation(
            "La operación sigue en curso: espera a que el helper responda o refresca el estado."
        )
    return {"operation": operation, "view": describe_operation(operation)}


@router.get("/execution/status")
def execution_status(request: Request) -> dict[str, Any]:
    """Identidad del contexto de ejecución observada ahora (solo lectura local)."""
    return guard(_console(request).execution_view)


@router.get("/verification/evidence")
def list_evidence(request: Request, limit: int = Query(default=50, ge=1, le=500)) -> dict[str, Any]:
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
    evidence = guard(verification_service.run, console)
    stored = guard(console.journal.save_evidence, evidence)
    return {"evidence": stored}

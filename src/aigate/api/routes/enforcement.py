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

import json
import logging
from collections.abc import Mapping
from typing import Any, Literal

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, Field

from aigate.api.domain_errors import guard, not_found
from aigate.api.errors import VERIFICATION_UNAVAILABLE, ApiError
from aigate.api.redaction import publishable
from aigate.application.services import verification as verification_service
from aigate.application.services.operations import (
    ConfirmationError,
    describe_confirmation,
    describe_operation,
)

logger = logging.getLogger("aigate.api")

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


#: Vocabulario cerrado de causas publicables del estado del helper. Un código que no esté
#: aquí se publica como ``helper_rejected``: el contrato no reenvía vocabulario ajeno (y el
#: texto del helper puede llevar rutas del namespace o el token de concurrencia).
STATUS_REASONS: dict[str, str] = {
    "helper_unavailable": "El helper de aplicación no está disponible ahora.",
    "helper_missing": "El helper de aplicación no está instalado o no se puede ejecutar.",
    "sudo_denied": "El helper no admite la elevación configurada en esta instalación.",
    "transport_timeout": "El helper no respondió a tiempo: el resultado es desconocido.",
    "invalid_response": "El helper devolvió una respuesta fuera del protocolo.",
    "namespace_unavailable": "El namespace del laboratorio no está disponible.",
    "agent_record_missing": "No hay agente de laboratorio registrado en esta instalación.",
    "agent_process_missing": "El agente de laboratorio registrado ya no está en ejecución.",
    "unreadable_record": "El registro del agente de laboratorio no se puede leer.",
    # Recuperaciones que el helper declara en `current.recovery` (vocabulario de
    # `aigate.enforcement.helper`, `BLOCKING_RECOVERY` incluidas). Se publican con su acción
    # recomendada para que la consola pueda explicar por qué una operación no está disponible.
    "netns_changed": (
        "El namespace del laboratorio cambió: acredita el agente en el nuevo namespace y vuelve a "
        "vincularlo antes de aplicar nada."
    ),
    "legacy_unbound": (
        "El estado no tiene namespace registrado: acredita el agente y vincúlalo antes de aplicar."
    ),
    "foreign_table": (
        "La tabla inet aigate_policy no es de AIGate: retírala o renómbrala fuera de la consola "
        "antes de continuar."
    ),
    "restore_unverified": (
        "La última restauración no se pudo verificar: aplica una revisión o retira el filtro y "
        "comprueba después la coherencia del kernel."
    ),
    "helper_rejected": (
        "El helper rechazó la consulta; el detalle queda en el registro del servidor."
    ),
    "internal": "El estado no se pudo consultar; el detalle queda en el registro del servidor.",
}

#: Códigos del helper que se traducen al vocabulario; el resto es ``helper_rejected``.
_HELPER_ERRORS = {
    "scope_netns_missing": "namespace_unavailable",
    "namespace_missing": "namespace_unavailable",
}

#: Estados en los que el desenlace de la operación **no se conoce**. Publicar ahí que el
#: helper «rechazó» algo sería mentir: el mensaje tiene que decir que no se sabe.
UNKNOWN_STATES = frozenset({"sending", "unknown"})

#: Códigos con los que el journal registra un fallo de transporte (``transport_error``).
#: Comparten vocabulario con ``STATUS_REASONS``; un código ajeno cae en ``helper_rejected``.
TRANSPORT_CODES = frozenset(
    {"helper_missing", "sudo_denied", "transport_timeout", "invalid_response"}
)

#: Sustituto de un detalle de comprobación que no se puede publicar.
HIDDEN_DETAIL = "detalle reservado al registro del servidor"


def _reason(code: str | None) -> dict[str, str] | None:
    """Causa publicable: código del vocabulario y su mensaje curado."""
    if not code:
        return None
    known = code if code in STATUS_REASONS else "helper_rejected"
    return {"code": known, "message": STATUS_REASONS[known]}


def _record_reason(raw: Any) -> dict[str, str] | None:
    """Causa de un registro del diario, a partir de su código (``code: texto``)."""
    if not isinstance(raw, str) or not raw.strip():
        return None
    return _reason(raw.split(":", 1)[0].strip())


def _agent_reason(console) -> dict[str, str] | None:
    """Qué falta del agente de laboratorio, **observado aquí**, no leído del error."""
    info = console.cfg.lab().agent_info
    try:
        if not info.is_file():
            return _reason("agent_record_missing")
        json.loads(info.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return _reason("unreadable_record")
    return _reason("agent_process_missing")


def _identity(console, identity: Any) -> dict[str, Any]:
    """Identidad del agente sin el texto del error (que arrastra la ruta del registro)."""
    data = identity if isinstance(identity, Mapping) else {}
    if data.get("ok"):
        process = data.get("process") or {}
        return {
            "ok": True,
            "process": {"pid": process.get("pid"), "starttime": process.get("starttime")},
        }
    return {"ok": False, "reason": _agent_reason(console)}


def _effective(value: Any) -> dict[str, Any] | None:
    """Revisión efectiva publicable: se descarta el plan (entradas del motor)."""
    if not isinstance(value, Mapping):
        return None
    return {"revision": value.get("revision"), "digest": value.get("digest")}


def _response(response: Any) -> dict[str, Any] | None:
    """Estado del helper acotado: sin token, sin namespace crudo y sin texto de error."""
    if not isinstance(response, Mapping) or not response:
        return None
    current = response.get("current") or {}
    token = current.get("token") or {}
    namespace = response.get("namespace") or {}
    return {
        "ok": bool(response.get("ok")),
        "helper_version": response.get("helper_version"),
        "scope_verified": bool(response.get("scope_verified")),
        "kernel_consistent": response.get("kernel_consistent"),
        "namespace": namespace.get("scope_id"),
        "generation": current.get("generation"),
        # La época del token identifica la generación observada; su valor y su digest no salen.
        "epoch": token.get("epoch"),
        "binding": (current.get("binding") or {}).get("netns_id"),
        "effective": _effective(current.get("effective")),
        "pending": current.get("pending"),
        "recovery": _reason((current.get("recovery") or {}).get("code")),
        "error": _reason(
            _HELPER_ERRORS.get((response.get("error") or {}).get("code"), "helper_rejected")
        )
        if response.get("error")
        else None,
    }


def _record(console, record: Any) -> dict[str, Any] | None:
    """Último estado consultado, publicado sin texto crudo ni credenciales."""
    if not isinstance(record, Mapping) or not record:
        return None
    return {
        "at": record.get("at"),
        "identity": _identity(console, record.get("identity")),
        "reason": _record_reason(record.get("error")),
        "response": _response(record.get("response")),
    }


def _check(item: Mapping[str, Any]) -> dict[str, Any]:
    """Comprobación previa: nombre, veredicto y detalle solo si es publicable."""
    detail = item.get("detail")
    text = detail if isinstance(detail, str) else ("" if detail is None else str(detail))
    return {
        "check": str(item.get("check", "")),
        "ok": bool(item.get("ok")),
        "detail": text if publishable(text) else HIDDEN_DETAIL,
    }


def _correlation(value: Any) -> dict[str, Any]:
    """Correlación con la revisión efectiva, con la etiqueta filtrada."""
    data = value if isinstance(value, Mapping) else {}
    label = data.get("label")
    return {
        "state": data.get("state"),
        "label": label if isinstance(label, str) and publishable(label) else HIDDEN_DETAIL,
        "epoch": data.get("epoch"),
        "generation": data.get("generation"),
        "binding": data.get("binding"),
        "namespace": data.get("namespace"),
        "agent": data.get("agent"),
        "effective": _effective(data.get("effective")),
        "store_digest": data.get("store_digest"),
    }


def _payload(value: Any) -> Any:
    """Carga útil opaca (plan, previsualización): solo se publica si no filtra nada."""
    if value is None:
        return None
    dumped = json.dumps(value, ensure_ascii=False, default=str)
    return value if publishable(dumped) else None


def _operation_reason(operation: Mapping[str, Any]) -> dict[str, str] | None:
    """Causa publicable del error de la operación, coherente con su desenlace.

    El journal guarda dos formas del error, ambas con ``code``: el del helper
    (``response.error``) y el del transporte (``transport_error``). Se publica el código
    correspondiente del vocabulario —``transport_timeout`` para un timeout real,
    ``helper_rejected`` para un rechazo— y, si el desenlace aún no se conoce, el mensaje
    dice eso y nunca que el helper rechazó la operación.
    """
    error = operation.get("error")
    if not error:
        return None
    code = error.get("code") if isinstance(error, Mapping) else None
    if operation.get("state") in UNKNOWN_STATES:
        return _reason("transport_timeout")
    known = _HELPER_ERRORS.get(code or "") or (
        code if code in TRANSPORT_CODES or code in STATUS_REASONS else "helper_rejected"
    )
    return _reason(known)


def _operation(operation: Mapping[str, Any]) -> dict[str, Any]:
    """Operación publicable: el error del helper llega como código, nunca como texto."""
    return {
        **operation,
        "error": _operation_reason(operation),
        "result": _payload(operation.get("result")),
    }


def _confirmation(confirmation: Mapping[str, Any]) -> dict[str, Any]:
    """Confirmación publicable: el contexto opaco se publica solo si no filtra nada."""
    return {
        **confirmation,
        "preview": _payload(confirmation.get("preview")),
        "effective_before": _payload(confirmation.get("effective_before")),
    }


def _status(console) -> dict[str, Any]:
    """Estado publicable: el último conocido, sin texto crudo, rutas ni credenciales.

    ``status_view`` devuelve el registro del diario tal cual (incluye el error del intento
    con la ruta del registro del agente y la respuesta del helper con su token). Aquí se
    proyecta a un vocabulario cerrado de causas y a los campos que el operador necesita.
    """
    view = guard(console.status_view)
    return {
        "record": _record(console, view.get("record")),
        "checks": [_check(item) for item in view.get("checks") or ()],
        "correlation": _correlation(view.get("correlation")),
        "apply_ready": bool(view.get("apply_ready")),
        "unresolved": [_operation(describe_operation(op)) for op in view.get("unresolved") or ()],
    }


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
    return {"confirmation": _confirmation(describe_confirmation(confirmation))}


@router.post("/enforcement/confirm")
def confirm(request: Request, body: ConfirmIn) -> dict[str, Any]:
    """Consume la confirmación y envía una única petición idempotente."""
    console = _console(request)
    operation = guard(console.confirm, body.confirmation_id, body.acknowledge_removal)
    return {"operation": _operation(describe_operation(operation)), "status": _status(console)}


@router.get("/confirmations/{confirmation_id}")
def read_confirmation(
    request: Request, confirmation_id: str = Path(pattern=_JOURNAL_ID)
) -> dict[str, Any]:
    """Estado de una confirmación emitida, sin consumirla y sin su token.

    Es una lectura pura: no valida el contexto de vuelta, no invalida nada y no escribe en el
    journal. La caducidad se publica como hecho observado (``expired``) sin transicionar el
    estado guardado —esa transición la hace ``confirm``—, de modo que preguntar «¿sigue viva?»
    no cambia la respuesta de la siguiente pregunta.
    """
    console = _console(request)
    confirmation = guard(console.journal.confirmation, confirmation_id)
    published = _confirmation(describe_confirmation(confirmation))
    expires_at = confirmation.get("expires_at")
    now = console.journal.clock()
    expired = isinstance(expires_at, int | float) and now > expires_at
    return {
        "confirmation": {
            **published,
            "expired": expired,
            "consumed": published.get("state") == "consumed",
            "expires_in": max(0, int(expires_at - now))
            if isinstance(expires_at, int | float)
            else 0,
        }
    }


@router.get("/operations")
def list_operations(
    request: Request, limit: int = Query(default=50, ge=1, le=500)
) -> dict[str, Any]:
    """Historial de operaciones, con los estados de seguridad tal como se registraron."""
    console = _console(request)
    return {
        "operations": [
            _operation(describe_operation(item))
            for item in guard(console.journal.operations, limit)
        ],
        "unresolved": [
            _operation(describe_operation(item))
            for item in guard(console.journal.unresolved, console.cfg.agent)
        ],
    }


def _recovery(entry: Any) -> dict[str, Any] | None:
    """Recuperación publicable: momento, origen y qué se reconcilió.

    ``source`` es un vocabulario del propio journal (``status``, ``preview``, ``operation``),
    ``reconciled`` un identificador de reconciliación; ninguno es una ruta. El detalle del
    helper y su acción se publican solo si no filtran nada.
    """
    if not isinstance(entry, Mapping):
        return None
    recovery = entry.get("recovery") if isinstance(entry.get("recovery"), Mapping) else {}
    action = recovery.get("action")
    return {
        "at": entry.get("at"),
        "source": entry.get("source"),
        "reconciled": entry.get("reconciled"),
        "op_id": entry.get("op_id"),
        "code": recovery.get("code"),
        "action": action if isinstance(action, str) and publishable(action) else HIDDEN_DETAIL,
    }


@router.get("/operations/recoveries")
def list_recoveries(
    request: Request, limit: int = Query(default=20, ge=1, le=200)
) -> dict[str, Any]:
    """Recuperaciones que la consola ya observó, en orden de journal (la más reciente primero).

    Lectura pura: no consulta al helper, no reconcilia y no escribe. Un journal ausente es una
    lista vacía; uno ilegible se publica como tal (``unreadable``) en vez de fingir que no hubo
    ninguna recuperación.
    """
    console = _console(request)
    try:
        entries = guard(console.journal.recoveries)
    except ApiError:
        logger.warning("journal de recuperaciones ilegible", exc_info=True)
        return {"recoveries": [], "unreadable": True}
    return {
        "recoveries": [
            published
            for published in (_recovery(entry) for entry in list(entries)[:limit])
            if published is not None
        ],
        "unreadable": False,
    }


@router.get("/operations/{op_id}")
def read_operation(request: Request, op_id: str = Path(min_length=1, max_length=64)) -> dict:
    """Una operación del journal, tal como quedó registrada."""
    return {"operation": _operation(describe_operation(_load(_console(request), op_id)))}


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
    return {"operation": _operation(describe_operation(operation)), "status": _status(console)}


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
        logger.warning("verificación no disponible: %s", error)
        raise ApiError(
            VERIFICATION_UNAVAILABLE,
            "No se puede verificar ahora: falta el agente del laboratorio o su registro. "
            "Arranca el laboratorio autorizado y vuelve a intentarlo.",
            status=409,
        ) from error
    return {"evidence": evidence}

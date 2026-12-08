"""Traducción de errores de dominio al contrato HTTP.

La capa de aplicación no sabe qué es un código de estado: lanza errores con
significado de dominio. Aquí se convierten en ``HttpApiError`` una sola vez, con
códigos estables que el frontend traduce sin leer el mensaje.

Los conflictos de revisión, las precondiciones incumplidas y el helper no
disponible **no** son fallos genéricos: cada uno tiene código propio porque el
operador decide distinto en cada caso.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from aigate.api.errors import (
    CONFLICT,
    NOT_FOUND,
    PRECONDITION_FAILED,
    SERVICE_UNAVAILABLE,
    STALE,
    UNSUPPORTED,
    ApiError,
)

#: Códigos propios del dominio de AIGate (contrato estable, en inglés como el resto).
RULE_CONFLICT = "revision_conflict"
RULE_INVALID = "rule_invalid"
STORE_ERROR = "store_error"
EVIDENCE_INVALID = "evidence_invalid"
PLAN_NOT_REPRESENTABLE = "plan_not_representable"
CONFIRMATION_STALE = "confirmation_stale"
CONFIRMATION_MISSING = "confirmation_missing"
ACCREDITATION_FAILED = "accreditation_failed"
IDENTITY_NOT_ACCREDITED = "identity_not_accredited"
SOURCE_UNAVAILABLE = "source_unavailable"
CAPABILITY_UNAVAILABLE = "capability_unavailable"


def translate(error: BaseException) -> ApiError:
    """Convierte un error del núcleo en el error de contrato correspondiente.

    Se resuelve por nombre de clase y por módulo: importar aquí las excepciones
    del núcleo crearía un acoplamiento HTTP→dominio innecesario, y el núcleo tiene
    excepciones que solo existen en una plataforma.
    """
    name = type(error).__name__
    module = type(error).__module__
    message = str(error) or name

    if name == "RuleValidationError":
        issues = getattr(error, "issues", ())
        fields = {}
        for issue in issues:
            key = f"{issue.rule_id}.{issue.field}" if issue.rule_id else issue.field or "rule"
            fields[key] = f"{issue.code}: {issue.message}"
        return ApiError(RULE_INVALID, message, status=422, fields=fields)
    if name == "RevisionConflict":
        return ApiError(
            RULE_CONFLICT,
            message,
            status=409,
            details={"kind": CONFLICT},
        )
    if name == "StoreError":
        return ApiError(STORE_ERROR, message, status=409)
    if name == "EvidenceError":
        return ApiError(EVIDENCE_INVALID, message, status=422)
    if name == "PlanError":
        return ApiError(PLAN_NOT_REPRESENTABLE, message, status=422)
    if name == "EnforcementUnavailable":
        return ApiError(SERVICE_UNAVAILABLE, message, status=503)
    if name == "ScopeError":
        return ApiError(ACCREDITATION_FAILED, message, status=409)
    if name == "IdentityError":
        return ApiError(IDENTITY_NOT_ACCREDITED, message, status=409)
    if name == "Rejected":
        return ApiError(PRECONDITION_FAILED, message, status=409)
    if name == "DatasetError":
        return ApiError(SOURCE_UNAVAILABLE, message, status=422)
    if name == "ConsoleError":
        return ApiError(PRECONDITION_FAILED, message, status=422)
    if "execution" in module or "enforcement" in module:
        if "not support" in message.lower() or "no soport" in message.lower():
            return ApiError(UNSUPPORTED, message, status=501)
    return ApiError(PRECONDITION_FAILED, message, status=422)


def guard(call: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Ejecuta un caso de uso traduciendo sus errores de dominio.

    Las rutas nunca dejan escapar una excepción del núcleo: o devuelven el
    resultado, o un error de contrato con código estable.
    """
    try:
        return call(*args, **kwargs)
    except ApiError:
        raise
    except Exception as error:  # noqa: BLE001 - la traducción es la razón de ser
        raise translate(error) from error


def not_found(what: str, identifier: Mapping[str, str] | str) -> ApiError:
    """Recurso inexistente con identificador seguro (nunca una ruta del sistema)."""
    return ApiError(
        NOT_FOUND,
        f"No existe {what}.",
        status=404,
        details={"id": identifier} if isinstance(identifier, str) else dict(identifier),
    )


def stale_confirmation(reason: str) -> ApiError:
    """Confirmación caducada o invalidada por un cambio de estado."""
    return ApiError(
        STALE,
        reason
        or (
            "La confirmación ya no es válida: el estado cambió desde que se preparó. "
            "Vuelve a preparar la operación."
        ),
        status=409,
    )

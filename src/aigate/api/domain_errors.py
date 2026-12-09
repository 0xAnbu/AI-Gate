"""Traducción de errores de dominio al contrato HTTP.

La capa de aplicación no sabe qué es un código de estado: lanza errores con
significado de dominio. Aquí se convierten una sola vez en :class:`ApiError`, con
códigos estables que el frontend traduce sin leer el mensaje.

Los conflictos de revisión, las precondiciones incumplidas y el helper no
disponible **no** son fallos genéricos: cada uno tiene código propio porque el
operador decide distinto en cada caso.

El emparejamiento se hace por **tipo importado** y por el atributo estable
``code`` que las familias de error ya declaran, nunca por ``type(error).__name__``
ni por el texto del módulo: renombrar una clase (o un módulo) no puede degradar un
error de dominio a un 422 genérico en silencio. Lo que no se reconoce se registra
y se publica como ``internal_error`` (500), que es honesto: no es una
precondición del operador.

El **texto** del error no es parte del contrato por defecto. Solo viaja cuando la
familia es una instrucción escrita para el operador (``Contract.opaque = False``) y
además supera el filtro de fuga; los fallos de E/S y de transporte —almacén,
evidencias, dataset, helper— publican el mensaje curado de su código y dejan el
texto real en el registro del servidor. Un mensaje nunca lleva rutas del sistema,
credenciales ni trazas (``aigate.api.redaction``).
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from aigate.api.errors import (
    CONFLICT,
    INTERNAL_ERROR,
    NOT_FOUND,
    PRECONDITION_FAILED,
    SERVICE_UNAVAILABLE,
    STALE,
    VALIDATION_FAILED,
    ApiError,
)
from aigate.api.redaction import publishable
from aigate.application.config import ConsoleError
from aigate.application.services.operations import ConfirmationError, OperationInFlight
from aigate.enforcement.client import EnforcementUnavailable
from aigate.enforcement.nft import PlanError
from aigate.enforcement.scope import ScopeError
from aigate.execution.identity import IdentityError
from aigate.features.dataset import DatasetError
from aigate.policy.events import EvidenceError
from aigate.policy.rules import RuleValidationError
from aigate.policy.store import RevisionConflict, StoreError

logger = logging.getLogger("aigate.api")

#: Códigos propios del dominio de AIGate (contrato estable, en inglés como el resto).
RULE_CONFLICT = "revision_conflict"
RULE_INVALID = "rule_invalid"
STORE_ERROR = "store_error"
EVIDENCE_INVALID = "evidence_invalid"
PLAN_NOT_REPRESENTABLE = "plan_not_representable"
CONFIRMATION_STALE = "confirmation_stale"
CONFIRMATION_MISSING = "confirmation_missing"
ACKNOWLEDGEMENT_REQUIRED = "acknowledgement_required"
OPERATION_IN_FLIGHT = "operation_in_flight"
ACCREDITATION_FAILED = "accreditation_failed"
IDENTITY_NOT_ACCREDITED = "identity_not_accredited"
SOURCE_UNAVAILABLE = "source_unavailable"
CAPABILITY_UNAVAILABLE = "capability_unavailable"

#: Mensaje del contrato cuando el fallo no es del operador ni está tipado.
INTERNAL_MESSAGE = "Error interno del servidor. Revisa el registro de la consola."

#: Mensaje curado por código del contrato: qué puede hacer el operador, sin texto del
#: sistema. Es el mensaje que se publica cuando el texto del dominio no es publicable.
CURATED: dict[str, str] = {
    RULE_CONFLICT: ("Otra sesión guardó antes que tú: recarga el borrador y repite la operación."),
    RULE_INVALID: "La regla no cumple el esquema de políticas.",
    STORE_ERROR: (
        "El almacén de políticas no se puede leer o no es válido, y no se ha cambiado nada. "
        "Revisa el registro de la consola antes de continuar."
    ),
    EVIDENCE_INVALID: "La evidencia no tiene el formato que exige el contrato.",
    PLAN_NOT_REPRESENTABLE: (
        "La política no se puede representar con el motor de aplicación disponible."
    ),
    SOURCE_UNAVAILABLE: "La fuente solicitada no está disponible en esta instalación.",
    IDENTITY_NOT_ACCREDITED: "La identidad del proceso no está acreditada para esta operación.",
    SERVICE_UNAVAILABLE: (
        "El helper de aplicación no está disponible ahora; no se ha ejecutado nada."
    ),
    ACCREDITATION_FAILED: "El ámbito acreditado no permite esta operación.",
    OPERATION_IN_FLIGHT: (
        "Otra petición está ejecutando esta operación ahora mismo; espera su resultado."
    ),
    CONFIRMATION_STALE: (
        "La confirmación ya no es válida porque el estado cambió. Vuelve a prepararla."
    ),
    CONFIRMATION_MISSING: "No hay ninguna confirmación preparada con ese identificador.",
    ACKNOWLEDGEMENT_REQUIRED: (
        "Falta el reconocimiento explícito de que la operación retira todas las reglas."
    ),
    PRECONDITION_FAILED: (
        "La operación no se puede preparar con el estado actual: revisa el estado del "
        "helper y vuelve a intentarlo."
    ),
    CONFLICT: "Hay una operación pendiente que impide continuar; resuélvela antes.",
    VALIDATION_FAILED: "La petición no cumple el contrato.",
    NOT_FOUND: "No existe el recurso solicitado.",
    STALE: "El estado ya no describe lo que hay ahora; repite la lectura.",
}

#: Mensajes por causa del transporte del helper (``EnforcementUnavailable.code``).
HELPER_MESSAGES: dict[str, str] = {
    "helper_missing": (
        "El helper de aplicación no está instalado o no se puede ejecutar en esta instalación."
    ),
    "sudo_denied": (
        "El helper rechazó la elevación configurada; revisa el transporte de la consola."
    ),
    "transport_timeout": (
        "El helper no respondió a tiempo: el resultado de la operación es desconocido."
    ),
    "invalid_response": (
        "El helper devolvió una respuesta fuera del protocolo; no se interpretó nada."
    ),
}


@dataclass(frozen=True)
class Contract:
    """Contrato HTTP de una familia de errores del dominio.

    ``codes`` refina por el atributo ``code`` de la excepción, que es el dato
    estable que el dominio publica (``helper_missing``, ``expired``…) y
    ``messages`` da el mensaje curado de esas causas.

    Con ``opaque`` el texto de la excepción **no** se publica nunca: es el caso de los
    errores de transporte, cuyo texto es siempre el erratum del sistema. En el resto de
    familias el texto se publica solo si supera el filtro de fuga; si no, se sustituye
    por el mensaje curado de su código (``CURATED``).
    """

    code: str
    status: int
    codes: Mapping[str, tuple[str, int]] = field(default_factory=dict)
    messages: Mapping[str, str] = field(default_factory=dict)
    opaque: bool = False


#: Causas que declara ``EnforcementUnavailable``; todas son "no disponible ahora".
_HELPER_CODES = ("helper_missing", "sudo_denied", "transport_timeout", "invalid_response")

#: Familias reconocidas, de la más específica a la más general.
FAMILIES: tuple[tuple[type[BaseException], Contract], ...] = (
    (RevisionConflict, Contract(RULE_CONFLICT, 409)),
    # El texto de un ``StoreError`` mezcla dos cosas: la instrucción del operador
    # (``revisión r9999 no publicada``) y el erratum de la E/S con la ruta del almacén.
    # Se publica lo primero y el filtro sustituye lo segundo por el mensaje curado.
    (StoreError, Contract(STORE_ERROR, 409)),
    (RuleValidationError, Contract(RULE_INVALID, 422)),
    (EvidenceError, Contract(EVIDENCE_INVALID, 422)),
    (PlanError, Contract(PLAN_NOT_REPRESENTABLE, 422)),
    (DatasetError, Contract(SOURCE_UNAVAILABLE, 422)),
    (IdentityError, Contract(IDENTITY_NOT_ACCREDITED, 409)),
    (
        EnforcementUnavailable,
        Contract(
            SERVICE_UNAVAILABLE,
            503,
            {code: (SERVICE_UNAVAILABLE, 503) for code in _HELPER_CODES},
            HELPER_MESSAGES,
            opaque=True,
        ),
    ),
    (ScopeError, Contract(ACCREDITATION_FAILED, 409)),
    (OperationInFlight, Contract(OPERATION_IN_FLIGHT, 409)),
    (
        ConfirmationError,
        Contract(
            CONFIRMATION_STALE,
            409,
            {
                "unknown_confirmation": (CONFIRMATION_MISSING, 404),
                "unknown_operation": (NOT_FOUND, 404),
                "expired": (STALE, 409),
                "consumed": (STALE, 409),
                "invalidated": (STALE, 409),
                "operation_pending": (CONFLICT, 409),
                "invalid_id": (VALIDATION_FAILED, 422),
                "invalid_kind": (VALIDATION_FAILED, 422),
                "invalid_request": (VALIDATION_FAILED, 422),
            },
        ),
    ),
    (
        ConsoleError,
        Contract(
            PRECONDITION_FAILED,
            422,
            {
                "invalidated": (CONFIRMATION_STALE, 409),
                "acknowledgement_required": (ACKNOWLEDGEMENT_REQUIRED, 409),
                "operation_pending": (CONFLICT, 409),
            },
        ),
    ),
)

#: Índice por código declarado: reconocer un error renombrado que conserva su código.
_CODE_INDEX: dict[str, tuple[str, int]] = {
    sub: refined for _, contract in FAMILIES for sub, refined in contract.codes.items()
}


def _fields(issues: Iterable[Any]) -> dict[str, str]:
    """Campos afectados por una validación de reglas, listos para el operador."""
    fields: dict[str, str] = {}
    for issue in issues:
        field_name = getattr(issue, "field", "") or "rule"
        rule_id = getattr(issue, "rule_id", "")
        key = f"{rule_id}.{field_name}" if rule_id else field_name
        code = getattr(issue, "code", "")
        message = getattr(issue, "message", "")
        fields[key] = f"{code}: {message}" if code else str(message)
    return fields


def _code_of(error: BaseException) -> str | None:
    code = getattr(error, "code", None)
    return code if isinstance(code, str) and code else None


def _message(contract: Contract, code: str, error: BaseException) -> str:
    """Mensaje publicable del error; el texto crudo queda en el registro del servidor.

    Se publica el texto del dominio solo si la familia no es opaca y el texto supera el
    filtro de fuga. En cualquier otro caso se publica el mensaje curado de la causa, y el
    texto real —que puede contener la ruta del almacén o del registro del agente— se
    registra para quien opera el servidor.
    """
    text = str(error).strip()
    if not contract.opaque and publishable(text):
        return text
    message = contract.messages.get(_code_of(error) or "") or CURATED.get(code) or INTERNAL_MESSAGE
    logger.warning("detalle del error reservado al servidor (%s): %s", code, text)
    return message


def translate(error: BaseException) -> ApiError:
    """Convierte un error del núcleo en el error de contrato correspondiente."""
    if isinstance(error, ApiError):
        return error
    for family, contract in FAMILIES:
        if not isinstance(error, family):
            continue
        code, status = contract.code, contract.status
        refined = contract.codes.get(_code_of(error) or "")
        if refined is not None:
            code, status = refined
        message = _message(contract, code, error)
        if isinstance(error, RuleValidationError):
            return ApiError(code, message, status=status, fields=_fields(error.issues))
        return ApiError(code, message, status=status)

    # Un error de dominio renombrado que conserva su código estable sigue siendo
    # reconocible: el contrato no depende del nombre de la clase.
    renamed = _CODE_INDEX.get(_code_of(error) or "")
    if renamed is not None:
        contract = Contract(renamed[0], renamed[1], messages=HELPER_MESSAGES, opaque=True)
        return ApiError(renamed[0], _message(contract, renamed[0], error), status=renamed[1])

    logger.exception("error de dominio no tipado: %s", type(error).__module__)
    return ApiError(INTERNAL_ERROR, INTERNAL_MESSAGE, status=500)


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


def stale_result(reason: str, details: Mapping[str, str] | None = None) -> ApiError:
    """Cálculo previo que ya no describe el estado actual: se repite, no se simula."""
    return ApiError(STALE, reason, status=409, details=details)

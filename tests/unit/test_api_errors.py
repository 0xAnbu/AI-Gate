"""Traducción de errores: códigos estables, sin trazas y sin genéricos engañosos.

El contrato no puede degradar un error de dominio a un 422 porque alguien renombre
una clase: se empareja por tipo importado y por el atributo ``code`` del dominio.
"""

from __future__ import annotations

import pytest

from aigate.api.domain_errors import (
    CONFIRMATION_MISSING,
    RULE_CONFLICT,
    RULE_INVALID,
    SOURCE_UNAVAILABLE,
    STORE_ERROR,
    guard,
    translate,
)
from aigate.api.errors import (
    INTERNAL_ERROR,
    NOT_FOUND,
    PRECONDITION_FAILED,
    SERVICE_UNAVAILABLE,
    STALE,
    VALIDATION_FAILED,
    ApiError,
)
from aigate.application.config import ConsoleError
from aigate.application.services.operations import ConfirmationError
from aigate.enforcement.client import EnforcementUnavailable
from aigate.enforcement.nft import PlanError
from aigate.features.dataset import DatasetError
from aigate.features.quality import QualityError
from aigate.policy.events import EvidenceError
from aigate.policy.rules import Issue, RuleValidationError
from aigate.policy.store import RevisionConflict, StoreError


@pytest.mark.parametrize(
    ("error", "code", "status"),
    [
        (RevisionConflict("otro escritor se adelantó"), RULE_CONFLICT, 409),
        (StoreError("no hay almacén"), STORE_ERROR, 409),
        (EvidenceError("unión incoherente"), "evidence_invalid", 422),
        (PlanError("not_representable", "plan no representable"), "plan_not_representable", 422),
        (DatasetError("dataset incoherente"), SOURCE_UNAVAILABLE, 422),
        (QualityError("calidad insuficiente"), SOURCE_UNAVAILABLE, 422),
        (ConsoleError("fuente no disponible"), PRECONDITION_FAILED, 422),
    ],
)
def test_known_domain_errors_keep_their_own_code(error, code, status) -> None:
    translated = translate(error)

    assert (translated.code, translated.status) == (code, status)
    assert translated.message == str(error)


def test_revision_conflict_is_not_a_generic_precondition() -> None:
    """Un conflicto de revisión es 409 con su código, no un 422 de precondición."""
    translated = translate(RevisionConflict("versión esperada obsoleta"))

    assert translated.code != PRECONDITION_FAILED
    assert translated.status != 422


def test_rule_validation_error_lists_the_offending_fields() -> None:
    error = RuleValidationError(
        [
            Issue("r1", "match.dst_port", "outside_range", "puerto fuera de rango"),
            Issue(None, "revision", "empty", "la revisión no tiene reglas"),
        ]
    )

    translated = translate(error)

    assert (translated.code, translated.status) == (RULE_INVALID, 422)
    assert translated.fields == {
        "r1.match.dst_port": "outside_range: puerto fuera de rango",
        "revision": "empty: la revisión no tiene reglas",
    }


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (EnforcementUnavailable("helper_missing", "helper no instalado"), SERVICE_UNAVAILABLE),
        (EnforcementUnavailable("transport_timeout", "resultado desconocido"), SERVICE_UNAVAILABLE),
    ],
)
def test_helper_failures_are_service_unavailable(error, code) -> None:
    assert translate(error).code == code


@pytest.mark.parametrize(
    ("error", "code", "status"),
    [
        (ConfirmationError("expired", "la confirmación caducó"), STALE, 409),
        (ConfirmationError("consumed", "ya consumida"), STALE, 409),
        (ConfirmationError("operation_pending", "hay una operación sin resolver"), "conflict", 409),
        (
            ConfirmationError("unknown_confirmation", "no existe"),
            CONFIRMATION_MISSING,
            404,
        ),
        (ConfirmationError("unknown_operation", "no existe"), NOT_FOUND, 404),
        (ConfirmationError("invalid_id", "identificador inválido"), VALIDATION_FAILED, 422),
    ],
)
def test_confirmation_codes_are_refined_by_the_domain_code(error, code, status) -> None:
    translated = translate(error)

    assert (translated.code, translated.status) == (code, status)


def test_a_renamed_domain_error_keeps_its_stable_code() -> None:
    """Renombrar la clase (o su módulo) no puede cambiar el contrato."""

    class RenamedByACampaign(Exception):
        code = "helper_missing"

    translated = translate(RenamedByACampaign("el helper no responde"))

    assert (translated.code, translated.status) == (SERVICE_UNAVAILABLE, 503)
    assert translated.code != PRECONDITION_FAILED


def test_an_unknown_error_is_internal_and_never_a_precondition() -> None:
    """Lo no tipado es un fallo interno del servidor, no una precondición del operador."""

    class Mystery(Exception):
        pass

    translated = translate(Mystery("boom en /home/operador/secreto.py line 42"))

    assert (translated.code, translated.status) == (INTERNAL_ERROR, 500)
    assert translated.code != PRECONDITION_FAILED
    assert "/home/operador" not in translated.message
    assert "Traceback" not in translated.message


def test_domain_messages_never_carry_a_traceback() -> None:
    translated = translate(RevisionConflict("conflicto"))

    assert "Traceback" not in translated.message
    assert "site-packages" not in translated.message


def test_guard_passes_contract_errors_through_and_translates_the_rest() -> None:
    original = ApiError("rule_invalid", "campo inválido", status=422, fields={"a": "b"})

    def raises_contract():
        raise original

    def raises_domain():
        raise RevisionConflict("conflicto")

    with pytest.raises(ApiError) as contract:
        guard(raises_contract)
    assert contract.value is original
    with pytest.raises(ApiError) as caught:
        guard(raises_domain)
    assert caught.value.code == RULE_CONFLICT


def test_guard_returns_the_use_case_result() -> None:
    assert guard(lambda a, b=0: a + b, 2, b=3) == 5

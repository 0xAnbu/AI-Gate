"""Rutas de reglas y revisiones.

Ninguna garantía vive aquí: la validación de dominio, el reconocimiento de una
regla sin selectores, la versión esperada y los conflictos los decide
``RuleService``. La ruta solo traduce HTTP ↔ caso de uso.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request

from aigate.api.domain_errors import guard
from aigate.api.schemas.rules import (
    DraftOut,
    EnabledIn,
    ImportIn,
    MutationOut,
    RestoreIn,
    RevisionOut,
    SaveIn,
    SaveOut,
    ValidationOut,
)
from aigate.application.services.rules import RuleService, validation_report

router = APIRouter(tags=["rules"])


def _service(request: Request) -> RuleService:
    return request.app.state.rules


@router.get("/rules/schema")
def rules_schema(request: Request) -> dict[str, Any]:
    """Qué puede ofrecer el editor: tipos, acciones, selectores y su tabla de límites."""
    return guard(_service(request).schema)


@router.get("/rules/draft", response_model=DraftOut)
def draft(request: Request) -> DraftOut:
    return DraftOut(**guard(_service(request).draft))


@router.post("/rules", response_model=MutationOut, status_code=201)
def create_rule(
    request: Request,
    payload: dict[str, Any],
    expected_version: int | None = Query(default=None),
    acknowledge_empty_selector: bool = Query(default=False),
) -> MutationOut:
    """Alta en el borrador. Exige reconocimiento si la regla no declara selectores."""
    outcome = guard(
        _service(request).create,
        payload,
        expected_version=expected_version,
        acknowledge_empty_selector=acknowledge_empty_selector,
    )
    return MutationOut(draft=DraftOut(**outcome.draft), rule_id=outcome.rule_id)


@router.put("/rules/{rule_id}", response_model=MutationOut)
def update_rule(
    request: Request,
    rule_id: str,
    payload: dict[str, Any],
    expected_version: int | None = Query(default=None),
    acknowledge_empty_selector: bool = Query(default=False),
) -> MutationOut:
    outcome = guard(
        _service(request).update,
        rule_id,
        payload,
        expected_version=expected_version,
        acknowledge_empty_selector=acknowledge_empty_selector,
    )
    return MutationOut(draft=DraftOut(**outcome.draft), rule_id=outcome.rule_id)


@router.delete("/rules/{rule_id}", response_model=MutationOut)
def delete_rule(
    request: Request,
    rule_id: str,
    expected_version: int | None = Query(default=None),
) -> MutationOut:
    outcome = guard(_service(request).delete, rule_id, expected_version=expected_version)
    return MutationOut(draft=DraftOut(**outcome.draft), rule_id=outcome.rule_id)


@router.post("/rules/{rule_id}/enabled", response_model=MutationOut)
def set_enabled(request: Request, rule_id: str, body: EnabledIn) -> MutationOut:
    outcome = guard(
        _service(request).set_enabled,
        rule_id,
        body.enabled,
        expected_version=body.expected_version,
    )
    return MutationOut(draft=DraftOut(**outcome.draft), rule_id=outcome.rule_id)


@router.post("/rules/validate", response_model=ValidationOut)
def validate_rules_endpoint(request: Request, payload: list[dict[str, Any]]) -> ValidationOut:
    """Valida un conjunto de reglas sin tocar el almacén."""
    report = guard(validation_report, payload)
    return ValidationOut(**{key: report[key] for key in ("ok", "errors", "warnings")})


@router.post("/rules/import", response_model=MutationOut)
def import_rules(request: Request, body: ImportIn) -> MutationOut:
    """Sustituye el borrador completo con las mismas precondiciones que una alta."""
    outcome = guard(
        _service(request).replace,
        body.rules,
        expected_version=body.expected_version,
        acknowledge_empty_selector=body.acknowledge_empty_selector,
    )
    return MutationOut(draft=DraftOut(**outcome.draft))


# --- revisiones -------------------------------------------------------------------


@router.get("/revisions")
def list_revisions(request: Request) -> list[dict[str, Any]]:
    return guard(_service(request).revisions)


@router.get("/revisions/diff")
def diff(
    request: Request,
    old: str = Query(min_length=1),
    new: str = Query(min_length=1),
) -> dict[str, Any]:
    """Diferencia entre dos revisiones, calculada en backend."""
    return guard(_service(request).diff, old, new)


@router.get("/revisions/{revision_id}", response_model=RevisionOut)
def read_revision(request: Request, revision_id: str) -> RevisionOut:
    return RevisionOut(revision=guard(_service(request).revision, revision_id))


@router.post("/revisions", response_model=SaveOut, status_code=201)
def save_revision(request: Request, body: SaveIn) -> SaveOut:
    """Publica el borrador como revisión. Guardar nunca aplica nada."""
    return SaveOut(
        **guard(_service(request).save, body.message, expected_version=body.expected_version)
    )


@router.post("/revisions/{revision_id}/restore", response_model=RevisionOut, status_code=201)
def restore_revision(request: Request, revision_id: str, body: RestoreIn) -> RevisionOut:
    payload = guard(
        _service(request).restore,
        revision_id,
        expected_version=body.expected_version,
        message=body.message,
    )
    return RevisionOut(**payload)

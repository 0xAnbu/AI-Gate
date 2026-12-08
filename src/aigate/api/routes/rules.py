"""Rutas de reglas y revisiones.

Ninguna garantía vive aquí: la validación de dominio, el reconocimiento de una
regla sin selectores, la versión esperada, la revisión vigente esperada y los
conflictos los decide ``RuleService``. La ruta solo traduce HTTP ↔ caso de uso y,
cuando el caso de uso habla en términos de almacén (``StoreError``), decide si el
recurso pedido existe —un identificador desconocido es un 404, no un conflicto—.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request

from aigate.api.domain_errors import guard, not_found
from aigate.api.errors import VALIDATION_FAILED, ApiError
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
from aigate.policy.store import DRAFT, EMPTY, HEAD

router = APIRouter(tags=["rules"])

#: Mensaje del contrato cuando el cliente guarda sin declarar lo que vio.
HEAD_REQUIRED = (
    "declara en expected_head la revisión vigente que viste (null si no había ninguna): "
    "guardar sin ella escribiría sobre lo publicado por otro"
)


def _service(request: Request) -> RuleService:
    return request.app.state.rules


def _draft(request: Request) -> DraftOut:
    return DraftOut(head=guard(_service(request).head), **guard(_service(request).draft))


def _outcome(request: Request, outcome) -> MutationOut:
    """Resultado de una mutación, con el HEAD vigente para el siguiente intento."""
    return MutationOut(draft=_draft(request), rule_id=outcome.rule_id)


def _declared_head(body: SaveIn | RestoreIn) -> str | None:
    """``expected_head`` se declara siempre, aunque sea ``null``."""
    if "expected_head" not in body.model_fields_set:
        raise ApiError(
            VALIDATION_FAILED,
            HEAD_REQUIRED,
            status=422,
            fields={"expected_head": HEAD_REQUIRED},
        )
    return body.expected_head


def _known(request: Request, revision_id: str) -> str:
    """Una revisión no publicada es un 404, nunca un error de almacén con rutas dentro."""
    if revision_id not in {item["id"] for item in guard(_service(request).revisions)}:
        raise not_found("la revisión", revision_id)
    return revision_id


def _known_ref(request: Request, ref: str) -> str:
    """Una referencia puede ser una revisión publicada o un alias del almacén."""
    if ref in (HEAD, DRAFT, EMPTY):
        return ref
    return _known(request, ref)


@router.get("/rules/schema")
def rules_schema(request: Request) -> dict[str, Any]:
    """Qué puede ofrecer el editor: tipos, acciones, selectores y su tabla de límites."""
    return guard(_service(request).schema)


@router.get("/rules/draft", response_model=DraftOut)
def draft(request: Request) -> DraftOut:
    return _draft(request)


@router.post("/rules", response_model=MutationOut, status_code=201)
def create_rule(
    request: Request,
    payload: dict[str, Any],
    expected_version: int | None = Query(default=None, ge=0),
    acknowledge_empty_selector: bool = Query(default=False),
) -> MutationOut:
    """Alta en el borrador. Exige reconocimiento si la regla no declara selectores."""
    outcome = guard(
        _service(request).create,
        payload,
        expected_version=expected_version,
        acknowledge_empty_selector=acknowledge_empty_selector,
    )
    return _outcome(request, outcome)


@router.put("/rules/{rule_id}", response_model=MutationOut)
def update_rule(
    request: Request,
    rule_id: str,
    payload: dict[str, Any],
    expected_version: int | None = Query(default=None, ge=0),
    acknowledge_empty_selector: bool = Query(default=False),
) -> MutationOut:
    outcome = guard(
        _service(request).update,
        rule_id,
        payload,
        expected_version=expected_version,
        acknowledge_empty_selector=acknowledge_empty_selector,
    )
    return _outcome(request, outcome)


@router.delete("/rules/{rule_id}", response_model=MutationOut)
def delete_rule(
    request: Request,
    rule_id: str,
    expected_version: int | None = Query(default=None, ge=0),
) -> MutationOut:
    outcome = guard(_service(request).delete, rule_id, expected_version=expected_version)
    return _outcome(request, outcome)


@router.post("/rules/{rule_id}/enabled", response_model=MutationOut)
def set_enabled(request: Request, rule_id: str, body: EnabledIn) -> MutationOut:
    outcome = guard(
        _service(request).set_enabled,
        rule_id,
        body.enabled,
        expected_version=body.expected_version,
    )
    return _outcome(request, outcome)


@router.post("/rules/validate", response_model=ValidationOut)
def validate_rules_endpoint(request: Request, payload: list[dict[str, Any]]) -> ValidationOut:
    """Valida un conjunto de reglas sin tocar el almacén."""
    report = guard(validation_report, payload)
    return ValidationOut(
        ok=report["ok"],
        errors=report["errors"],
        warnings=report["warnings"],
        rules=report["rules"],
    )


@router.post("/rules/import", response_model=MutationOut)
def import_rules(request: Request, body: ImportIn) -> MutationOut:
    """Sustituye el borrador completo con las mismas precondiciones que una alta."""
    outcome = guard(
        _service(request).replace,
        body.rules,
        expected_version=body.expected_version,
        acknowledge_empty_selector=body.acknowledge_empty_selector,
    )
    return _outcome(request, outcome)


# --- revisiones -------------------------------------------------------------------


@router.get("/revisions")
def list_revisions(request: Request) -> list[dict[str, Any]]:
    """Revisiones publicadas, la más reciente primero (con su digest y su cadena)."""
    return guard(_service(request).revisions)


@router.get("/revisions/diff")
def diff(
    request: Request,
    old: str = Query(min_length=1, max_length=32),
    new: str = Query(min_length=1, max_length=32),
) -> dict[str, Any]:
    """Diferencia entre dos referencias (``head``, ``draft``, ``empty`` o ``rNNNN``)."""
    return guard(_service(request).diff, _known_ref(request, old), _known_ref(request, new))


@router.get("/revisions/{revision_id}", response_model=RevisionOut)
def read_revision(request: Request, revision_id: str) -> RevisionOut:
    return RevisionOut(revision=guard(_service(request).revision, _known(request, revision_id)))


@router.post("/revisions", response_model=SaveOut, status_code=201)
def save_revision(request: Request, body: SaveIn) -> SaveOut:
    """Publica el borrador como revisión. Guardar nunca aplica nada."""
    return SaveOut(
        **guard(
            _service(request).save,
            body.message,
            expected_head=_declared_head(body),
            expected_version=body.expected_version,
        )
    )


@router.post("/revisions/{revision_id}/restore", response_model=RevisionOut, status_code=201)
def restore_revision(request: Request, revision_id: str, body: RestoreIn) -> RevisionOut:
    """Restaura una revisión en el borrador: ni la aplica ni la reenvía a nadie."""
    payload = guard(
        _service(request).restore,
        _known(request, revision_id),
        expected_head=_declared_head(body),
        expected_version=body.expected_version,
        message=body.message,
    )
    return RevisionOut(revision=payload["revision"])

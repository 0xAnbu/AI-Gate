"""Casos de uso de reglas: la autoridad sobre el almacén de políticas.

Lo que antes solo garantizaba la vista —validación de dominio, reconocimiento
obligatorio de una regla sin selectores, versión esperada del borrador y
detección de conflictos— vive aquí. Una petición directa a la API recibe
exactamente las mismas precondiciones que la consola.

La interfaz puede validar antes para dar mejor experiencia; no decide.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from aigate.policy import engine
from aigate.policy.rules import (
    ACTIONS,
    ALLOWED_ACTIONS,
    CATEGORIES,
    DEFAULT_PRIORITY,
    PROTOCOLS,
    RULE_DIRECTIONS,
    Issue,
    RuleValidationError,
    parse_rule,
    validate_rules,
)
from aigate.policy.store import PolicyStore, SaveResult

#: Código del reconocimiento obligatorio cuando una regla no declara selectores.
EMPTY_SELECTOR_CODE = "no_selectors"

#: Texto del reconocimiento obligatorio. Es el que la consola muestra y el que la API
#: devuelve tal cual en el ``message`` del error: se conserva literal para que la regla
#: sin selectores se explique igual en las dos interfaces.
EMPTY_SELECTOR_MESSAGE = (
    "sin selectores la regla cubre todo el ámbito {scope}; "
    "márcalo explícitamente si es lo que quieres"
)


def empty_selector_issue(rule_id: str | None, scope: str) -> Issue:
    """La regla sin selectores cubre todo su ámbito: hay que reconocerlo explícitamente."""
    return Issue(
        rule_id,
        "match",
        EMPTY_SELECTOR_CODE,
        EMPTY_SELECTOR_MESSAGE.format(scope=scope),
    )


@dataclass(frozen=True)
class DraftOutcome:
    """Resultado de una mutación del borrador."""

    draft: dict[str, Any]
    rule_id: str = ""


class RuleService:
    """Operaciones sobre el borrador y las revisiones, con sus garantías."""

    def __init__(self, store: PolicyStore) -> None:
        self.store = store

    # --- lectura ------------------------------------------------------------------

    def draft(self) -> dict[str, Any]:
        return self.store.draft()

    def status(self) -> dict[str, Any]:
        """Estado del almacén tal cual: versión del borrador, HEAD y cambios pendientes."""
        return self.store.status()

    def schema(self) -> dict[str, Any]:
        """Contrato del editor: lo que la interfaz puede ofrecer, sin inventarlo."""
        return {
            "kinds": sorted(ALLOWED_ACTIONS),
            "actions": list(ACTIONS),
            "allowed_actions": {kind: list(values) for kind, values in ALLOWED_ACTIONS.items()},
            "protocols": list(PROTOCOLS),
            "directions": list(RULE_DIRECTIONS),
            "categories": list(CATEGORIES),
            "default_priority": DEFAULT_PRIORITY,
            "selector_table": [dict(row) for row in engine.SELECTOR_TABLE],
            "requires_empty_selector_ack": True,
            "empty_selector_code": EMPTY_SELECTOR_CODE,
        }

    def head(self) -> str | None:
        """Revisión vigente; es el ``expected_head`` que el cliente debe declarar al guardar."""
        return self.store.head()

    def revisions(self) -> list[dict[str, Any]]:
        return self.store.history()

    def revision(self, revision_id: str) -> dict[str, Any]:
        return self.store.revision(revision_id).to_dict()

    def diff(self, old: str, new: str) -> dict[str, Any]:
        return self.store.diff(old, new)

    def validate_draft(self) -> dict[str, Any]:
        report = self.store.validate_draft()
        return {
            "ok": report.ok,
            "errors": [_issue(item) for item in report.errors],
            "warnings": [_issue(item) for item in report.warnings],
        }

    # --- validación autoritativa ---------------------------------------------------

    def check(
        self,
        payload: Mapping[str, Any],
        *,
        acknowledge_empty_selector: bool = False,
    ) -> dict[str, Any]:
        """Valida un payload de regla y exige el reconocimiento de regla sin selectores."""
        rule, issues = parse_rule(payload)
        problems = list(issues)
        if rule is not None and rule.match.is_empty() and not acknowledge_empty_selector:
            problems.append(empty_selector_issue(rule.id, rule.scope))
        if problems:
            raise RuleValidationError(problems)
        assert rule is not None  # parse_rule devuelve regla o problemas
        return rule.to_dict()

    # --- mutaciones del borrador ---------------------------------------------------

    def create(
        self,
        payload: Mapping[str, Any],
        *,
        expected_version: int | None = None,
        acknowledge_empty_selector: bool = False,
    ) -> DraftOutcome:
        data = self.check(payload, acknowledge_empty_selector=acknowledge_empty_selector)
        draft = self.store.add_rule(data, expected_version=expected_version)
        return DraftOutcome(draft=draft, rule_id=str(data["id"]))

    def update(
        self,
        rule_id: str,
        payload: Mapping[str, Any],
        *,
        expected_version: int | None = None,
        acknowledge_empty_selector: bool = False,
    ) -> DraftOutcome:
        if str(payload.get("id", "")) != rule_id:
            raise RuleValidationError(
                [Issue(rule_id, "id", "id_mismatch", "el id del cuerpo debe coincidir con la ruta")]
            )
        data = self.check(payload, acknowledge_empty_selector=acknowledge_empty_selector)
        draft = self.store.update_rule(data, expected_version=expected_version)
        return DraftOutcome(draft=draft, rule_id=rule_id)

    def delete(self, rule_id: str, *, expected_version: int | None = None) -> DraftOutcome:
        draft = self.store.delete_rule(rule_id, expected_version=expected_version)
        return DraftOutcome(draft=draft, rule_id=rule_id)

    def set_enabled(
        self,
        rule_id: str,
        enabled: bool,
        *,
        expected_version: int | None = None,
    ) -> DraftOutcome:
        draft = self.store.set_enabled(rule_id, enabled, expected_version=expected_version)
        return DraftOutcome(draft=draft, rule_id=rule_id)

    def replace(
        self,
        items: Iterable[Mapping[str, Any]],
        *,
        expected_version: int | None = None,
        acknowledge_empty_selector: bool = False,
    ) -> DraftOutcome:
        """Sustituye el borrador completo (importación), con las mismas precondiciones."""
        data = [
            self.check(item, acknowledge_empty_selector=acknowledge_empty_selector)
            for item in items
        ]
        draft = self.store.replace_draft(data, expected_version=expected_version)
        return DraftOutcome(draft=draft)

    # --- revisiones ----------------------------------------------------------------

    def save(
        self,
        message: str,
        *,
        expected_head: str | None = None,
        expected_version: int | None = None,
    ) -> dict[str, Any]:
        """Publica el borrador como revisión (nunca lo aplica).

        ``expected_head`` es el HEAD que vio el operador (``None``: no había ninguna
        revisión). No se usa la base vigente como respaldo: una pestaña antigua no debe
        guardar por encima de lo que otro escritor publicó mientras tanto.
        """
        result: SaveResult = self.store.save_draft(
            message, expected_head=expected_head, expected_version=expected_version
        )
        return {
            "revision": result.revision.to_dict(),
            "created": result.created,
        }

    def restore(
        self,
        revision_id: str,
        *,
        expected_head: str | None = None,
        expected_version: int | None = None,
        message: str = "",
    ) -> dict[str, Any]:
        """Restaura una revisión sustituyendo el borrador.

        ``expected_head`` es la base que vio el operador y ``expected_version`` cierra la
        ventana de carrera: cualquier mutación concurrente del borrador cambia la versión
        y produce conflicto.
        """
        revision = self.store.restore(
            revision_id,
            expected_head=expected_head,
            message=message,
            expected_version=expected_version,
        )
        return {"revision": revision.to_dict(), "created": True}

    # --- utilidades ----------------------------------------------------------------

    def rules_of(self, ref: str) -> list[dict[str, Any]]:
        return self.store.raw_rules_for(ref)


def _issue(item: Issue) -> dict[str, Any]:
    return {
        "rule_id": item.rule_id,
        "field": item.field,
        "code": item.code,
        "message": item.message,
        "related": list(item.related),
    }


def validation_report(items: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """Valida un conjunto de reglas sin tocar el almacén (endpoint de validación)."""
    report = validate_rules(list(items))
    return {
        "ok": report.ok,
        "errors": [_issue(item) for item in report.errors],
        "warnings": [_issue(item) for item in report.warnings],
        "rules": [rule.to_dict() for rule in report.rules],
    }

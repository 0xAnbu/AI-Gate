"""Contrato del servicio de reglas (F11): la autoridad sobre el almacén de políticas.

Estas pruebas fijan en la capa de aplicación las garantías que antes solo existían dentro de la
vista Streamlit: validación de dominio, reconocimiento obligatorio de una regla sin selectores,
versión esperada del borrador, ``id`` del cuerpo igual al de la ruta y HEAD visto al guardar. Un
cambio aquí es un cambio de comportamiento observable (o una segunda implementación colada).
"""

from __future__ import annotations

import ast
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from aigate.application.services import rules
from aigate.policy import api
from aigate.policy.rules import (
    ALLOWED_ACTIONS,
    CATEGORIES,
    PROTOCOLS,
    RULE_DIRECTIONS,
    RuleValidationError,
)
from aigate.policy.store import PolicyStore, RevisionConflict

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src"
ENV = {**os.environ, "PYTHONPATH": str(SRC)}
DASHBOARD_RULES = SRC / "aigate" / "dashboard" / "rules.py"


@pytest.fixture
def store(tmp_path) -> PolicyStore:
    policy = PolicyStore(tmp_path / "policy")
    policy.init()
    return policy


@pytest.fixture
def service(store) -> rules.RuleService:
    return rules.RuleService(store)


def wildcard(**extra) -> dict:
    """Regla válida sin ningún selector: cubre todo su ámbito."""
    return {
        "id": "bl-all",
        "kind": "blacklist",
        "reason": "todo",
        "scope": "agent:lab-agent",
        **extra,
    }


def narrow(rule_id: str = "bl-lab") -> dict:
    return {
        "id": rule_id,
        "kind": "blacklist",
        "reason": "laboratorio",
        "scope": "agent:lab-agent",
        "match": {"dst_net": ["10.203.7.1"]},
    }


# --- validación y reconocimiento ---------------------------------------------------------------


def test_wildcard_rule_needs_an_explicit_acknowledgement(service) -> None:
    with pytest.raises(RuleValidationError) as caught:
        service.create(wildcard())
    (issue,) = caught.value.issues
    assert (issue.code, issue.field) == (rules.EMPTY_SELECTOR_CODE, "match")
    # El texto es el que muestra la consola y el que devuelve la API: cambiarlo es un cambio
    # visible para el operador, no un detalle interno.
    assert issue.message == (
        "sin selectores la regla cubre todo el ámbito agent:lab-agent; "
        "márcalo explícitamente si es lo que quieres"
    )
    assert service.draft()["rules"] == []  # nada se escribió
    outcome = service.create(wildcard(), acknowledge_empty_selector=True)
    assert outcome.rule_id == "bl-all"
    assert outcome.draft["rules"][0]["match"] == {}


def test_field_issues_keep_the_domain_code_and_field(service) -> None:
    payload = {**narrow(), "priority": "alta"}
    with pytest.raises(RuleValidationError) as caught:
        service.create(payload)
    assert {"priority"} == {issue.field for issue in caught.value.issues}
    assert service.draft()["rules"] == []


def test_replacing_the_draft_applies_the_same_preconditions(service) -> None:
    with pytest.raises(RuleValidationError):
        service.replace([narrow(), wildcard()])
    assert service.draft()["rules"] == []
    service.replace([narrow(), wildcard()], acknowledge_empty_selector=True)
    assert [r["id"] for r in service.draft()["rules"]] == ["bl-all", "bl-lab"]


# --- concurrencia: versión del borrador y HEAD visto -------------------------------------------


def test_stale_draft_version_is_a_conflict_and_writes_nothing(service, store) -> None:
    seen = service.draft()["version"]
    service.create(narrow())
    with pytest.raises(RevisionConflict):
        service.create(narrow("bl-two"), expected_version=seen)
    assert [r["id"] for r in store.draft()["rules"]] == ["bl-lab"]


def test_delete_and_enable_require_the_version_the_operator_saw(service) -> None:
    service.create(narrow())
    seen = service.draft()["version"]
    service.set_enabled("bl-lab", False, expected_version=seen)
    with pytest.raises(RevisionConflict):
        service.delete("bl-lab", expected_version=seen)
    assert service.draft()["rules"][0]["enabled"] is False
    service.delete("bl-lab", expected_version=service.draft()["version"])
    assert service.draft()["rules"] == []


def test_update_rejects_a_body_id_that_does_not_match_the_path(service) -> None:
    service.create(narrow())
    with pytest.raises(RuleValidationError) as caught:
        service.update("bl-otro", narrow())
    assert [issue.code for issue in caught.value.issues] == ["id_mismatch"]
    assert service.update("bl-lab", {**narrow(), "priority": 5}).draft["rules"][0]["priority"] == 5


def test_saving_uses_the_head_the_operator_saw_not_the_current_base(service, store) -> None:
    first = service.save("vacía", expected_head=None)
    assert first["created"] is True
    assert first["revision"]["message"] == "vacía"
    seen = store.status()["saved_revision"]
    # Otro escritor publica mientras la pestaña estaba abierta.
    service.create(narrow())
    service.save("segunda", expected_head=seen)
    service.create(narrow("bl-otro"))
    with pytest.raises(RevisionConflict):
        service.save("tercera", expected_head=seen)
    assert [r["message"] for r in service.revisions()] == ["segunda", "vacía"]


def test_saving_an_identical_draft_creates_no_revision(service) -> None:
    first = service.save("vacía", expected_head=None)
    head = first["revision"]["id"]
    again = service.save("repetida", expected_head=head)
    assert again["created"] is False and again["revision"]["id"] == head
    assert len(service.revisions()) == 1


def test_restore_publishes_a_new_revision_and_checks_head_and_version(service, store) -> None:
    service.create(narrow())
    original = service.save("con regla", expected_head=None)["revision"]["id"]
    service.delete("bl-lab", expected_version=service.draft()["version"])
    head = store.status()["saved_revision"]
    seen = service.draft()["version"]
    service.create(narrow("bl-otro"))  # mutación concurrente del borrador
    with pytest.raises(RevisionConflict):
        service.restore(original, expected_head=head, expected_version=seen)
    restored = service.restore(
        original, expected_head=head, expected_version=service.draft()["version"]
    )
    revision = restored["revision"]
    assert revision["restored_from"] == original
    assert revision["id"] != original
    assert [r["id"] for r in service.draft()["rules"]] == ["bl-lab"]


# --- lecturas: esquema, validación y estado -----------------------------------------------------


def test_validate_draft_is_the_same_report_as_the_policy_engine(service, store) -> None:
    service.create(narrow())
    service.create({**narrow("bl-two"), "match": {"dst_net": ["10.203.7.1"]}})
    report = service.validate_draft()
    engine = api.run_validate(store, "draft")
    assert report == {k: engine[k] for k in ("ok", "errors", "warnings")}
    assert [w["code"] for w in report["warnings"]] == ["equivalent"]


def test_status_reports_the_draft_and_the_saved_head(service) -> None:
    service.create(narrow())
    saved = service.save("uno", expected_head=None)["revision"]["id"]
    service.set_enabled("bl-lab", False, expected_version=service.draft()["version"])
    status = service.status()
    assert status["saved_revision"] == saved
    assert status["draft"]["pending_changes"] is True
    assert status["draft"]["stale"] is False
    assert service.revision(saved)["id"] == saved
    assert service.revision(saved)["digest"] == service.revisions()[0]["digest"]


def test_schema_offers_exactly_the_domain_contract(service) -> None:
    schema = service.schema()
    assert schema["protocols"] == list(PROTOCOLS)
    assert schema["directions"] == list(RULE_DIRECTIONS)
    assert schema["categories"] == list(CATEGORIES)
    assert schema["kinds"] == sorted(ALLOWED_ACTIONS)
    assert schema["empty_selector_code"] == "no_selectors"
    assert schema["requires_empty_selector_ack"] is True
    assert [row["selector"] for row in schema["selector_table"]][0] == "scope agent:<nombre>"


def test_validation_report_does_not_touch_the_store(service) -> None:
    report = rules.validation_report([wildcard(), narrow()])
    assert report["ok"] is True
    assert [w["code"] for w in report["warnings"]][0] == "no_selectors"
    assert {r["id"] for r in report["rules"]} == {"bl-all", "bl-lab"}
    assert service.draft()["rules"] == []


def test_a_revision_summary_is_json_serialisable(store) -> None:
    """Lo que la vista guarda en ``session_state`` y la API devuelve tiene que ser JSON."""
    service = rules.RuleService(store)
    service.create(narrow())
    json.dumps(service.save("uno", expected_head=None)["revision"])
    json.dumps(service.revisions())
    json.dumps(service.validate_draft())


# --- una sola implementación -------------------------------------------------------------------


def test_the_view_does_not_keep_a_second_validation_path() -> None:
    """La vista no valida ni muta el almacén: solo dibuja lo que decide ``RuleService``."""
    source = DASHBOARD_RULES.read_text(encoding="utf-8")
    tree = ast.parse(source)
    imported = {
        alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
        for alias in node.names
    }
    imported |= {node.module or "" for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}
    assert not imported & {"parse_rule", "validate_rules", "require_rule", "aigate.policy.api"}
    mutations = {
        "add_rule",
        "update_rule",
        "delete_rule",
        "set_enabled",
        "replace_draft",
        "save_draft",
        "restore",
        "validate_draft",
        "status",
        "draft",
        "history",
        "diff",
    }
    found = {
        node.func.attr
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in mutations
        and _reads_the_store(node.func.value)
    }
    assert found == set(), f"la vista llama directamente al almacén: {sorted(found)}"


def _reads_the_store(receiver: ast.expr) -> bool:
    """``cons.store.x``, ``self.store.x`` o ``store.x``: acceso directo al ``PolicyStore``."""
    if isinstance(receiver, ast.Name):
        return receiver.id == "store"
    return isinstance(receiver, ast.Attribute) and receiver.attr == "store"


def test_application_rule_service_loads_no_framework() -> None:
    code = (
        "import sys, aigate.application.services.rules; "
        "bad = [m for m in ('streamlit', 'fastapi', 'starlette', 'aigate.api', "
        "'aigate.dashboard') if m in sys.modules]; "
        "print(','.join(bad))"
    )
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, encoding="utf-8", env=ENV
    )
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip() == ""

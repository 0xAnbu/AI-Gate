"""Paridad de los dos símbolos compartidos que ya viven en la capa de aplicación.

``now_iso`` (``dashboard/operations.py`` en el baseline) y ``ref_identity``
(``dashboard/services.py`` en el baseline) se movieron a :mod:`aigate.application.services`
para que los casos de uso puedan usarlos sin importar la interfaz. Estas pruebas fijan la
paridad con el original y que solo queda una implementación.
"""

from __future__ import annotations

import ast
from datetime import UTC, datetime
from pathlib import Path

import pytest

from aigate.application.services.operations import now_iso
from aigate.application.services.revisions import ref_identity
from aigate.policy.store import EMPTY, HEAD, PolicyStore, rules_digest

SRC = Path(__file__).resolve().parents[2] / "src" / "aigate"


def _definition_owners(name: str) -> list[str]:
    """Módulos de ``src/aigate`` que definen ``name`` en el nivel de módulo."""
    return [
        path.relative_to(SRC).as_posix()
        for path in sorted(SRC.rglob("*.py"))
        if any(
            isinstance(node, ast.FunctionDef) and node.name == name
            for node in ast.parse(path.read_text(encoding="utf-8")).body
        )
    ]


def _baseline_now_iso(clock: float) -> str:
    """Forma exacta del original (``dashboard/operations.py`` en 1f8e06b)."""
    return datetime.fromtimestamp(clock, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.mark.parametrize("instant", [0.0, 1.0, 1_234.5, 1_700_000_000.75, 1_711_111_111.0])
def test_now_iso_is_byte_identical_to_the_baseline_for_a_fixed_clock(instant: float) -> None:
    assert now_iso(lambda: instant) == _baseline_now_iso(instant)


def test_now_iso_is_iso_8601_utc_without_fraction_and_takes_the_injected_clock() -> None:
    assert now_iso(lambda: 0.0) == "1970-01-01T00:00:00Z"
    assert now_iso(lambda: 1_700_000_000.75) == "2023-11-14T22:13:20Z"
    # Los segundos fraccionarios se truncan: el registro de operaciones no gana precisión.
    assert now_iso(lambda: 1_700_000_000.999) == now_iso(lambda: 1_700_000_000.0)
    calls: list[int] = []

    def clock() -> float:
        calls.append(1)
        return 1_700_000_000.0

    now_iso(clock)
    assert calls == [1]


def test_only_one_now_iso_implementation_is_reachable() -> None:
    """El símbolo se define una sola vez en la capa de aplicación; ningún adaptador lo duplica."""
    owners = [name for name in _definition_owners("now_iso") if name.startswith("application/")]
    assert owners == ["application/services/operations.py"]


@pytest.fixture
def store(tmp_path) -> PolicyStore:
    from aigate.enforcement import demo

    store = PolicyStore(tmp_path / "policy")
    store.init()
    rules = demo.revision_rules(demo.LabConfig())["nominal"]
    store.save_rules(rules, "revisión de referencia", expected_head=None)
    return store


def test_ref_identity_resolves_every_reference_as_the_baseline_did(store: PolicyStore) -> None:
    draft = store.draft()
    assert ref_identity(store, "draft") == {
        "ref": "draft",
        "version": draft["version"],
        "digest": rules_digest(draft["rules"]),
    }
    assert ref_identity(store, EMPTY) == {"ref": EMPTY, "digest": None}
    head = store.head()
    assert head is not None
    assert ref_identity(store, HEAD) == {"ref": head, "digest": store.revision(head).digest}
    assert ref_identity(store, head) == {"ref": head, "digest": store.revision(head).digest}
    # Una referencia que no resuelve cae en el estado vacío, nunca en una excepción.
    assert ref_identity(store, None) == {"ref": EMPTY, "digest": None}


def test_ref_identity_changes_when_the_draft_changes(store: PolicyStore) -> None:
    """La identidad es la que detecta un resultado obsoleto: debe cambiar con el borrador."""
    before = ref_identity(store, "draft")
    rules = store.raw_rules_for("draft")
    store.set_enabled(rules[0]["id"], not rules[0].get("enabled", True))
    after = ref_identity(store, "draft")
    assert after["version"] == before["version"] + 1
    assert after["digest"] != before["digest"]


def test_only_one_ref_identity_implementation_is_reachable() -> None:
    owners = [
        name for name in _definition_owners("ref_identity") if name.startswith("application/")
    ]
    assert owners == ["application/services/revisions.py"]

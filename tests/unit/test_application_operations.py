"""Contrato del registro de operaciones (E8, C03/C04) ya en la capa de aplicación.

Las garantías que sostiene la consola no dependen de Streamlit: viven en
:mod:`aigate.application.services.operations`, que es ahora el único dueño del diario. Estas
pruebas las fijan ahí, sobre los dos modos de fallo que sí importan — una respuesta perdida no
puede duplicar la operación y un proceso que muere no puede dejar el diario mintiendo sobre lo
que se envió.
"""

from __future__ import annotations

import json
import stat
import sys
from pathlib import Path

import pytest

from aigate.application.services.operations import (
    ConfirmationError,
    Journal,
    describe_operation,
)
from aigate.enforcement.client import EnforcementUnavailable


def request_for(kind: str = "cleanup"):
    def build(request_id: str) -> dict:
        return {"op": kind, "agent": "lab-agent", "request_id": request_id, "token": {"g": 0}}

    return build


class FakeHelper:
    """Semántica mínima del helper: mismo ``request_id`` → respuesta registrada (``replayed``)."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.done: dict[str, dict] = {}

    def send(self, request: dict) -> dict:
        self.requests.append(request)
        rid = request["request_id"]
        if rid in self.done:
            return self.done[rid] | {"replayed": True, "historical": True}
        self.done[rid] = {"ok": True, "result": "cleaned", "op_id": f"h{len(self.done) + 1}"}
        return self.done[rid]


@pytest.fixture
def journal(tmp_path) -> Journal:
    return Journal(tmp_path / "console")


def _files(root: Path) -> set[Path]:
    return {p for p in root.rglob("*") if p.is_file()}


def test_journal_directories_are_private(journal: Journal) -> None:
    """El diario guarda la petición privilegiada exacta y el token efectivo: nadie más lo lee."""
    if sys.platform == "win32":  # pragma: no cover - en Windows manda la ACL del fichero
        pytest.skip("modo POSIX")
    for path in (
        journal.root,
        journal.root / "confirmations",
        journal.root / "operations",
        journal.root / "evidence",
    ):
        assert stat.S_IMODE(path.stat().st_mode) == 0o700, path


def test_dispatch_persists_sending_before_the_helper_is_called(journal: Journal) -> None:
    """Si el proceso muere durante el envío, el diario debe decir ``sending``, no ``persisted``."""
    confirmation = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    operation, _ = journal.consume(confirmation["id"])
    seen: list[dict] = []

    def inspect(request: dict) -> dict:
        seen.append(journal.operation(operation["id"]))
        return {"ok": True, "result": "cleaned"}

    assert journal.dispatch(operation["id"], inspect)["state"] == "success"
    assert seen[0]["state"] == "sending"
    assert len(seen[0]["attempts"]) == 1


def test_unknown_outcome_is_retried_only_with_the_same_request_id(journal: Journal) -> None:
    """Respuesta perdida ≠ operación nueva: nunca otra petición ni otro identificador."""
    helper = FakeHelper()

    def first(request: dict) -> dict:
        helper.send(request)  # el helper SÍ la ejecutó; la respuesta se pierde
        raise EnforcementUnavailable("transport_timeout", "sin respuesta")

    confirmation = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    operation, _ = journal.consume(confirmation["id"])
    assert journal.dispatch(operation["id"], first)["state"] == "unknown"
    assert describe_operation(journal.operation(operation["id"]))["resolved"] is False

    other = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    with pytest.raises(ConfirmationError) as blocked:  # ni una confirmación equivalente
        journal.consume(other["id"])
    assert blocked.value.code == "operation_pending"

    for _ in range(3):
        journal.dispatch(operation["id"], helper.send)
    assert {r["request_id"] for r in helper.requests} == {operation["request"]["request_id"]}
    assert all(r == operation["request"] for r in helper.requests)
    assert [o["id"] for o in journal.operations()] == [operation["id"]]
    assert describe_operation(journal.operation(operation["id"]))["historical"] is True


def test_consume_recovers_a_crash_between_the_two_writes(journal: Journal) -> None:
    """La operación escrita y la confirmación sin marcar: consume devuelve la misma, no otra."""
    confirmation = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    operation, created = journal.consume(confirmation["id"])
    assert created
    # Estado exacto de un proceso que murió entre ``operations/<id>.json`` y la confirmación.
    path = journal.root / "confirmations" / f"{confirmation['id']}.json"
    path.write_text(json.dumps(confirmation | {"state": "open"}), encoding="utf-8")

    recovered, created_again = Journal(journal.root).consume(confirmation["id"])
    assert not created_again and recovered["id"] == operation["id"]
    assert recovered["request"] == operation["request"]
    assert journal.confirmation(confirmation["id"])["state"] == "consumed"
    assert [o["id"] for o in journal.operations()] == [operation["id"]]


def test_reads_do_not_mutate_the_journal(journal: Journal) -> None:
    """Leer el historial no crea operaciones, no consume confirmaciones y no toca el disco."""
    confirmation = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    operation, _ = journal.consume(confirmation["id"])
    journal.dispatch(operation["id"], FakeHelper().send)
    before = _files(journal.root)

    assert journal.operations(limit=None)[0]["id"] == operation["id"]
    assert journal.unresolved("lab-agent") == []
    assert journal.last_status() is None
    assert journal.recoveries() == []
    assert journal.evidences(None) == []
    assert _files(journal.root) == before


def test_recoveries_are_bounded_and_newest_first(journal: Journal) -> None:
    """``recoveries.json`` no puede crecer sin límite en una consola con muchas reconciliaciones."""
    for index in range(205):
        journal.record_recovery("status", {"op_id": f"op-{index}", "reconciled": True})
    entries = journal.recoveries()
    assert len(entries) == 200
    assert entries[0]["op_id"] == "op-204" and entries[-1]["op_id"] == "op-5"


def test_adapter_reexports_the_application_module(monkeypatch) -> None:
    """``aigate.dashboard.operations`` no guarda una segunda implementación (se retira en #28)."""
    from aigate.application.services import operations as owner
    from aigate.dashboard import operations as adapter

    for name in adapter.__all__:
        assert getattr(adapter, name) is getattr(owner, name), name

    replacement = lambda: "2020-01-01T00:00:00Z"  # noqa: E731 - doble de prueba
    monkeypatch.setattr(adapter, "now_iso", replacement)
    assert owner.now_iso is replacement

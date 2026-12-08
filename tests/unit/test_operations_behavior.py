"""E8 (C03/C04): una confirmación = una petición persistida, enviada sin segunda transición."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from pathlib import Path

import pytest

from aigate import platform
from aigate.application.services.operations import (
    ConfirmationError,
    Journal,
    OperationInFlight,
    describe_operation,
)
from aigate.enforcement.client import EnforcementUnavailable


def request_for(kind: str = "cleanup"):
    def build(request_id: str) -> dict:
        return {"op": kind, "agent": "lab-agent", "request_id": request_id, "token": {"g": 0}}

    return build


class FakeHelper:
    """Minimal helper semantics: same request_id → recorded response (``replayed``)."""

    def __init__(self) -> None:
        self.executed: list[str] = []
        self.done: dict[str, dict] = {}

    def send(self, request: dict) -> dict:
        rid = request["request_id"]
        if rid in self.done:
            return self.done[rid] | {"replayed": True, "historical": True}
        self.executed.append(rid)
        self.done[rid] = {"ok": True, "result": "cleaned", "op_id": f"h{len(self.executed)}"}
        return self.done[rid]


@pytest.fixture
def journal(tmp_path) -> Journal:
    return Journal(tmp_path / "console")


def test_double_confirm_and_rerun_send_once(journal) -> None:
    helper = FakeHelper()
    conf = journal.prepare("cleanup", "lab-agent", request_for(), {"token": {"g": 0}})
    assert conf["request"]["request_id"] == f"e8-{conf['id']}"
    first, created = journal.consume(conf["id"])
    again, created_again = journal.consume(conf["id"])  # doble clic / rerun / otra pestaña
    assert created and not created_again and first["id"] == again["id"]
    assert journal.dispatch(first["id"], helper.send)["state"] == "success"
    assert journal.dispatch(first["id"], helper.send)["state"] == "success"  # ya resuelta
    assert helper.executed == [first["request"]["request_id"]]
    assert len(journal.operations()) == 1


#: Dos procesos **de sistema** compiten por consumir la misma confirmación. Se usa
#: ``subprocess`` y no ``multiprocessing`` para que la prueba no dependa de la maquinaria de
#: ``spawn`` (reimportación del módulo de test, hilo que vacía la cola al salir), que bajo carga
#: producía fallos intermitentes sin ninguna relación con el producto.
_CONSUME = (
    "import json, sys\n"
    "from aigate.application.services.operations import Journal\n"
    "print(json.dumps(Journal(sys.argv[1]).consume(sys.argv[2])[1]))\n"
)


def test_concurrent_processes_consume_a_confirmation_once(journal) -> None:
    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    procs = [
        subprocess.Popen(
            [sys.executable, "-c", _CONSUME, str(journal.root), conf["id"]],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        for _ in "ab"
    ]
    results = []
    for proc in procs:
        out, err = proc.communicate(timeout=60)
        assert proc.returncode == 0 and not err.strip(), err
        results.append(json.loads(out))
    assert sorted(results) == [False, True]  # exactamente una creación de la operación
    assert len(journal.operations()) == 1


def test_restart_after_persisting_recovers_the_same_request(journal) -> None:
    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    operation, _ = journal.consume(conf["id"])  # el proceso muere antes de enviar
    reopened = Journal(journal.root)
    pending = reopened.unresolved("lab-agent")
    assert [p["id"] for p in pending] == [operation["id"]]
    assert pending[0]["request"] == operation["request"]
    helper = FakeHelper()
    assert reopened.dispatch(operation["id"], helper.send)["state"] == "success"
    assert helper.executed == [operation["request"]["request_id"]]


def test_timeout_after_execution_is_unknown_then_historical_without_second_transition(
    journal,
) -> None:
    helper = FakeHelper()

    def lost_reply(request: dict) -> dict:
        helper.send(request)
        raise EnforcementUnavailable("transport_timeout", "sin respuesta")

    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    operation, _ = journal.consume(conf["id"])
    assert journal.dispatch(operation["id"], lost_reply)["state"] == "unknown"
    other = journal.prepare("cleanup", "lab-agent", request_for(), {})
    with pytest.raises(ConfirmationError) as blocked:  # nunca una petición nueva equivalente
        journal.consume(other["id"])
    assert blocked.value.code == "operation_pending"
    settled = journal.dispatch(operation["id"], helper.send)
    assert settled["state"] == "success" and settled["response"]["replayed"] is True
    assert describe_operation(settled)["historical"] is True
    assert len(helper.executed) == 1


def test_helper_not_reached_stays_unresolved_and_resends_the_same_id(journal) -> None:
    def missing(request: dict) -> dict:
        raise EnforcementUnavailable("helper_missing", "no instalado")

    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    operation, _ = journal.consume(conf["id"])
    state = journal.dispatch(operation["id"], missing)
    assert (
        state["state"] == "not_delivered" and state["transport_error"]["code"] == "helper_missing"
    )
    helper = FakeHelper()
    journal.dispatch(operation["id"], helper.send)
    assert helper.executed == [operation["request"]["request_id"]]


def test_send_in_progress_is_not_duplicated(journal) -> None:
    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    operation, _ = journal.consume(conf["id"])
    entered, release = threading.Event(), threading.Event()

    def slow(request: dict) -> dict:
        entered.set()
        release.wait(10)
        return {"ok": True, "result": "cleaned"}

    worker = threading.Thread(target=journal.dispatch, args=(operation["id"], slow))
    worker.start()
    assert entered.wait(10)
    assert journal.in_flight(operation["id"])
    with pytest.raises(OperationInFlight):
        journal.dispatch(operation["id"], slow)
    release.set()
    worker.join(10)
    assert journal.operation(operation["id"])["state"] == "success"


def test_invalidated_expired_and_forged_confirmations_are_refused(tmp_path) -> None:
    now = [1000.0]
    journal = Journal(tmp_path / "c", clock=lambda: now[0])
    stale = journal.prepare("cleanup", "lab-agent", request_for(), {})
    journal.invalidate(stale["id"], ["el estado efectivo cambió"])
    with pytest.raises(ConfirmationError, match="estado efectivo"):
        journal.consume(stale["id"])
    late = journal.prepare("cleanup", "lab-agent", request_for(), {})
    now[0] += 3600
    with pytest.raises(ConfirmationError) as expired:
        journal.consume(late["id"])
    assert expired.value.code == "expired"
    with pytest.raises(ConfirmationError):
        journal.consume("../../etc/passwd")
    with pytest.raises(ConfirmationError):  # la petición debe corresponder a la acción
        journal.prepare("apply", "lab-agent", request_for("cleanup"), {})


def test_journal_files_are_private(journal) -> None:
    conf = journal.prepare("cleanup", "lab-agent", request_for(), {})
    for path in (journal.root, journal.root / "confirmations" / f"{conf['id']}.json"):
        # Propietario el usuario actual y nadie más puede escribir: en Linux son los bits
        # del modo; en Windows, la ACL del fichero.
        assert platform.trust_problem(Path(path), privileged=False) is None

"""Fachada de aplicación (consola web): confirmación ligada al contexto y envío idempotente.

Se ejerce con un transporte doble —nunca el helper real ni privilegios— sobre los dos puntos
donde una consola se equivoca de verdad: confirmar algo que cambió desde que se preparó, y
reenviar tras una respuesta perdida sin abrir una segunda operación. También fija que leer y
montar la confirmación no envían nada: las mutaciones solo ocurren al confirmar.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from aigate.application.config import ConsoleConfig, ConsoleError
from aigate.application.facade import Console
from aigate.enforcement.client import EnforcementUnavailable, agent_process
from aigate.enforcement.helper import HELPER_VERSION

ROOT = Path(__file__).resolve().parents[2]


def _status(generation: int) -> dict:
    return {
        "ok": True,
        "helper_version": HELPER_VERSION,
        "scope_verified": True,
        "namespace": {"not_host": True, "scope_id": "net:[1]"},
        "kernel_consistent": True,
        "current": {
            "token": {"epoch": "e", "generation": generation},
            "generation": generation,
            "recovery": None,
            "pending": None,
            "effective": None,
            "history": [],
        },
    }


class FakeTransport:
    """Helper doble: responde ``status``/``cleanup`` y guarda la petición exacta recibida."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.generation = 3
        self.looked = 0
        self.lost = False  # la limpieza se ejecuta pero la respuesta se pierde
        self.executed: list[str] = []

    def call(self, request: dict) -> dict:
        self.requests.append(request)
        if request["op"] == "status":
            self.looked += 1
            return _status(self.generation)
        assert request["op"] == "cleanup", request["op"]
        self.executed.append(request["request_id"])
        if self.lost:
            self.lost = False
            raise EnforcementUnavailable("transport_timeout", "sin respuesta")
        return {"ok": True, "result": "cleaned", "op_id": "h1"}


@pytest.fixture
def cfg(tmp_path) -> ConsoleConfig:
    run_dir = tmp_path / "run"
    run_dir.mkdir()
    process = agent_process(os.getpid())
    (run_dir / "agent.json").write_text(
        json.dumps({"pid": process["pid"], "starttime": process["starttime"]}), encoding="utf-8"
    )
    return ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=run_dir,
    )


@pytest.fixture
def transport() -> FakeTransport:
    return FakeTransport()


@pytest.fixture
def console(cfg, transport) -> Console:
    return Console(cfg, transport)


def operations(transport: FakeTransport, op: str) -> list[dict]:
    return [request for request in transport.requests if request["op"] == op]


def test_confirm_invalidates_when_the_context_changed(console, transport) -> None:
    """Una confirmación vale para el contexto que se mostró: si cambió, no se envía."""
    console.refresh_status()
    confirmation = console.prepare("cleanup")
    transport.generation = 4  # otro escritor cambió el estado efectivo
    console.refresh_status()
    with pytest.raises(ConsoleError, match="invalidada"):
        console.confirm(confirmation["id"])
    assert console.journal.confirmation(confirmation["id"])["state"] == "invalidated"
    assert operations(transport, "cleanup") == []
    assert console.journal.operations() == []


def test_lost_reply_resends_the_persisted_request_unchanged(console, transport) -> None:
    """Respuesta perdida: se reenvía la MISMA petición, con el mismo ``request_id``."""
    transport.lost = True
    console.refresh_status()
    confirmation = console.prepare("cleanup")
    first = console.confirm(confirmation["id"])
    assert first["state"] == "unknown"
    assert len(operations(transport, "cleanup")) == 1

    settled = console.dispatch(first["id"])
    assert settled["state"] == "success"
    sent = operations(transport, "cleanup")
    assert len(sent) == 2
    assert sent[0] == sent[1] == first["request"]
    assert len(set(transport.executed)) == 1
    assert [op["id"] for op in console.journal.operations()] == [first["id"]]


def test_a_second_confirm_does_not_duplicate_the_operation(console, transport) -> None:
    """Doble clic o rerun: la operación ya resuelta se devuelve, no se vuelve a ejecutar."""
    console.refresh_status()
    confirmation = console.prepare("cleanup")
    first = console.confirm(confirmation["id"])
    again = console.confirm(confirmation["id"])
    assert first["id"] == again["id"] and again["state"] == "success"
    assert len(transport.executed) == 1
    assert len(console.journal.operations()) == 1


def test_reading_and_mounting_send_no_privileged_operation(console, transport) -> None:
    """Consultar estado, montar la vista y preparar la confirmación no tocan el helper."""
    console.refresh_status()
    console.status_view()
    console.execution_view()
    assert {request["op"] for request in transport.requests} == {"status"}

    looked = transport.looked
    console.prepare("cleanup")
    assert transport.looked == looked  # preparar no consulta ni envía nada al helper
    assert console.journal.operations() == []


def test_prepare_is_refused_while_an_operation_is_unresolved(console, transport) -> None:
    """Con una operación de resultado desconocido no se abre otra: primero se resuelve."""
    transport.lost = True
    console.refresh_status()
    confirmation = console.prepare("cleanup")
    assert console.confirm(confirmation["id"])["state"] == "unknown"
    with pytest.raises(ConsoleError, match="sin resolver"):
        console.prepare("cleanup")
    assert len(operations(transport, "cleanup")) == 1

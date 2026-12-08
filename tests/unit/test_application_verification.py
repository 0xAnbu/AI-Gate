"""Cuota y vida de los FIXTURE de verificación, y lectura sin mutación (E8 C06 / E9 G.1).

La verificación arranca procesos fixture sin privilegios cuando el destino de laboratorio no
responde. El candidato lo hacía desde una lista global que solo crecía: cada intento sin
respuesta sumaba dos hijos y nadie los reclamaba hasta salir del proceso. Estas pruebas fijan
la corrección —cuota dura, vida acotada, estado de instancia e inyectable— y que la sonda solo
lee ``status``: una verificación no puede mutar el filtro.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest

from aigate.application.config import ConsoleConfig
from aigate.application.services import execution, verification
from aigate.enforcement import demo
from aigate.enforcement.client import agent_process
from aigate.execution import identity
from aigate.execution.cgroup import Support

ROOT = Path(__file__).resolve().parents[2]
NO_SUPPORT = Support(
    version=0, unified=False, user_manager=False, systemd_run=False, reason="sin cgroup v2"
)


class FakeProcess:
    """Doble de ``subprocess.Popen``: registra si lo terminaron."""

    def __init__(self) -> None:
        self.terminated = False
        self.killed = False
        self.returncode: int | None = None

    def poll(self) -> int | None:
        return self.returncode

    def terminate(self) -> None:
        self.terminated = True
        self.returncode = 0

    def wait(self, timeout: float | None = None) -> int:
        return 0

    def kill(self) -> None:  # pragma: no cover - solo si se ignora SIGTERM
        self.killed = True
        self.returncode = -9


def fake_starter(started: list[FakeProcess], count: int = 2):
    """``demo.start_servers`` que no arranca nada: apunta los procesos que devuelve."""

    def start(lab: demo.LabConfig) -> list[FakeProcess]:
        group = [FakeProcess() for _ in range(count)]
        started.extend(group)
        return group

    return start


@pytest.fixture
def not_ready(monkeypatch):
    """El destino de laboratorio nunca responde: el camino que arranca fixtures."""

    monkeypatch.setattr(
        verification, "servers_ready", lambda lab: {"allowed": False, "blocked": False}
    )


def test_fixture_quota_is_never_exceeded(not_ready, monkeypatch) -> None:
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started))
    fixtures = verification.Fixtures()
    for _ in range(25):
        assert fixtures.ensure(demo.LabConfig())["started"] is True
        assert fixtures.live() <= verification.Fixtures.limit
    assert len(started) == 50  # se pidieron de más, pero nunca hubo más de dos vivos
    assert sum(process.terminated for process in started) == 48


def test_processes_beyond_the_quota_are_terminated_immediately(not_ready, monkeypatch) -> None:
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started, count=4))
    fixtures = verification.Fixtures()
    fixtures.ensure(demo.LabConfig())
    assert fixtures.live() == verification.Fixtures.limit
    assert started[2].terminated and started[3].terminated


def test_expired_fixtures_are_recycled(not_ready, monkeypatch) -> None:
    now = [0.0]
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started))
    fixtures = verification.Fixtures(clock=lambda: now[0])
    fixtures.ensure(demo.LabConfig())
    first = list(started)
    now[0] += verification.Fixtures.max_age + 1.0
    fixtures.ensure(demo.LabConfig())
    assert all(process.terminated for process in first)
    assert fixtures.live() == verification.Fixtures.limit


def test_instances_do_not_share_state(not_ready, monkeypatch) -> None:
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started))
    one, other = verification.Fixtures(), verification.Fixtures()
    one.ensure(demo.LabConfig())
    assert one.live() == verification.Fixtures.limit and other.live() == 0
    other.stop()  # parar una instancia no toca los procesos de la otra
    assert one.live() == verification.Fixtures.limit
    one.stop()
    assert one.live() == 0


def test_module_entry_point_is_injectable(not_ready, monkeypatch) -> None:
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started))
    injected = verification.Fixtures()
    assert verification.ensure_servers(demo.LabConfig(), injected)["started"] is True
    assert injected.live() == verification.Fixtures.limit
    assert verification.FIXTURES.live() == 0  # la instancia del proceso no se usó
    verification.stop_servers(injected)
    assert injected.live() == 0


def test_repeated_requests_cannot_accumulate_processes(not_ready, monkeypatch) -> None:
    """El camino que dispara la interfaz: insistir no deja procesos vivos de más."""
    started: list[FakeProcess] = []
    monkeypatch.setattr(verification.demo, "start_servers", fake_starter(started))
    try:
        for _ in range(30):
            verification.ensure_servers(demo.LabConfig())
            assert verification.FIXTURES.live() <= verification.Fixtures.limit
    finally:
        verification.stop_servers()
    assert verification.FIXTURES.live() == 0
    assert len(started) == 60


def _status(token: dict) -> dict:
    return {
        "current": {
            "token": token,
            "generation": token.get("generation", 0),
            "effective": None,
        }
    }


def test_evidence_is_only_current_with_the_same_effective_token() -> None:
    """Evidencia de otro token es histórica: presentarla como vigente sería mentir."""
    evidence = {"token_after": {"epoch": "e", "generation": 3}}
    assert verification.is_current(evidence, _status({"epoch": "e", "generation": 3}))
    assert not verification.is_current(evidence, _status({"epoch": "e", "generation": 4}))
    assert not verification.is_current(evidence, _status({"epoch": "f", "generation": 3}))
    assert not verification.is_current(evidence, None)
    assert not verification.is_current(evidence, {"current": None})
    assert not verification.is_current({"token_after": None}, _status({"generation": 3}))


def _cfg(tmp_path: Path) -> ConsoleConfig:
    return ConsoleConfig(
        root=ROOT,
        store_dir=None,
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )


def test_execution_view_without_backend_is_unsupported_and_does_not_write(
    tmp_path, monkeypatch
) -> None:
    """Sin backend de ejecución la vista degrada y no crea diario, registro ni nada."""
    cfg = _cfg(tmp_path)
    monkeypatch.setattr(execution, "execution_support", lambda: NO_SUPPORT)
    view = execution.execution_view(cfg)
    assert view["status"] == "UNSUPPORTED" and view["supported"] is False
    assert "cgroup v2" in view["reason"]
    assert view["record"] is None and view["observation"] is None
    assert not cfg.console_dir.exists()


def test_record_without_backend_is_stale_and_not_verified(tmp_path, monkeypatch) -> None:
    if sys.platform == "win32":  # pragma: no cover - registro con cgroup/namespace
        pytest.skip("registro de Linux")
    cfg = _cfg(tmp_path)
    cfg.execution.parent.mkdir(parents=True, exist_ok=True)
    record = {
        "schema_version": 1,
        "execution_id": "0123456789abcdef",
        "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
        "process": {"pid": 1, "start_time_ticks": 1},
        "cgroup": {"version": 2, "path": "/x", "identity": "unit:aigate-0123456789abcdef.scope"},
        "network_namespace": {"name": "n", "identity": "net:[1]"},
        "verification": {
            "status": "VERIFIED",
            "observed_at": "2026-12-01T00:00:00Z",
            "reason": "t",
        },
    }
    identity.save_record(cfg.execution, record)
    monkeypatch.setattr(execution, "execution_support", lambda: NO_SUPPORT)
    view = execution.execution_view(cfg)
    assert view["status"] == "STALE" and "vigencia no garantizable" in view["reason"]
    assert view["record"] == record


class RecordingClient:
    """Helper doble: apunta cada operación que la sonda le pide."""

    def __init__(self, responses: list[dict]) -> None:
        self.ops: list[str] = []
        self.responses = list(responses)

    def status(self, process: dict | None = None) -> dict:
        self.ops.append("status")
        return self.responses.pop(0)


class RecordingJournal:
    def __init__(self) -> None:
        self.evidence: dict | None = None
        self.recoveries: list[str] = []

    def record_recovery(self, source: str, response: dict) -> None:
        self.recoveries.append(source)

    def save_evidence(self, evidence: dict) -> dict:
        self.evidence = {"id": "0" * 20, "created_at": "2026-12-01T00:00:00Z"} | evidence
        return self.evidence

    def evidences(self, limit: int | None = None) -> list[dict]:
        return []


class NoServers:
    def ensure(self, lab: demo.LabConfig) -> dict:
        return {"started": False, "ready": {"allowed": True, "blocked": True}}


def test_the_probe_only_asks_the_helper_for_status(tmp_path, monkeypatch) -> None:
    """Verificar es leer: ni ``apply``, ni ``cleanup``, ni ``preview`` desde la sonda."""
    cfg = _cfg(tmp_path)
    cfg.run_dir.mkdir(parents=True)
    process = agent_process(os.getpid())
    (cfg.run_dir / "agent.json").write_text(
        json.dumps({"pid": process["pid"], "starttime": process["starttime"]}), encoding="utf-8"
    )
    client = RecordingClient([_status({"epoch": "e", "generation": 1})] * 2)
    journal = RecordingJournal()
    console = type("Console", (), {})()
    console.cfg = cfg
    console.store = None  # sin revisión efectiva, la correlación no consulta el almacén
    console.journal = journal
    console.client = lambda: client
    monkeypatch.setattr(
        verification,
        "probe_round",
        lambda lab: {
            key: {"ok": True, "http_status": 200}
            for key in (
                "agent_allowed",
                "child_allowed",
                "external_allowed",
                "agent_blocked",
                "child_blocked",
                "external_blocked",
            )
        },
    )
    evidence = verification.run(console, NoServers())
    assert client.ops == ["status", "status"]
    assert evidence["stable"] is True and evidence["correlation"]["state"] == "none"
    assert journal.evidence is evidence  # se guardó como evidencia, sin tocar el diario
    assert {v["kind"] for v in evidence["verdicts"]} >= {"reachable", "external_control"}


def test_adapter_reexports_the_application_objects(monkeypatch) -> None:
    """``aigate.dashboard.verification`` no guarda una segunda implementación (se retira en #28)."""
    from aigate.application.services import verification as owner
    from aigate.dashboard import verification as adapter

    for name in adapter.__all__:
        assert getattr(adapter, name) is getattr(owner, name), name

    replacement = lambda lab: {}  # noqa: E731 - doble de prueba
    monkeypatch.setattr(adapter, "probe_round", replacement)
    assert owner.probe_round is replacement

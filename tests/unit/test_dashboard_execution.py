"""Contexto de ejecución en la consola (E9, B.7): degradación explícita y observación real.

La consola nunca presenta como vigente lo que no puede observar: sin registro se muestra el
estado del entorno, con el registro pero sin soporte se marca ``STALE``, y solo una
observación actual del kernel produce ``VERIFIED``.
"""

from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import pytest

from aigate.dashboard import services
from aigate.execution import cgroup, identity
from aigate.execution.cgroup import Support

ROOT = Path(__file__).resolve().parents[2]
NO_SUPPORT = Support(
    version=0, unified=False, user_manager=False, systemd_run=False, reason="sin cgroup v2"
)


@pytest.fixture
def console(tmp_path, monkeypatch):
    cfg = services.ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
        transport="userns-lab",
        lab_config=tmp_path / "enforcer.json",
    )
    return services.Console(cfg)


def test_without_record_or_support_the_console_says_unsupported(console, monkeypatch):
    monkeypatch.setattr(services, "execution_support", lambda: NO_SUPPORT)
    view = console.execution_view()
    assert view["status"] == "UNSUPPORTED"
    assert view["supported"] is False and "cgroup v2" in view["reason"]
    assert view["record"] is None and view["observation"] is None


def test_without_record_the_status_is_not_running(console, monkeypatch):
    ok = Support(version=2, unified=True, user_manager=True, systemd_run=True, reason="ok")
    monkeypatch.setattr(services, "execution_support", lambda: ok)
    view = console.execution_view()
    assert view["status"] == "NOT_RUNNING" and view["reason"] == "sin ejecución registrada"


def test_record_without_support_is_stale_not_verified(console, monkeypatch, tmp_path):
    if sys.platform == "win32":  # pragma: no cover - registro de Linux
        pytest.skip("registro con cgroup/namespace: en Windows el backend es winidentity")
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
    identity.save_record(console.cfg.execution, record)
    monkeypatch.setattr(services, "execution_support", lambda: NO_SUPPORT)
    view = console.execution_view()
    assert view["status"] == "STALE" and "vigencia no garantizable" in view["reason"]
    assert view["record"] == record


def test_invalid_record_is_reported_as_unavailable(console, monkeypatch):
    console.cfg.execution.parent.mkdir(parents=True, exist_ok=True)
    console.cfg.execution.write_text('{"schema_version": 99}')
    monkeypatch.setattr(
        services,
        "execution_support",
        lambda: Support(2, True, True, True, "ok"),
    )
    view = console.execution_view()
    assert view["status"] == "UNAVAILABLE" and "registro no válido" in view["reason"]


def test_dead_execution_after_a_verified_launch(console, tmp_path):
    """Sin soporte real no hay `VERIFIED`: la consola degrada en vez de suponer."""
    if not cgroup.detect().ok:
        pytest.skip("entorno sin cgroup v2 con gestor de usuario")
    launcher = subprocess.run(
        [
            sys.executable,
            "-m",
            "aigate.execution",
            "launch",
            "--record",
            str(console.cfg.execution),
            "--agent",
            "lab-agent",
            "--provider",
            "lab",
            "--route",
            "local",
            "--",
            "/bin/sh",
            "-c",
            "sleep 0.2",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert launcher.returncode == 0, launcher.stderr
    assert identity.load_record(console.cfg.execution)["verification"]["status"] == "VERIFIED"
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        view = console.execution_view()
        if view["status"] == "NOT_RUNNING":
            break
        time.sleep(0.1)
    assert view["status"] == "NOT_RUNNING"
    # el registro conserva lo observado en el lanzamiento; la consola muestra la observación actual
    assert view["record"]["verification"]["status"] == "VERIFIED"
    assert view["observation"]["status"] == "NOT_RUNNING"
    assert view["limitations"], "la consola debe declarar las limitaciones de atribución"


def test_live_execution_is_verified_from_the_console(console):
    if not cgroup.detect().ok:
        pytest.skip("entorno sin cgroup v2 con gestor de usuario")
    launcher = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "aigate.execution",
            "launch",
            "--record",
            str(console.cfg.execution),
            "--agent",
            "lab-agent",
            "--",
            "/bin/sh",
            "-c",
            'sh -c "sleep 2" & sleep 2.5',
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    try:
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline and not console.cfg.execution.exists():
            time.sleep(0.05)
        view = console.execution_view()
        assert view["status"] == "VERIFIED", view["reason"]
        assert view["observation"]["processes"] >= 2
        assert view["agent"]["name"] == "lab-agent"
        assert view["execution_id"] in view["record"]["cgroup"]["path"]
    finally:
        launcher.kill()
        launcher.communicate(timeout=10)


def _app_html(tmp_path, monkeypatch, record: dict | None) -> str:
    import streamlit as st
    from streamlit.testing.v1 import AppTest

    console = tmp_path / "console"
    monkeypatch.setenv("AIGATE_POLICY_STORE", str(tmp_path / "policy"))
    monkeypatch.setenv("AIGATE_CONSOLE_DIR", str(console))
    monkeypatch.setenv("AIGATE_LAB_RUN_DIR", str(tmp_path / "run"))
    st.cache_resource.clear()
    if record is not None:
        identity.save_record(console / "execution.json", record)
    app = ROOT / "src" / "aigate" / "dashboard" / "app.py"
    at = AppTest.from_file(str(app), default_timeout=60).run()
    assert not at.exception
    return " ".join(h.proto.body for h in at.html)


def test_traffic_view_shows_the_execution_status_chip(tmp_path, monkeypatch):
    """CG12: la vista Tráfico muestra el estado del contexto sin bloquear el resto."""
    body = _app_html(tmp_path, monkeypatch, None)
    assert "CONTEXTO" in body
    assert "FLUJOS OBSERVADOS" in body  # la vista sigue operativa sin registro


def test_demo_provenance_is_carried_to_the_console(tmp_path):
    """La consola conserva la procedencia LAB_DEMO del documento de eventos (D-064)."""
    import json

    from aigate.dashboard import services

    cfg = services.ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
        transport="userns-lab",
        lab_config=tmp_path / "enforcer.json",
    )
    uploads = cfg.uploads_dir
    uploads.mkdir(parents=True)
    document = json.loads((ROOT / "fixtures" / "policy" / "events-lab-e7.json").read_text())
    events = document["events"] if isinstance(document, dict) else document
    payload = {
        "provenance": {"kind": "LAB_DEMO", "session_id": "lab-demo", "note": "captura real"},
        "events": events,
    }
    (uploads / f"{'a' * 16}.json").write_text(json.dumps(payload))
    source = next(s for s in services.available_sources(cfg) if s.kind == "upload")
    loaded = services.load_traffic(cfg, source)
    assert loaded.provenance["kind"] == "LAB_DEMO"
    assert any("LAB_DEMO" in note for note in loaded.notes)


def test_demo_source_renders_with_lab_chip(tmp_path, monkeypatch):
    """La demo pública se ve en la vista Tráfico y se identifica como laboratorio (D-064)."""
    import streamlit as st
    from streamlit.testing.v1 import AppTest

    demo = ROOT / "var" / "demo" / "events" / "events-demo-lab.json"
    if not demo.is_file():
        pytest.skip("demo pública no generada: python scripts/e9_demo.py prepare")
    console = tmp_path / "console"
    uploads = console / "uploads"
    uploads.mkdir(parents=True)
    name = f"{'b' * 16}.json"
    uploads.joinpath(name).write_text(demo.read_text())
    monkeypatch.setenv("AIGATE_POLICY_STORE", str(tmp_path / "policy"))
    monkeypatch.setenv("AIGATE_CONSOLE_DIR", str(console))
    monkeypatch.setenv("AIGATE_LAB_RUN_DIR", str(tmp_path / "run"))
    st.cache_resource.clear()
    app = ROOT / "src" / "aigate" / "dashboard" / "app.py"
    at = AppTest.from_file(str(app), default_timeout=60)
    at.session_state["src_id"] = f"upload:{name}"
    at.run()
    assert not at.exception
    body = " ".join(h.proto.body for h in at.html)
    assert "LAB_DEMO · LABORATORIO" in body
    assert "lab-demo-http-tls" in body

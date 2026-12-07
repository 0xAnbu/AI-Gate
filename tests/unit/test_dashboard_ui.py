"""E8: la consola Streamlit arranca sin helper ni modelo y no ofrece APPLY sin acreditar.

``AppTest`` ejecuta el script real sin navegador; no sustituye a la prueba en navegador
(docs/DASHBOARD.md §7), que valida estilos, diálogos y el recorrido con kernel.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

from aigate.dashboard import theme

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "src" / "aigate" / "dashboard" / "app.py"


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("AIGATE_POLICY_STORE", str(tmp_path / "policy"))
    monkeypatch.setenv("AIGATE_CONSOLE_DIR", str(tmp_path / "console"))
    monkeypatch.setenv("AIGATE_LAB_RUN_DIR", str(tmp_path / "run"))  # sin agente de laboratorio
    st.cache_resource.clear()
    st.cache_data.clear()
    yield
    st.cache_resource.clear()


def html_text(at: AppTest) -> str:
    return " ".join(h.proto.body for h in at.html)


def test_traffic_view_runs_without_helper_or_model() -> None:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    assert not at.exception
    body = html_text(at)
    assert "FLUJOS OBSERVADOS" in body and "DECISIONES BLOCK" in body
    assert "no bloqueo efectivo" in body  # BLOCK es decisión, no bloqueo efectivo
    assert {"Iniciar", "Pausar", "Reiniciar"} <= {b.label for b in at.button}


def rules_app() -> None:
    from aigate.dashboard import rules, theme

    theme.inject()
    rules.render()


def test_rules_view_offers_no_network_action_without_accredited_helper(
    tmp_path, monkeypatch
) -> None:
    from aigate.dashboard import services
    from aigate.enforcement.client import SudoTransport

    # A C01 run can leave a real helper installed. Exercise the missing-executable path
    # through the real transport without touching that installation. El transporte se fija
    # por entorno: en Windows el de por defecto es el Named Pipe, no ``sudo``.
    monkeypatch.setenv(services.TRANSPORT_ENV, "sudo")
    monkeypatch.setattr(
        services, "SudoTransport", lambda: SudoTransport(helper_path=str(tmp_path / "no-helper"))
    )
    at = AppTest.from_function(rules_app, default_timeout=60)
    at.session_state["tab"] = "Aplicación"
    at.run()
    assert not at.exception
    labels = {b.label: b for b in at.button}
    assert labels["Retirar filtro AIGate"].disabled and labels["Revertir aplicación"].disabled
    labels["Consultar estado del helper"].click().run()  # helper ausente → error visible
    assert not at.exception
    body = html_text(at)
    assert "helper_missing" in body
    assert all(b.disabled for b in at.button if b.label in ("Retirar filtro AIGate",))


def test_original_textures_are_served_locally_with_recorded_hashes() -> None:
    manifest = json.loads((theme.HERE / "assets.json").read_text(encoding="utf-8"))
    for asset in manifest["assets"]:
        data = (theme.STATIC / asset["file"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == asset["distributed"]["sha256"]
    css = theme._css()
    urls = set(re.findall(r"url\(['\"]?([^'\")]+)", css))
    assert {u for u in urls if not u.startswith("data:image/svg+xml")} == {
        "/app/static/cloth.webp",
        "/app/static/rose.webp",
        "/app/static/metric-cloth.webp",
    }
    assert "@import" not in css and "http" not in css.replace("http://www.w3.org", "")

"""Fixtures de las pruebas de la API HTTP.

La API se ejercita contra la fachada de aplicación real, con almacén de políticas y
directorio de consola en ``tmp_path``: ni toca el checkout, ni usa red, ni necesita
privilegios. Cualquier prueba de API de este directorio puede reutilizarlas.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.security import ApiSettings
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from aigate.enforcement import demo

ROOT = Path(__file__).resolve().parents[2]
LOCAL = "http://127.0.0.1:8501"
#: Fuente sintética que el servidor publica en `GET /sources`.
FIXTURE_SOURCE = "fixture:events-lab-e7.json"


@pytest.fixture()
def api_settings() -> ApiSettings:
    return ApiSettings.local(port=8501, version="9.9.9")


@pytest.fixture()
def api_config(tmp_path: Path) -> ConsoleConfig:
    return ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )


@pytest.fixture()
def api_console(api_config: ConsoleConfig) -> Console:
    """Fachada con un almacén inicializado y una revisión guardada (``head``)."""
    console = Console(api_config)
    console.store.save_rules(
        demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None
    )
    return console


@pytest.fixture()
def api_client(api_settings: ApiSettings, api_console: Console) -> TestClient:
    return TestClient(create_app(api_settings, console=api_console), base_url=LOCAL)


@pytest.fixture()
def api_headers(api_client: TestClient) -> dict[str, str]:
    """Cabeceras de mutación válidas: sesión local emitida por la API y su token CSRF."""
    body = api_client.get("/api/v1/session").json()
    return {
        "origin": LOCAL,
        "x-aigate-csrf": body["csrf_token"],
        "cookie": f"{body['session_cookie']}={api_client.cookies.get(body['session_cookie'])}",
    }

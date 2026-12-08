"""Servido del artefacto compilado: coherencia, navegación de cliente y no interferencia.

El artefacto ausente no rompe la aplicación: la API sigue respondiendo y la ruta de
la interfaz publica un motivo accionable para quien administra el despliegue —nunca
una instrucción de compilación para quien solo usa la consola—. Y el fallback del SPA
no puede contestar 200 con ``index.html`` a una ruta de API desconocida.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.frontend import load_bundle, resolve_asset, verify_bundle
from aigate.api.security import ApiSettings
from aigate.application.facade import Console

LOCAL = "http://127.0.0.1:8501"


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_dist(root: Path, *, api_version: str = "v1") -> Path:
    """Artefacto mínimo con manifiesto coherente, como el que produce el build real."""
    root.mkdir(parents=True, exist_ok=True)
    (root / "assets").mkdir(exist_ok=True)
    (root / "index.html").write_text("<!doctype html><title>AIGate</title>", encoding="utf-8")
    (root / "assets" / "app-abc123.js").write_text("console.log('aigate')", encoding="utf-8")
    files = {
        "index.html": _sha(root / "index.html"),
        "assets/app-abc123.js": _sha(root / "assets" / "app-abc123.js"),
    }
    (root / "aigate-build.json").write_text(
        json.dumps(
            {
                "bundle_format": 1,
                "api_version": api_version,
                "name": "aigate-console",
                "built_at": "2026-12-08T15:30:00Z",
                "files": files,
            }
        ),
        encoding="utf-8",
    )
    return root


@pytest.fixture()
def dist(tmp_path: Path) -> Path:
    return build_dist(tmp_path / "dist")


def _client(frontend_dist: Path | None, console: Console, **kwargs) -> TestClient:
    app = create_app(ApiSettings.local(), console=console, frontend_dist=frontend_dist, **kwargs)
    return TestClient(app, base_url=LOCAL)


@pytest.fixture()
def client(dist: Path, api_console: Console) -> TestClient:
    return _client(dist, api_console)


def test_root_serves_the_compiled_index(client: TestClient) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert "AIGate" in response.text


def test_client_side_route_serves_the_same_index(client: TestClient) -> None:
    """Recargar en /reglas no puede dar 404: la navegación la resuelve el cliente."""
    response = client.get("/reglas")

    assert response.status_code == 200
    assert "AIGate" in response.text


def test_hashed_asset_is_served(client: TestClient) -> None:
    response = client.get("/assets/app-abc123.js")

    assert response.status_code == 200
    assert "aigate" in response.text


def test_unknown_file_is_not_swallowed_by_the_spa(client: TestClient) -> None:
    response = client.get("/assets/missing.js")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "frontend_incompatible"


def test_api_routes_are_never_intercepted(client: TestClient) -> None:
    response = client.get("/api/v1/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/simulation",
        "/api/v1/enforcement/prepare",
        "/api/v1/enforcement/confirm",
        "/api/v1/rules",
        "/api/v1/verification",
    ],
)
def test_a_wrong_method_on_a_known_api_path_is_a_contract_405(
    client: TestClient, path: str
) -> None:
    """El comodín del SPA no puede tapar el ``405`` de una ruta real de la API.

    Regresión: el comodín casaba (solo ``GET``) en lugar de dejar que Starlette
    resolviese el método no admitido, y la respuesta era la página —o un 404— cuando
    el contrato exige ``method_not_allowed`` con su ``Allow``.
    """
    response = client.get(path)

    assert response.status_code == 405, response.text
    assert response.json()["error"]["code"] == "method_not_allowed"
    assert response.headers["allow"]
    assert "<title>AIGate</title>" not in response.text


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/nope",
        "/api/v2/sources",
        "/api",
        "/api/",
        "/api/v1/traffic/inexistente",
        "/docs",
        "/redoc",
        "/openapi.json",
    ],
)
def test_spa_never_answers_index_html_to_reserved_paths(client: TestClient, path: str) -> None:
    """Un camino de API desconocido es un 404 del contrato, no una página con estado 200."""
    response = client.get(path)

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
    assert "<title>AIGate</title>" not in response.text


def test_tampered_artifact_is_refused(tmp_path: Path, api_console: Console) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "index.html").write_text("<!doctype html>editado a mano", encoding="utf-8")
    client = _client(root, api_console)

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_incompatible"
    assert "index.html" in response.json()["error"]["details"]["problems"]


def test_tampered_artifact_does_not_disable_the_api(tmp_path: Path, api_console: Console) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "index.html").write_text("editado a mano", encoding="utf-8")
    client = _client(root, api_console)

    assert client.get("/api/v1/system/health").status_code == 200


def test_unexpected_extra_file_is_refused(tmp_path: Path) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "assets" / "injected.js").write_text("alert(1)", encoding="utf-8")
    problems = verify_bundle(load_bundle(root))

    assert any("injected.js" in problem for problem in problems)


def test_bundle_from_another_contract_version_is_refused(
    tmp_path: Path, api_console: Console
) -> None:
    root = build_dist(tmp_path / "dist", api_version="v0")
    client = _client(root, api_console)

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_incompatible"


def test_missing_frontend_is_reported_not_served(tmp_path: Path, api_console: Console) -> None:
    client = _client(tmp_path / "nada", api_console)

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_missing"


def test_app_is_usable_when_no_artifact_is_configured(api_console: Console) -> None:
    """Sin ``frontend/dist`` la aplicación se construye y la API responde igual."""
    client = _client(None, api_console)

    assert client.get("/api/v1/system/health").status_code == 200
    assert client.get("/api/v1/session").status_code == 200
    assert client.get("/api/v1/system/capabilities").status_code == 200


def test_no_artifact_yields_an_operator_error_on_the_static_route(api_console: Console) -> None:
    client = _client(None, api_console)

    response = client.get("/reglas")

    assert response.status_code == 503
    error = response.json()["error"]
    assert error["code"] == "frontend_missing"
    # El usuario final no compila nada: el mensaje habla del despliegue, no de npm.
    lowered = error["message"].lower()
    assert "npm" not in lowered
    assert "node" not in lowered
    assert "instala" in lowered


def test_no_artifact_still_refuses_api_paths(api_console: Console) -> None:
    client = _client(None, api_console)

    response = client.get("/api/v2/sources")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_health_reports_a_missing_frontend_without_failing(api_console: Console) -> None:
    client = _client(None, api_console)

    body = client.get("/api/v1/system/health").json()

    assert body["status"] == "ok"
    assert body["frontend"]["state"] == "missing"
    assert "npm" not in body["frontend"]["message"].lower()


def test_health_reports_a_coherent_bundle(client: TestClient) -> None:
    body = client.get("/api/v1/system/health").json()

    assert body["frontend"]["state"] == "ok"
    assert body["frontend"]["api_version"] == "v1"
    assert body["frontend"]["built_at"] == "2026-12-08T15:30:00Z"


def test_health_reports_an_incompatible_bundle(tmp_path: Path, api_console: Console) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "index.html").write_text("otra cosa", encoding="utf-8")
    client = _client(root, api_console)

    assert client.get("/api/v1/system/health").json()["frontend"]["state"] == "incompatible"


def test_path_traversal_cannot_escape_the_artifact(client: TestClient, dist: Path) -> None:
    bundle = load_bundle(dist)
    assert resolve_asset(bundle, "../../../etc/passwd") is None
    assert resolve_asset(bundle, "assets/../../index.html") is None
    for attempt in ("/assets/../../../../etc/passwd", "/assets/%2e%2e/%2e%2e/etc/passwd"):
        response = client.get(attempt)
        assert "root:x:" not in response.text


def test_build_manifest_is_exposed_for_diagnostics(client: TestClient) -> None:
    manifest = client.get("/aigate-build.json").json()

    assert manifest["name"] == "aigate-console"
    assert manifest["bundle_format"] == 1

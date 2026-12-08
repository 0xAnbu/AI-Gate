"""Servido del artefacto compilado: coherencia, navegación de cliente y no interferencia."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.frontend import load_bundle, resolve_asset, verify_bundle
from aigate.api.security import ApiSettings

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


@pytest.fixture()
def client(dist: Path) -> TestClient:
    app = create_app(ApiSettings.local(), frontend_dist=dist)
    return TestClient(app, base_url=LOCAL)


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


def test_tampered_artifact_is_refused(tmp_path: Path) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "index.html").write_text("<!doctype html>editado a mano", encoding="utf-8")
    client = TestClient(create_app(ApiSettings.local(), frontend_dist=root), base_url=LOCAL)

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_incompatible"
    assert "index.html" in response.json()["error"]["details"]["problems"]


def test_unexpected_extra_file_is_refused(tmp_path: Path) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "assets" / "injected.js").write_text("alert(1)", encoding="utf-8")
    problems = verify_bundle(load_bundle(root))

    assert any("injected.js" in problem for problem in problems)


def test_bundle_from_another_contract_version_is_refused(tmp_path: Path) -> None:
    root = build_dist(tmp_path / "dist", api_version="v0")
    client = TestClient(create_app(ApiSettings.local(), frontend_dist=root), base_url=LOCAL)

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_incompatible"


def test_missing_frontend_is_reported_not_served(tmp_path: Path) -> None:
    client = TestClient(
        create_app(ApiSettings.local(), frontend_dist=tmp_path / "nada"), base_url=LOCAL
    )

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "frontend_missing"


def test_health_reports_a_coherent_bundle(client: TestClient) -> None:
    body = client.get("/api/v1/system/health").json()

    assert body["frontend"]["state"] == "ok"
    assert body["frontend"]["api_version"] == "v1"
    assert body["frontend"]["built_at"] == "2026-12-08T15:30:00Z"


def test_health_reports_an_incompatible_bundle(tmp_path: Path) -> None:
    root = build_dist(tmp_path / "dist")
    (root / "index.html").write_text("otra cosa", encoding="utf-8")
    client = TestClient(create_app(ApiSettings.local(), frontend_dist=root), base_url=LOCAL)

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

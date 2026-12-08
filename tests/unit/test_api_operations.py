"""Contrato de tráfico, enforcement, journal, ejecución y verificación.

Se apoya en un ``Console`` real con configuración temporal: los casos de uso son los
mismos que usa la consola, sin privilegios ni laboratorio.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.security import ApiSettings
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console

LOCAL = "http://127.0.0.1:8501"


@pytest.fixture()
def scenario(tmp_path: Path) -> ConsoleConfig:
    root = tmp_path / "repo"
    (root / "fixtures" / "policy").mkdir(parents=True)
    (root / "data" / "processed").mkdir(parents=True)
    return ConsoleConfig(
        root=root,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
        transport="sudo",
    )


@pytest.fixture()
def client(scenario: ConsoleConfig) -> TestClient:
    console = Console(scenario)
    app = create_app(ApiSettings.local(), console=console)
    test_client = TestClient(app, base_url=LOCAL)
    token = test_client.get("/api/v1/session").json()["csrf_token"]
    test_client.headers.update({"origin": LOCAL, "x-aigate-csrf": token})
    return test_client


def test_sources_lists_only_what_the_server_publishes(client: TestClient) -> None:
    response = client.get("/api/v1/sources")

    assert response.status_code == 200
    assert response.json() == []


def test_upload_rejects_an_unsupported_format(client: TestClient) -> None:
    response = client.post(
        "/api/v1/sources/upload",
        files={"file": ("payload.exe", b"MZ...", "application/octet-stream")},
    )

    assert response.status_code == 422
    assert "formato" in response.json()["error"]["message"].lower()


def test_upload_rejects_oversized_payload(client: TestClient, scenario: ConsoleConfig) -> None:
    oversized = b"{" + b" " * (5 * 1024 * 1024 + 1)

    response = client.post(
        "/api/v1/sources/upload",
        files={"file": ("events.json", oversized, "application/json")},
    )

    assert response.status_code in {413, 422}


def test_monitor_refuses_an_unpublished_source(client: TestClient) -> None:
    response = client.post("/api/v1/traffic/monitor", json={"source_id": "upload:deadbeef.json"})

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "source_unavailable"


def test_simulation_without_source_returns_the_plan(client: TestClient) -> None:
    response = client.post("/api/v1/simulation", json={})

    assert response.status_code == 200
    body = response.json()
    assert "plan" in body
    assert body["impact"] is None, "sin fuente no se inventa impacto empírico"


def test_status_reports_last_known_without_privileged_work(client: TestClient) -> None:
    response = client.get("/api/v1/enforcement/status")

    assert response.status_code == 200
    body = response.json()
    assert body["record"] is None
    assert body["apply_ready"] is False


def test_operations_journal_starts_empty(client: TestClient) -> None:
    response = client.get("/api/v1/operations")

    assert response.status_code == 200
    assert response.json() == {"operations": [], "unresolved": []}


def test_unknown_operation_is_a_stable_not_found(client: TestClient) -> None:
    response = client.get("/api/v1/operations/op-inexistente")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_execution_status_is_reported_even_without_record(client: TestClient) -> None:
    response = client.get("/api/v1/execution/status")

    assert response.status_code == 200
    assert response.json()


def test_evidence_list_is_empty_and_separates_vigencia(client: TestClient) -> None:
    response = client.get("/api/v1/verification/evidence")

    assert response.status_code == 200
    assert response.json()["evidences"] == []


def test_prepare_refuses_without_consulted_status(client: TestClient) -> None:
    response = client.post("/api/v1/enforcement/prepare", json={"kind": "apply", "ref": "r0001"})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"
    assert "helper" in response.json()["error"]["message"].lower()


def test_confirm_requires_a_known_confirmation(client: TestClient) -> None:
    response = client.post(
        "/api/v1/enforcement/confirm",
        json={"confirmation_id": "00000000000000000000"},
    )

    assert response.status_code in {404, 409, 422}
    assert response.json()["error"]["code"] != "internal_error"


def test_privileged_mutations_need_session_and_origin(client: TestClient) -> None:
    bare = TestClient(client.app, base_url=LOCAL)

    for path, body in (
        ("/api/v1/enforcement/status/refresh", None),
        ("/api/v1/verification", None),
        ("/api/v1/enforcement/prepare", {"kind": "cleanup"}),
    ):
        response = bare.post(path, json=body)
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] in {"origin_not_allowed", "csrf_invalid"}


def test_contract_lists_every_documented_responsibility(client: TestClient) -> None:
    paths = set(client.get("/api/v1/openapi.json").json()["paths"])

    for expected in (
        "/api/v1/system/health",
        "/api/v1/system/capabilities",
        "/api/v1/sources",
        "/api/v1/sources/upload",
        "/api/v1/traffic/monitor",
        "/api/v1/rules/schema",
        "/api/v1/rules/draft",
        "/api/v1/revisions",
        "/api/v1/simulation",
        "/api/v1/enforcement/status",
        "/api/v1/enforcement/status/refresh",
        "/api/v1/enforcement/prepare",
        "/api/v1/enforcement/confirm",
        "/api/v1/operations",
        "/api/v1/execution/status",
        "/api/v1/verification",
        "/api/v1/verification/evidence",
    ):
        assert expected in paths, expected


def test_evidence_of_a_real_decision_is_found_by_event_id() -> None:
    """Regresión: el motor identifica los eventos por `event_id`, no por `id`."""
    repo_root = Path(__file__).resolve().parents[2]
    cfg = ConsoleConfig(
        root=repo_root,
        store_dir=None,
        console_dir=repo_root / "var" / "console",
        run_dir=repo_root / "var" / "console" / "run",
        transport="sudo",
    )
    console = Console(cfg)
    app = create_app(ApiSettings.local(), console=console)
    client = TestClient(app, base_url=LOCAL)
    token = client.get("/api/v1/session").json()["csrf_token"]
    client.headers.update({"origin": LOCAL, "x-aigate-csrf": token})

    sources = client.get("/api/v1/sources").json()
    fixture = next(item for item in sources if item["kind"] == "fixture")
    monitored = client.post(
        "/api/v1/traffic/monitor", json={"source_id": fixture["id"], "use_model": False}
    ).json()
    event_id = monitored["decisions"][0]["event_id"]

    response = client.get(
        "/api/v1/traffic/evidence",
        params={"source_id": fixture["id"], "event_id": event_id},
    )

    assert response.status_code == 200, response.text
    assert response.json()["event_id"] == event_id
    assert response.json()["classes"], "un evento monitorizado debe traer evidencias"

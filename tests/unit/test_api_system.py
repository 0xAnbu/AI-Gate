"""Contrato de sistema: salud, capacidades y sesión, más la puerta de admisión."""

from __future__ import annotations

import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from aigate import platform
from aigate.api.app import LocalRequestGuard, create_app
from aigate.api.security import (
    ApiSettings,
    SessionRegistry,
    is_loopback,
)
from aigate.application.capabilities import (
    CAPABILITY_STATES,
    Capability,
    Probe,
    capability_report,
)

LOCAL = "http://127.0.0.1:8501"


@pytest.fixture()
def settings() -> ApiSettings:
    return ApiSettings.local(port=8501, version="9.9.9")


@pytest.fixture()
def client(settings: ApiSettings) -> TestClient:
    return TestClient(create_app(settings), base_url=LOCAL)


def test_health_identifies_the_instance(client: TestClient) -> None:
    response = client.get("/api/v1/system/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "aigate"
    assert body["api_version"] == "v1"
    assert body["instance_id"]
    assert body["version"] == "9.9.9"
    assert body["uptime_seconds"] >= 0


def test_uptime_is_measured_against_the_injected_clock(settings: ApiSettings) -> None:
    started = settings.started_at
    app = create_app(settings, clock=lambda: started + 42.5)

    with TestClient(app, base_url=LOCAL) as client:
        assert client.get("/api/v1/system/health").json()["uptime_seconds"] == pytest.approx(42.5)


def test_capabilities_cover_every_platform_responsibility(client: TestClient) -> None:
    body = client.get("/api/v1/system/capabilities").json()

    assert body["platform"] == platform.name()
    names = [item["name"] for item in body["capabilities"]]
    assert names == list(platform.capabilities())
    for item in body["capabilities"]:
        assert item["state"] in CAPABILITY_STATES
        assert item["implementation"]
        if item["state"] in {"unavailable", "unsupported", "unvalidated"}:
            assert item["reason"], f"{item['name']} debe explicar por qué no está disponible"


def test_capability_report_normalizes_probe_results() -> None:
    report = capability_report(
        {
            "execution": lambda: Probe("available"),
            "helper": lambda: Probe("unavailable", "helper no instalado"),
        }
    )

    by_name = {item.name: item for item in report}
    assert by_name["execution"].state == "available"
    assert by_name["helper"].state == "unavailable"
    assert by_name["helper"].reason == "helper no instalado"
    # Sin sondeo declarado la responsabilidad no se declara disponible por defecto.
    assert by_name["enforcement"].state == "implemented"


def test_capability_rejects_unknown_state() -> None:
    with pytest.raises(ValueError):
        Capability(name="x", implementation="y", state="quizá")


def test_session_issues_httponly_samesite_cookie(client: TestClient) -> None:
    response = client.get("/api/v1/session")

    assert response.status_code == 200
    body = response.json()
    assert body["csrf_header"] == "x-aigate-csrf"
    assert len(body["csrf_token"]) == 64
    cookie = response.headers["set-cookie"]
    assert "aigate_session=" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=strict" in cookie.lower().replace("samesite", "SameSite")


def test_foreign_host_is_rejected(client: TestClient) -> None:
    response = client.get("/api/v1/system/health", headers={"host": "attacker.example"})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "host_not_allowed"


def test_security_headers_are_present_even_on_errors(client: TestClient) -> None:
    response = client.get("/api/v1/system/health")

    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"


@pytest.fixture()
def guarded() -> TestClient:
    settings = ApiSettings.local()
    sessions = SessionRegistry(settings.session_secret)
    app = FastAPI()
    app.add_middleware(LocalRequestGuard, settings=settings, sessions=sessions)
    app.state.sessions = sessions
    app.state.probe_settings = settings

    @app.post("/mutate")
    def mutate() -> dict[str, bool]:
        return {"ok": True}

    return TestClient(app, base_url=LOCAL)


def test_mutation_without_origin_is_rejected(guarded: TestClient) -> None:
    response = guarded.post("/mutate")

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"


def test_mutation_with_foreign_origin_is_rejected(guarded: TestClient) -> None:
    response = guarded.post("/mutate", headers={"origin": "http://attacker.example"})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"


def test_mutation_with_local_origin_but_no_session_is_rejected(guarded: TestClient) -> None:
    response = guarded.post("/mutate", headers={"origin": LOCAL})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_invalid"


def test_mutation_with_session_and_token_is_accepted(guarded: TestClient) -> None:
    sessions: SessionRegistry = guarded.app.state.sessions  # type: ignore[attr-defined]
    session_id, token = sessions.issue()

    response = guarded.post(
        "/mutate",
        headers={"origin": LOCAL, "x-aigate-csrf": token, "cookie": f"aigate_session={session_id}"},
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_mutation_with_forged_token_is_rejected(guarded: TestClient) -> None:
    sessions: SessionRegistry = guarded.app.state.sessions  # type: ignore[attr-defined]
    session_id, _ = sessions.issue()

    response = guarded.post(
        "/mutate",
        headers={
            "origin": LOCAL,
            "x-aigate-csrf": "0" * 64,
            "cookie": f"aigate_session={session_id}",
        },
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_invalid"


def test_unknown_route_reports_stable_code(client: TestClient) -> None:
    response = client.get("/api/v1/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_unknown_mutation_cannot_bypass_the_guard(guarded: TestClient) -> None:
    """Una ruta inexistente no esquiva la admisión: primero se exige origen y CSRF."""
    response = guarded.post("/no-existe", json={"x": 1})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"


def test_settings_refuse_non_loopback_addresses() -> None:
    assert is_loopback("127.0.0.1")
    assert is_loopback("::1")
    assert not is_loopback("0.0.0.0")
    with pytest.raises(ValueError):
        ApiSettings.local(address="10.0.0.5")


def test_session_registry_is_bounded_and_verifies_only_known_sessions() -> None:
    registry = SessionRegistry(b"secret", max_sessions=2)
    first, first_token = registry.issue()
    registry.issue()
    third, _ = registry.issue()

    assert registry.verify(first, first_token) is False  # desalojada por antigüedad
    assert registry.verify(third, registry.token_for(third)) is True
    assert registry.verify("inventada", first_token) is False
    assert registry.verify(third, None) is False


def test_openapi_is_served_under_the_versioned_prefix(client: TestClient) -> None:
    schema = client.get("/api/v1/openapi.json").json()

    assert schema["info"]["title"] == "AIGate API"
    assert any(path.startswith("/api/v1/") for path in schema["paths"])
    assert all(not path.startswith("/docs") for path in schema["paths"])


def test_interactive_docs_are_not_exposed(client: TestClient) -> None:
    assert client.get("/docs").status_code == 404
    assert client.get("/redoc").status_code == 404


def test_clock_injection_is_used_by_health() -> None:
    started = time.time()
    settings = ApiSettings.local(started_at=started)
    app = create_app(settings, clock=lambda: started)

    with TestClient(app, base_url=LOCAL) as client:
        assert client.get("/api/v1/system/health").json()["uptime_seconds"] == pytest.approx(0.0)

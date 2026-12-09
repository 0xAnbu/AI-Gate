"""Contrato de sistema y puerta de admisión de la API.

Cubre: identidad/salud, capacidades con los cinco estados, sesión y su cookie, la
admisión local (``Host``, ``Origin``, CSRF), las cabeceras defensivas, la ausencia
de CORS y que las lecturas no tocan el helper.
"""

from __future__ import annotations

import socket
import time
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from aigate import platform
from aigate.api.app import LocalRequestGuard, create_app
from aigate.api.security import MAX_SESSIONS, ApiSettings, SessionRegistry, is_loopback
from aigate.application.capabilities import (
    CAPABILITY_STATES,
    Capability,
    Probe,
    capability_report,
)
from aigate.application.facade import Console

LOCAL = "http://127.0.0.1:8501"


def _client(settings: ApiSettings, console: Console, **kwargs) -> TestClient:
    return TestClient(create_app(settings, console=console, **kwargs), base_url=LOCAL)


def test_health_identifies_the_instance(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/system/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "aigate"
    assert body["api_version"] == "v1"
    assert body["instance_id"]
    assert body["version"] == "9.9.9"
    assert body["uptime_seconds"] >= 0
    assert body["started_at"].endswith("Z")


def test_uptime_is_measured_against_the_injected_clock(
    api_settings: ApiSettings, api_console: Console
) -> None:
    started = api_settings.started_at
    client = _client(api_settings, api_console, clock=lambda: started + 42.5)

    assert client.get("/api/v1/system/health").json()["uptime_seconds"] == pytest.approx(42.5)


def test_clock_injection_is_used_by_health(api_console: Console) -> None:
    started = time.time()
    settings = ApiSettings.local(started_at=started)
    client = _client(settings, api_console, clock=lambda: started)

    assert client.get("/api/v1/system/health").json()["uptime_seconds"] == pytest.approx(0.0)


def test_capabilities_cover_every_platform_responsibility(api_client: TestClient) -> None:
    body = api_client.get("/api/v1/system/capabilities").json()

    assert body["platform"] == platform.name()
    names = [item["name"] for item in body["capabilities"]]
    assert names == list(platform.capabilities())
    for item in body["capabilities"]:
        assert item["state"] in CAPABILITY_STATES
        assert item["implementation"]
        if item["state"] in {"unavailable", "unsupported", "unvalidated"}:
            assert item["reason"], f"{item['name']} debe explicar por qué no está disponible"


def test_capability_states_are_exactly_the_five_of_the_mandate() -> None:
    """El contrato no admite un sexto estado ni un booleano ambiguo."""
    schema = create_app(ApiSettings.local()).openapi()

    item = schema["components"]["schemas"]["CapabilityItem"]["properties"]["state"]
    assert tuple(item["enum"]) == CAPABILITY_STATES


def test_windows_capture_declares_why_it_is_unvalidated(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """En Windows la captura está sin acreditar, y eso se explica: Pktmon no mide el procesado.

    Un estado `unvalidated` sin motivo no distingue «no se ha probado» de «no aplica»; el
    mandato exige que la plataforma no declarada como validada diga qué falta.
    """
    from aigate.application import capabilities as module

    pktmon = tmp_path / "Pktmon.exe"
    pktmon.write_text("", encoding="utf-8")
    monkeypatch.setattr(module.platform, "WINDOWS", True)

    monkeypatch.setattr(module, "Path", lambda _value: pktmon)
    present = module._probe_capture()
    assert present.state == "unvalidated"
    assert "Zeek" in present.reason

    monkeypatch.setattr(module, "Path", lambda _value: tmp_path / "no-existe.exe")
    absent = module._probe_capture()
    assert absent.state == "unavailable"
    assert absent.reason == "Pktmon.exe no encontrado"


def test_windows_enforcement_declares_why_it_is_unvalidated(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Misma garantía para WFP: el estado no cambia y el motivo dice qué falta acreditar."""
    from aigate.application import capabilities as module

    wfp = tmp_path / "Fwpuclnt.dll"
    wfp.write_text("", encoding="utf-8")
    monkeypatch.setattr(module.platform, "WINDOWS", True)

    monkeypatch.setattr(module, "Path", lambda _value: wfp)
    present = module._probe_enforcement()
    assert present.state == "unvalidated"
    assert present.reason.strip()

    monkeypatch.setattr(module, "Path", lambda _value: tmp_path / "no-existe.dll")
    absent = module._probe_enforcement()
    assert absent.state == "unavailable"
    assert absent.reason == "Fwpuclnt.dll no encontrado"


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


def test_injected_capability_report_is_served(
    api_settings: ApiSettings, api_console: Console
) -> None:
    def report() -> list[Capability]:
        return [Capability(name="helper", implementation="pipe", state="unsupported", reason="n/a")]

    client = _client(api_settings, api_console, report=report)

    body = client.get("/api/v1/system/capabilities").json()

    assert body["capabilities"] == [
        {
            "name": "helper",
            "implementation": "pipe",
            "state": "unsupported",
            "reason": "n/a",
            "evidence": {},
        }
    ]


def test_session_issues_httponly_samesite_cookie(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/session")

    assert response.status_code == 200
    body = response.json()
    assert body["csrf_header"] == "x-aigate-csrf"
    assert len(body["csrf_token"]) == 64
    cookie = response.headers["set-cookie"]
    assert "aigate_session=" in cookie
    assert "HttpOnly" in cookie
    assert "samesite=strict" in cookie.lower()
    assert "path=/" in cookie.lower()


def test_reads_never_touch_the_helper(api_client: TestClient, api_console: Console) -> None:
    """Salud y capacidades son lecturas puras: no construyen ni usan el transporte."""
    api_client.get("/api/v1/system/health")
    api_client.get("/api/v1/system/capabilities")
    api_client.get("/api/v1/session")

    assert api_console._transport is None  # type: ignore[attr-defined]


def test_foreign_host_is_rejected(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/system/health", headers={"host": "attacker.example"})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "host_not_allowed"


def test_dns_rebinding_host_is_rejected(api_client: TestClient) -> None:
    """Un dominio que resuelve a 127.0.0.1 llega con su propio ``Host``: no pasa."""
    for host in ("aigate.attacker.example", "127.0.0.1.attacker.example"):
        response = api_client.get("/api/v1/system/health", headers={"host": host})
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "host_not_allowed"


@pytest.mark.parametrize("host", ["127.0.0.1:8501", "localhost", "localhost:8501", "[::1]:8501"])
def test_local_host_names_are_accepted(api_client: TestClient, host: str) -> None:
    assert api_client.get("/api/v1/system/health", headers={"host": host}).status_code == 200


def test_no_cors_is_granted_to_another_origin(api_client: TestClient) -> None:
    """La consola y la API comparten origen: ninguna otra página puede leer respuestas."""
    read = api_client.get("/api/v1/system/health", headers={"origin": "http://attacker.example"})
    preflight = api_client.options(
        "/api/v1/system/health",
        headers={
            "origin": "http://attacker.example",
            "access-control-request-method": "GET",
        },
    )

    for response in (read, preflight):
        assert "access-control-allow-origin" not in response.headers
        assert "access-control-allow-credentials" not in response.headers


def test_security_headers_are_present_even_on_errors(api_client: TestClient) -> None:
    for response in (
        api_client.get("/api/v1/system/health"),
        api_client.get("/api/v1/nope"),
        api_client.get("/api/v1/system/health", headers={"host": "attacker.example"}),
    ):
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"


def test_unknown_route_reports_stable_code(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_openapi_is_served_under_the_versioned_prefix(api_client: TestClient) -> None:
    schema = api_client.get("/api/v1/openapi.json").json()

    assert schema["info"]["title"] == "AIGate API"
    assert any(path.startswith("/api/v1/") for path in schema["paths"])
    assert all(not path.startswith("/docs") for path in schema["paths"])


def test_interactive_docs_are_not_exposed(api_client: TestClient) -> None:
    assert api_client.get("/docs").status_code == 404
    assert api_client.get("/redoc").status_code == 404


def test_settings_refuse_non_loopback_addresses() -> None:
    assert is_loopback("127.0.0.1")
    assert is_loopback("::1")
    assert not is_loopback("0.0.0.0")
    assert not is_loopback("localhost")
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


def test_session_registry_honours_the_documented_limit() -> None:
    """El tope por defecto son 64 sesiones: la número 65 desaloja la más antigua."""
    registry = SessionRegistry(b"secret")

    assert MAX_SESSIONS == 64
    issued = [registry.issue() for _ in range(MAX_SESSIONS + 1)]
    assert registry.verify(*issued[0]) is False
    assert registry.verify(*issued[-1]) is True


# --- admisión en mutaciones (middleware, sin rutas de por medio) ------------------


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


def test_mutation_with_unknown_session_is_rejected(guarded: TestClient) -> None:
    """El token se deriva con HMAC del secreto: sin sesión emitida no vale nada."""
    sessions: SessionRegistry = guarded.app.state.sessions  # type: ignore[attr-defined]
    forged_session = "inventada"
    response = guarded.post(
        "/mutate",
        headers={
            "origin": LOCAL,
            "x-aigate-csrf": sessions.token_for(forged_session),
            "cookie": f"aigate_session={forged_session}",
        },
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_invalid"


def test_unknown_mutation_cannot_bypass_the_guard(guarded: TestClient) -> None:
    """Una ruta inexistente no esquiva la admisión: primero se exige origen y CSRF."""
    response = guarded.post("/no-existe", json={"x": 1})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"


# --- contrato de error a nivel HTTP -------------------------------------------------


@pytest.fixture()
def failing() -> TestClient:
    """Aplicación mínima con los manejadores reales y rutas que fallan a propósito."""
    from fastapi import Body

    from aigate.api.errors import install_error_handlers

    app = FastAPI()
    install_error_handlers(app)

    @app.post("/needs-body")
    def needs_body(value: int = Body(embed=True)) -> dict[str, int]:
        return {"value": value}

    @app.get("/explodes")
    def explodes() -> None:
        raise RuntimeError("fallo interno en /home/operador/secreto.py")

    return TestClient(app, raise_server_exceptions=False)


def test_invalid_body_reports_fields_and_stable_code(failing: TestClient) -> None:
    response = failing.post("/needs-body", json={"value": "no es un número"})

    assert response.status_code == 422
    body = response.json()["error"]
    assert body["code"] == "validation_failed"
    assert "value" in body["fields"]


def test_unexpected_failure_is_sanitised(failing: TestClient) -> None:
    response = failing.get("/explodes")

    assert response.status_code == 500
    body = response.json()["error"]
    assert body["code"] == "internal_error"
    assert "/home/operador" not in body["message"]
    assert "Traceback" not in response.text
    assert "RuntimeError" not in response.text


# --- arranque: loopback obligatorio y sin privilegios -------------------------------


def test_entrypoint_refuses_non_loopback_addresses(capsys: pytest.CaptureFixture[str]) -> None:
    from aigate.api.__main__ import main

    assert main(["--address", "0.0.0.0"]) == 2
    assert main(["--address", "192.168.1.10"]) == 2
    assert "loopback" in capsys.readouterr().err


def test_entrypoint_refuses_an_administrative_start(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from aigate.api import __main__ as entry

    monkeypatch.setattr(entry.platform, "elevated", lambda: True)
    monkeypatch.setattr(entry.platform, "sandboxed", lambda: False)

    assert entry.main(["--address", "127.0.0.1"]) == 2
    assert "privilegios" in capsys.readouterr().err


def test_entrypoint_refuses_privileged_ports() -> None:
    from aigate.api.__main__ import main

    assert main(["--port", "80"]) == 2
    assert main(["--port", "70000"]) == 2


def test_entrypoint_binds_only_the_validated_loopback_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import uvicorn

    from aigate.api import __main__ as entry

    served: dict[str, object] = {}

    def fake_run(app, **kwargs) -> None:
        served.update(kwargs, app=app)

    monkeypatch.setattr(uvicorn, "run", fake_run)
    monkeypatch.setattr(entry.platform, "elevated", lambda: False)

    assert entry.main(["--address", "127.0.0.1", "--port", "8502"]) == 0
    assert served["host"] == "127.0.0.1"
    assert served["port"] == 8502


def test_port_probe_uses_the_family_of_the_requested_address() -> None:
    """`::1` y `127.0.0.1` son sockets distintos: la sonda no puede asumir IPv4.

    Con la familia fija, un puerto libre en IPv6 se anunciaba «ocupado» y el arranque moría con
    código 6; y un listener IPv6 no ocupa el mismo puerto en IPv4.
    """
    from aigate.api.__main__ import port_is_free

    listener = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        listener.bind(("::1", 0))
    except OSError as error:  # pragma: no cover - depende del host
        listener.close()
        pytest.skip(f"este host no tiene ::1 utilizable: {error}")
    listener.listen(1)
    try:
        port = int(listener.getsockname()[1])
        assert port_is_free("::1", port) is False, "un listener IPv6 ocupa el puerto en ::1"
        assert port_is_free("127.0.0.1", port) is True, "en IPv4 es otro socket"
    finally:
        listener.close()
    assert port_is_free("::1", port) is True, "liberado el listener, ::1 vuelve a estar libre"

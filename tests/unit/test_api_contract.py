"""Contrato, seguridad e idempotencia transversales a todo ``/api/v1``.

Aquí no se prueba una ruta concreta sino lo que debe valer para todas: el inventario
completo se publica, todo error cabe en el sobre estable del contrato, ninguna
lectura escribe, ninguna petición privilegiada se ejecuta sin transporte inyectado,
y una confirmación repetida, concurrente o con la respuesta perdida nunca duplica
la operación.
"""

from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate import application
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from tests.unit.conftest import FakeHelper

LOCAL = "http://127.0.0.1:8501"

#: Inventario de `reference/architecture.md`, servido bajo el prefijo versionado.
INVENTORY = {
    "/api/v1/system/health",
    "/api/v1/system/capabilities",
    "/api/v1/session",
    "/api/v1/sources",
    "/api/v1/sources/upload",
    "/api/v1/traffic/monitor",
    "/api/v1/traffic/evidence",
    "/api/v1/traffic/replay",
    "/api/v1/rules/schema",
    "/api/v1/rules/draft",
    "/api/v1/rules",
    "/api/v1/rules/{rule_id}",
    "/api/v1/rules/{rule_id}/enabled",
    "/api/v1/rules/validate",
    "/api/v1/rules/import",
    "/api/v1/revisions",
    "/api/v1/revisions/diff",
    "/api/v1/revisions/{revision_id}",
    "/api/v1/revisions/{revision_id}/restore",
    "/api/v1/simulation",
    "/api/v1/enforcement/status",
    "/api/v1/enforcement/status/refresh",
    "/api/v1/enforcement/prepare",
    "/api/v1/enforcement/confirm",
    "/api/v1/operations",
    "/api/v1/operations/{op_id}",
    "/api/v1/operations/{op_id}/resolve",
    "/api/v1/operations/recoveries",
    "/api/v1/confirmations/{confirmation_id}",
    "/api/v1/execution/status",
    "/api/v1/verification",
    "/api/v1/verification/evidence",
}

#: Lecturas sin efectos: se recorren para comprobar que no escriben ni consultan.
READS = (
    "/api/v1/system/health",
    "/api/v1/system/capabilities",
    "/api/v1/sources",
    "/api/v1/traffic/replay?source_id=fixture:events-lab-e7.json",
    "/api/v1/rules/schema",
    "/api/v1/rules/draft",
    "/api/v1/revisions",
    "/api/v1/revisions/r0001",
    "/api/v1/revisions/diff?old=r0001&new=draft",
    "/api/v1/enforcement/status",
    "/api/v1/operations",
    "/api/v1/operations/recoveries",
    "/api/v1/execution/status",
    "/api/v1/verification/evidence",
)


def _snapshot(root: Path) -> dict[str, tuple[int, int]]:
    return {
        str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _prepare(client: TestClient, headers: dict[str, str]) -> dict:
    assert client.post("/api/v1/enforcement/status/refresh", headers=headers).status_code == 200
    response = client.post("/api/v1/enforcement/prepare", json={"kind": "cleanup"}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["confirmation"]


# --- contrato -------------------------------------------------------------------------


def test_the_contract_publishes_the_whole_inventory(api_client: TestClient) -> None:
    paths = set(api_client.get("/api/v1/openapi.json").json()["paths"])

    assert INVENTORY <= paths, INVENTORY - paths


def test_every_endpoint_is_versioned_and_relative(api_client: TestClient) -> None:
    paths = set(api_client.get("/api/v1/openapi.json").json()["paths"])

    assert all(path.startswith("/api/") for path in paths), "ninguna ruta fuera del prefijo"
    assert not any(path.startswith("/api/v1/frontend") for path in paths)


def test_a_miss_inside_the_api_is_a_contract_404(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/no-existe")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_an_unsupported_method_is_never_a_silent_success(api_client: TestClient) -> None:
    """Un método no admitido sobre una ruta conocida es ``405``, no un 404 del comodín.

    Regresión del defecto detectado en el slice 2: el fallback del SPA casaba antes que
    el enrutado de la API y contestaba 404 a un método que la ruta no admite.
    """
    response = api_client.get("/api/v1/enforcement/prepare")

    assert response.status_code == 405
    error = response.json()["error"]
    assert error["code"] == "method_not_allowed"
    assert error["message"]
    assert "POST" in response.headers["allow"]


def test_error_bodies_carry_code_message_and_fields(
    api_client: TestClient, api_headers: dict[str, str], api_config: ConsoleConfig
) -> None:
    """Sobre único: ``code``, ``message`` y, cuando procede, ``fields``/``details``."""
    failures = [
        api_client.get("/api/v1/rules/nope/nope"),
        api_client.get("/api/v1/revisions/r9999"),
        api_client.post("/api/v1/rules", json={"id": ""}, headers=api_headers),
        api_client.post("/api/v1/traffic/monitor", json={"source_id": "no"}, headers=api_headers),
        api_client.post("/api/v1/enforcement/prepare", json={"kind": "nope"}, headers=api_headers),
    ]

    for response in failures:
        assert response.status_code >= 400, response.text
        error = response.json()["error"]
        assert isinstance(error["code"], str) and error["code"]
        assert isinstance(error["message"], str) and error["message"]
        assert str(api_config.store_dir) not in response.text
        assert str(api_config.console_dir) not in response.text
        assert "Traceback" not in response.text


def test_security_headers_are_present_on_the_new_routes(helper_client: TestClient) -> None:
    response = helper_client.get("/api/v1/enforcement/status")

    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert "access-control-allow-origin" not in response.headers


# --- lecturas que no escriben ni consultan --------------------------------------------


def test_reads_write_nothing_and_never_reach_the_helper(
    helper_client: TestClient, helper: FakeHelper, helper_console: Console
) -> None:
    store_root = Path(helper_console.cfg.store_dir)
    console_root = Path(helper_console.cfg.console_dir)
    before = (_snapshot(store_root), _snapshot(console_root))

    for path in READS:
        assert helper_client.get(path).status_code == 200, path

    assert (_snapshot(store_root), _snapshot(console_root)) == before
    assert helper.requests == [], "ni una consulta al helper desde una lectura"


# --- idempotencia, concurrencia y respuesta perdida -----------------------------------


def _raise_if_failed(future) -> None:
    """Si el envío en curso murió, su motivo real en vez de «no llegó a empezar»."""
    if future.done() and future.exception() is not None:
        raise future.exception()


def test_concurrent_confirmations_dispatch_only_one_request(
    helper_client: TestClient,
    helper_client_factory,
    helper_headers: dict[str, str],
    helper: FakeHelper,
) -> None:
    """Dos pestañas confirmando a la vez: una petición, una operación."""
    confirmation = _prepare(helper_client, helper_headers)
    gate = threading.Event()
    helper.gate = gate

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(
            helper_client_factory().post,
            "/api/v1/enforcement/confirm",
            json={"confirmation_id": confirmation["id"]},
            headers=helper_headers,
        )
        deadline = time.monotonic() + 5
        while not helper.executed and time.monotonic() < deadline:
            _raise_if_failed(first)
            time.sleep(0.01)
        assert helper.executed, "el primer envío no llegó a empezar"
        second = helper_client_factory().post(
            "/api/v1/enforcement/confirm",
            json={"confirmation_id": confirmation["id"]},
            headers=helper_headers,
        )
        gate.set()
        first_response = first.result(timeout=10)

    assert first_response.status_code == 200, first_response.text
    assert second.status_code in {200, 409}, second.text
    if second.status_code == 409:
        assert second.json()["error"]["code"] == "operation_in_flight"
    else:
        assert second.json()["operation"]["id"] == first_response.json()["operation"]["id"]
    assert len(helper.mutations()) == 1, "la segunda confirmación no puede reenviar"
    assert len(helper_client.get("/api/v1/operations").json()["operations"]) == 1


def test_a_retried_confirmation_after_a_lost_reply_never_duplicates_the_operation(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """El cliente no sabe si la petición llegó: reenviar la confirmación no duplica nada."""
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True
    first = helper_client.post(
        "/api/v1/enforcement/confirm",
        json={"confirmation_id": confirmation["id"]},
        headers=helper_headers,
    )

    retried = helper_client.post(
        "/api/v1/enforcement/confirm",
        json={"confirmation_id": confirmation["id"]},
        headers=helper_headers,
    )

    assert first.status_code == retried.status_code == 200
    assert first.json()["operation"]["id"] == retried.json()["operation"]["id"]
    assert retried.json()["operation"]["state"] == "success"
    sent = helper.mutations()
    assert len(sent) == 2 and sent[0] == sent[1]
    assert helper.executed.count(first.json()["operation"]["request_id"]) == 2


def test_the_same_request_id_is_always_the_same_request(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """Idempotencia del journal: el ``request_id`` se deriva de la operación, no del envío."""
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True
    operation = helper_client.post(
        "/api/v1/enforcement/confirm",
        json={"confirmation_id": confirmation["id"]},
        headers=helper_headers,
    ).json()["operation"]
    helper_client.post(f"/api/v1/operations/{operation['id']}/resolve", headers=helper_headers)
    helper_client.post(f"/api/v1/operations/{operation['id']}/resolve", headers=helper_headers)

    sent = helper.mutations()
    assert {request["request_id"] for request in sent} == {f"e8-{confirmation['id']}"}
    assert all(request == sent[0] for request in sent)


# --- S1: sin comandos privilegiados ---------------------------------------------------


def test_no_privileged_transport_is_built_during_the_api_flows(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Con el transporte inyectado, la costura privilegiada ni se construye."""

    def refuse(*_args, **_kwargs):
        raise AssertionError("la API intentó construir un transporte privilegiado")

    monkeypatch.setattr(application.config, "build_transport", refuse)
    monkeypatch.setattr(application.facade, "build_transport", refuse)

    assert helper_client.get("/api/v1/enforcement/status").status_code == 200
    _prepare(helper_client, helper_headers)
    assert helper_client.get("/api/v1/execution/status").status_code == 200


# --- entradas hostiles ----------------------------------------------------------------


def test_hostile_input_is_refused_or_stored_as_data(
    helper_client: TestClient, helper_headers: dict[str, str], helper_console: Console
) -> None:
    """Rutas, cuerpos absurdos y etiquetas: nunca una ruta del servidor ni una traza."""
    attacks = [
        helper_client.get("/api/v1/revisions/..%2F..%2Fetc%2Fpasswd"),
        helper_client.get("/api/v1/operations/..%2F..%2Fetc%2Fpasswd"),
        helper_client.post("/api/v1/operations/../../etc/passwd/resolve", headers=helper_headers),
        helper_client.post(
            "/api/v1/enforcement/confirm",
            json={"confirmation_id": "../../../etc/shadow"},
            headers=helper_headers,
        ),
        helper_client.post(
            "/api/v1/traffic/monitor",
            json={"source_id": "../../../etc/passwd"},
            headers=helper_headers,
        ),
        helper_client.post(
            "/api/v1/rules/validate",
            content=json.dumps([{"id": "<script>alert(1)</script>"}]).encode(),
            headers={**helper_headers, "content-type": "application/json"},
        ),
    ]
    server_paths = (str(helper_console.cfg.store_dir), str(helper_console.cfg.console_dir))

    for response in attacks:
        assert response.status_code < 500, response.text
        assert "Traceback" not in response.text
        for path in server_paths:
            assert path not in response.text, "el eco del ataque no puede revelar el servidor"
        if response.status_code >= 400:
            assert response.json()["error"]["code"]


def test_unicode_and_markup_survive_a_round_trip(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    template = dict(helper_client.get("/api/v1/rules/draft").json()["rules"][0])
    label = "«ñandú» 🐢 <b>no es html</b>"

    created = helper_client.post(
        "/api/v1/rules",
        json={**template, "id": "bl-unicode", "reason": label},
        headers=helper_headers,
    )

    assert created.status_code == 201, created.text
    rule = next(item for item in created.json()["draft"]["rules"] if item["id"] == "bl-unicode")
    assert rule["reason"] == label
    assert created.headers["content-type"].startswith("application/json")


def test_a_wrong_media_type_is_a_contract_error(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    response = helper_client.post(
        "/api/v1/enforcement/confirm",
        content=b"confirmation_id=abc",
        headers={**helper_headers, "content-type": "text/plain"},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_failed"


def test_an_oversized_confirmation_body_is_refused(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    response = helper_client.post(
        "/api/v1/enforcement/confirm",
        content=b"{" + b" " * (7 * 1024 * 1024) + b"}",
        headers={**helper_headers, "content-type": "application/json"},
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"

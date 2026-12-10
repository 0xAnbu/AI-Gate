"""Enforcement, journal de operaciones, ejecución y verificación por HTTP.

El helper está representado por un doble inyectado en la costura del transporte
(:class:`tests.unit.conftest.FakeHelper`): ninguna prueba lanza procesos ni pide
privilegios, y cada una afirma además que el helper real **no** se invocó.

Lo que se fija aquí son las garantías que el navegador no puede sostener solo:
confirmar sin preparar, confirmar algo que caducó o que cambió de contexto,
repetir una confirmación, perder una respuesta y resolverla sin duplicar la
operación, y no dejar que un resultado desconocido abra una segunda operación.
"""

from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.routes.enforcement import STATUS_REASONS, _operation_reason
from aigate.api.security import ApiSettings
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from aigate.application.services import verification as verification_service
from tests.unit.conftest import LOCAL, FakeHelper


def _refresh(client: TestClient, headers: dict[str, str]) -> dict:
    response = client.post("/api/v1/enforcement/status/refresh", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _prepare(client: TestClient, headers: dict[str, str], **body) -> dict:
    response = client.post(
        "/api/v1/enforcement/prepare", json={"kind": "cleanup", **body}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()["confirmation"]


def _confirm(client: TestClient, headers: dict[str, str], confirmation_id: str, **extra):
    return client.post(
        "/api/v1/enforcement/confirm",
        json={"confirmation_id": confirmation_id, **extra},
        headers=headers,
    )


def _confirmation_file(console: Console, confirmation_id: str) -> Path:
    return Path(console.cfg.console_dir) / "confirmations" / f"{confirmation_id}.json"


def _journal_files(console: Console) -> dict[str, tuple[int, int]]:
    root = Path(console.cfg.console_dir)
    return {
        str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


# --- estado del helper ---------------------------------------------------------------


def test_status_is_the_last_known_state_and_calls_nothing(
    helper_client: TestClient, helper: FakeHelper
) -> None:
    body = helper_client.get("/api/v1/enforcement/status").json()

    assert body["record"] is None
    assert body["apply_ready"] is False
    assert body["checks"], "las comprobaciones previas se publican aunque no haya lectura"
    assert helper.requests == [], "consultar el estado no puede hablar con el helper"


def test_refresh_is_an_explicit_privileged_read(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    body = _refresh(helper_client, helper_headers)

    assert body["record"]["response"]["ok"] is True
    assert [request["op"] for request in helper.requests] == ["status"]
    helper_client.get("/api/v1/enforcement/status")
    assert len(helper.requests) == 1, "volver a leer no vuelve a consultar"


def test_status_never_publishes_unresolved_requests(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """Ni la petición persistida ni el token efectivo salen por el contrato."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True
    unresolved = _confirm(helper_client, helper_headers, confirmation["id"]).json()["operation"]
    assert unresolved["resolved"] is False

    body = helper_client.get("/api/v1/enforcement/status").json()

    assert [item["id"] for item in body["unresolved"]] == [unresolved["id"]]
    assert "request" not in body["unresolved"][0]
    assert "preview_digest" not in json.dumps(body["unresolved"])


# --- preparar y confirmar -------------------------------------------------------------


def test_prepare_without_a_consulted_status_is_a_precondition(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    response = helper_client.post(
        "/api/v1/enforcement/prepare", json={"kind": "cleanup"}, headers=helper_headers
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"
    assert "helper" in response.json()["error"]["message"].lower()
    assert helper.requests == []


def test_prepare_publishes_the_context_but_not_the_wire_request(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    _refresh(helper_client, helper_headers)

    confirmation = _prepare(helper_client, helper_headers)

    assert set(confirmation) >= {"id", "kind", "label", "created_at", "expires_at", "state"}
    assert confirmation["state"] == "open"
    assert confirmation["kind"] == "cleanup"
    assert confirmation["expires_at"].endswith("Z")
    assert "request" not in confirmation
    assert "token" not in json.dumps(confirmation)
    assert helper.mutations() == [], "preparar no envía nada"


def test_apply_prepare_requires_a_saved_revision(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    _refresh(helper_client, helper_headers)

    response = helper_client.post(
        "/api/v1/enforcement/prepare", json={"kind": "apply"}, headers=helper_headers
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"
    assert "rNNNN" in response.json()["error"]["message"]
    assert helper.mutations() == []


def test_confirm_without_a_prepared_confirmation_is_a_stable_404(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    response = _confirm(helper_client, helper_headers, "0" * 20)

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "confirmation_missing"
    assert helper.mutations() == []


def test_a_malformed_confirmation_id_is_a_contract_error(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    response = _confirm(helper_client, helper_headers, "../../etc/passwd")

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_failed"
    assert "confirmation_id" in error["fields"]


def test_confirm_sends_exactly_one_request_and_journals_it(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    helper_console: Console,
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)

    response = _confirm(helper_client, helper_headers, confirmation["id"])

    assert response.status_code == 200, response.text
    body = response.json()
    operation = body["operation"]
    assert operation["state"] == "success"
    assert operation["resolved"] is True
    assert operation["request_id"] == f"e8-{confirmation['id']}"
    sent = helper.mutations()
    assert len(sent) == 1 and sent[0]["op"] == "cleanup"
    assert sent[0]["request_id"] == operation["request_id"]
    stored = json.loads(
        Path(helper_console.cfg.console_dir, "operations", f"{confirmation['id']}.json").read_text(
            encoding="utf-8"
        )
    )
    assert stored["state"] == "success" and stored["request"] == sent[0]
    listed = helper_client.get("/api/v1/operations").json()
    assert [item["id"] for item in listed["operations"]] == [confirmation["id"]]
    assert listed["unresolved"] == []


def test_an_expired_confirmation_never_dispatches(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    helper_console: Console,
) -> None:
    """Caducidad de la confirmación, sin esperar quince minutos."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    path = _confirmation_file(helper_console, confirmation["id"])
    path.write_text(json.dumps({**json.loads(path.read_text()), "expires_at": 0}), encoding="utf-8")

    response = _confirm(helper_client, helper_headers, confirmation["id"])

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "stale"
    assert helper.mutations() == []
    assert json.loads(path.read_text())["state"] == "expired"


def test_a_changed_context_invalidates_the_confirmation(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    helper_console: Console,
) -> None:
    """Otro escritor cambió el estado efectivo: la confirmación no vale y no se envía."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.generation = 4
    _refresh(helper_client, helper_headers)

    response = _confirm(helper_client, helper_headers, confirmation["id"])

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "confirmation_stale"
    assert "invalidada" in response.json()["error"]["message"]
    assert helper.mutations() == []
    assert helper_console.journal.confirmation(confirmation["id"])["state"] == "invalidated"


def test_repeating_the_same_confirmation_is_idempotent(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """Doble clic, dos pestañas o un reintento: una petición, una operación."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)

    first = _confirm(helper_client, helper_headers, confirmation["id"])
    second = _confirm(helper_client, helper_headers, confirmation["id"])

    assert first.status_code == second.status_code == 200, (first.text, second.text)
    assert first.json()["operation"]["id"] == second.json()["operation"]["id"]
    assert len(helper.mutations()) == 1, "la segunda confirmación no reenvía"
    assert len(helper.executed) == 1


def test_a_lost_reply_resolves_by_resending_the_same_request(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """Respuesta perdida: la operación queda sin resolver y se resuelve con el MISMO id."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True

    lost = _confirm(helper_client, helper_headers, confirmation["id"]).json()["operation"]

    assert lost["state"] == "unknown"
    assert lost["resolved"] is False

    resolved = helper_client.post(
        f"/api/v1/operations/{lost['id']}/resolve", headers=helper_headers
    )

    assert resolved.status_code == 200, resolved.text
    body = resolved.json()
    assert body["operation"]["state"] == "success"
    assert body["operation"]["id"] == lost["id"]
    sent = helper.mutations()
    assert len(sent) == 2
    assert sent[0] == sent[1], "se reenvía la petición persistida, no otra equivalente"
    assert set(helper.executed) == {lost["request_id"]}


def test_resolving_an_already_resolved_operation_sends_nothing(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    _confirm(helper_client, helper_headers, confirmation["id"])

    response = helper_client.post(
        f"/api/v1/operations/{confirmation['id']}/resolve", headers=helper_headers
    )

    assert response.status_code == 200
    assert response.json()["operation"]["state"] == "success"
    assert len(helper.mutations()) == 1, "una operación resuelta no se reenvía"


def test_resolve_never_creates_a_second_operation(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True
    lost = _confirm(helper_client, helper_headers, confirmation["id"]).json()["operation"]

    helper_client.post(f"/api/v1/operations/{lost['id']}/resolve", headers=helper_headers)

    listed = helper_client.get("/api/v1/operations").json()
    assert [item["id"] for item in listed["operations"]] == [lost["id"]]
    assert listed["unresolved"] == []


def test_an_unresolved_operation_blocks_a_new_confirmation(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """Un resultado desconocido no se convierte en una segunda operación."""
    _refresh(helper_client, helper_headers)
    first = _prepare(helper_client, helper_headers)
    helper.lost = True
    lost = _confirm(helper_client, helper_headers, first["id"]).json()["operation"]

    refused = helper_client.post(
        "/api/v1/enforcement/prepare", json={"kind": "cleanup"}, headers=helper_headers
    )

    assert refused.status_code == 409
    error = refused.json()["error"]
    assert error["code"] == "conflict"
    assert lost["id"] in error["message"], "el operador sabe qué debe resolver primero"
    assert len(helper.mutations()) == 1, "ni una petición más"
    assert [
        item["id"] for item in helper_client.get("/api/v1/operations").json()["operations"]
    ] == [lost["id"]]


def test_an_unknown_operation_is_a_stable_404(helper_client: TestClient) -> None:
    read = helper_client.get("/api/v1/operations/zzz")
    resolved = helper_client.post("/api/v1/operations/zzz/resolve")

    for response in (read, resolved):
        assert response.status_code in {403, 404}
    assert read.status_code == 404
    assert read.json()["error"]["code"] == "not_found"


def test_operation_reads_never_mutate_the_journal(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper_console: Console,
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    _confirm(helper_client, helper_headers, confirmation["id"])
    before = _journal_files(helper_console)

    for path in (
        "/api/v1/enforcement/status",
        "/api/v1/operations",
        f"/api/v1/operations/{confirmation['id']}",
        "/api/v1/execution/status",
        "/api/v1/verification/evidence",
    ):
        assert helper_client.get(path).status_code == 200, path

    assert _journal_files(helper_console) == before


# --- ejecución ------------------------------------------------------------------------


def test_execution_status_is_a_local_read_without_server_paths(
    helper_client: TestClient, helper: FakeHelper, helper_console: Console
) -> None:
    response = helper_client.get("/api/v1/execution/status")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] in {"UNSUPPORTED", "NOT_RUNNING", "STALE", "VERIFIED", "UNAVAILABLE"}
    assert "record_path" not in body
    assert str(helper_console.cfg.console_dir) not in response.text
    assert helper.requests == [], "el contexto de ejecución se observa sin el helper"


# --- verificación ---------------------------------------------------------------------


@pytest.fixture()
def verification_double(monkeypatch: pytest.MonkeyPatch, helper_console: Console) -> dict:
    """Sondas del laboratorio sustituidas: el veredicto y su evidencia son los de la sonda."""

    def fake_run(console: Console) -> dict:
        return console.journal.save_evidence(
            {
                "started_at": "2026-01-01T00:00:00Z",
                "finished_at": "2026-01-01T00:00:01Z",
                "token_after": {"epoch": "e", "generation": 3},
                "probes": {"agent_blocked": {"outcome": "timeout"}},
                "verdicts": [{"port": "blocked", "verdict": "bloqueo no verificado"}],
            }
        )

    monkeypatch.setattr(verification_service, "run", fake_run)
    return {"called": True}


def test_verification_persists_evidence_once(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    verification_double: dict,
) -> None:
    response = helper_client.post("/api/v1/verification", headers=helper_headers)

    assert response.status_code == 201, response.text
    evidence = response.json()["evidence"]
    assert evidence["id"] and evidence["verdicts"]
    listed = helper_client.get("/api/v1/verification/evidence").json()
    assert [item["evidence"]["id"] for item in listed["evidences"]] == [evidence["id"]]
    assert listed["evidences"][0]["current"] is False
    assert helper.requests == [], "las sondas no son el helper: la costura estaba inyectada"


def test_verification_without_a_lab_agent_is_stable(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Sin agente observable no se sondea nada: error accionable, no un 500."""
    response = api_client.post("/api/v1/verification", headers=api_headers)

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "verification_unavailable"


def test_privileged_actions_require_the_local_session(helper_client: TestClient) -> None:
    for method, path in (
        ("post", "/api/v1/enforcement/status/refresh"),
        ("post", "/api/v1/enforcement/prepare"),
        ("post", "/api/v1/enforcement/confirm"),
        ("post", f"/api/v1/operations/{'0' * 20}/resolve"),
        ("post", "/api/v1/verification"),
    ):
        response = getattr(helper_client, method)(path, json={})
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] == "origin_not_allowed"


# --- la causa publicada de una operación coincide con su desenlace (LOW) ---------------


class _RejectingHelper(FakeHelper):
    """Doble que rechaza la mutación como lo haría el helper real (``result: rejected``)."""

    def call(self, request: dict) -> dict:
        if request["op"] == "status":
            return super().call(request)
        self.requests.append(request)
        return {
            "ok": False,
            "result": "rejected",
            "op_id": "h-rejected",
            "error": {"code": "rejected", "message": "no se puede aplicar en este namespace"},
        }


@pytest.fixture()
def rejecting_client(api_settings: ApiSettings, helper_config: ConsoleConfig) -> TestClient:
    """Cliente con el mismo laboratorio observable, pero con un helper que rechaza."""
    console = Console(helper_config, transport=_RejectingHelper())
    return TestClient(create_app(api_settings, console=console), base_url=LOCAL)


def _session_headers(client: TestClient) -> dict[str, str]:
    body = client.get("/api/v1/session").json()
    cookie = body["session_cookie"]
    return {
        "origin": LOCAL,
        "x-aigate-csrf": body["csrf_token"],
        "cookie": f"{cookie}={client.cookies.get(cookie)}",
    }


def test_a_timed_out_operation_publishes_transport_timeout(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """LOW: un timeout se publica como ``transport_timeout``, nunca como un rechazo.

    El desenlace no se conoce (``state=unknown``), así que el mensaje tiene que decir eso
    y no que el helper rechazó nada. Antes se publicaba ``helper_rejected`` y
    «rechazó la consulta» con el resultado aún desconocido.
    """
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True

    operation = _confirm(helper_client, helper_headers, confirmation["id"]).json()["operation"]

    assert operation["state"] == "unknown"
    assert operation["error"]["code"] == "transport_timeout"
    assert operation["error"]["message"] == STATUS_REASONS["transport_timeout"]
    assert "desconocido" in operation["error"]["message"].lower()
    assert "rechaz" not in operation["error"]["message"].lower()


def test_a_rejected_operation_publishes_helper_rejected(rejecting_client: TestClient) -> None:
    """LOW: un rechazo real del helper se publica como ``helper_rejected``."""
    headers = _session_headers(rejecting_client)
    _refresh(rejecting_client, headers)
    confirmation = _prepare(rejecting_client, headers)

    operation = _confirm(rejecting_client, headers, confirmation["id"]).json()["operation"]

    assert operation["state"] == "rejected"
    assert operation["error"]["code"] == "helper_rejected"
    assert operation["error"]["message"] == STATUS_REASONS["helper_rejected"]


@pytest.mark.parametrize("state", ["unknown", "sending"])
def test_an_unknown_outcome_never_claims_a_rejection(state: str) -> None:
    """LOW: con el desenlace desconocido, ningún código del error afirma un rechazo."""
    reason = _operation_reason(
        {"state": state, "error": {"code": "rejected", "message": "rechazado por el helper"}}
    )

    assert reason is not None
    assert reason["code"] == "transport_timeout"
    assert "rechaz" not in reason["message"].lower()


# --- CC-01: recuperaciones del journal (lectura pura) ---------------------------------


def _recovery_journal(console: Console) -> Path:
    return Path(console.cfg.console_dir) / "recoveries.json"


def test_recoveries_are_published_from_the_journal_without_paths(
    helper_client: TestClient, helper_console: Console
) -> None:
    helper_console.journal.record_recovery(
        "status",
        {
            "op_id": "h7",
            "reconciled": "h7",
            "current": {
                "recovery": {
                    "code": "netns_changed",
                    "detail": f"old {helper_console.cfg.console_dir}/run/agent.json",
                    "action": "Vincular namespace",
                }
            },
        },
    )

    response = helper_client.get("/api/v1/operations/recoveries")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["unreadable"] is False
    entry = body["recoveries"][0]
    assert entry["source"] == "status"
    assert entry["reconciled"] == "h7"
    assert entry["code"] == "netns_changed"
    assert entry["action"] == "Vincular namespace"
    assert entry["at"].endswith("Z")
    assert "detail" not in entry
    assert str(helper_console.cfg.console_dir) not in response.text


def test_a_missing_recoveries_journal_is_an_empty_read(helper_client: TestClient) -> None:
    response = helper_client.get("/api/v1/operations/recoveries")

    assert response.status_code == 200
    assert response.json() == {"recoveries": [], "unreadable": False}


def test_an_unreadable_recoveries_journal_is_declared_not_hidden(
    helper_client: TestClient, helper_console: Console
) -> None:
    """Un journal ilegible no se publica como «no hubo recuperaciones»."""
    _recovery_journal(helper_console).write_text("{ no es json", encoding="utf-8")

    response = helper_client.get("/api/v1/operations/recoveries")

    assert response.status_code == 200, response.text
    assert response.json() == {"recoveries": [], "unreadable": True}


def test_recoveries_and_confirmation_reads_never_touch_the_journal(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    helper_console: Console,
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.requests.clear()
    before = _journal_files(helper_console)

    assert helper_client.get("/api/v1/operations/recoveries").status_code == 200
    assert helper_client.get(f"/api/v1/confirmations/{confirmation['id']}").status_code == 200

    assert _journal_files(helper_console) == before
    assert helper.requests == [], "una lectura del journal no consulta al helper"


# --- CC-02: estado de una confirmación emitida ----------------------------------------


def test_a_confirmation_read_publishes_expiry_without_the_token(
    helper_client: TestClient,
    helper_headers: dict[str, str],
    helper: FakeHelper,
    helper_console: Console,
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.requests.clear()

    response = helper_client.get(f"/api/v1/confirmations/{confirmation['id']}")

    assert response.status_code == 200, response.text
    body = response.json()["confirmation"]
    assert body["id"] == confirmation["id"]
    assert body["state"] == "open"
    assert body["expired"] is False
    assert body["consumed"] is False
    assert body["expires_in"] > 0
    assert "request" not in body
    assert "token" not in response.text.lower()
    assert "request_id" not in body
    assert helper.requests == [], "leer una confirmación no consulta al helper"

    # No la consumió: confirmar después sigue enviando exactamente una petición.
    assert _confirm(helper_client, helper_headers, confirmation["id"]).status_code == 200
    assert len(helper.mutations()) == 1


def test_a_confirmation_read_reports_expiry_without_transitioning_the_state(
    helper_client: TestClient, helper_headers: dict[str, str], helper_console: Console
) -> None:
    """Preguntar «¿caducó?» no cambia el estado guardado ni la respuesta siguiente."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    path = _confirmation_file(helper_console, confirmation["id"])
    path.write_text(json.dumps({**json.loads(path.read_text()), "expires_at": 0}), encoding="utf-8")

    first = helper_client.get(f"/api/v1/confirmations/{confirmation['id']}").json()
    second = helper_client.get(f"/api/v1/confirmations/{confirmation['id']}").json()

    assert first["confirmation"]["expired"] is True
    assert first["confirmation"]["expires_in"] == 0
    assert second["confirmation"] == first["confirmation"]
    assert json.loads(path.read_text())["state"] == "open", "la lectura no transiciona el estado"
    assert _confirm(helper_client, helper_headers, confirmation["id"]).status_code == 409
    assert json.loads(path.read_text())["state"] == "expired"


def test_a_consumed_confirmation_reads_as_consumed(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    _confirm(helper_client, helper_headers, confirmation["id"])

    body = helper_client.get(f"/api/v1/confirmations/{confirmation['id']}").json()["confirmation"]

    assert body["state"] == "consumed"
    assert body["consumed"] is True


def test_an_unknown_or_malformed_confirmation_read_is_a_contract_error(
    helper_client: TestClient,
) -> None:
    missing = helper_client.get("/api/v1/confirmations/" + "0" * 20)
    malformed = helper_client.get("/api/v1/confirmations/../../etc/passwd")

    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "confirmation_missing"
    assert malformed.status_code in {404, 422}
    assert malformed.json()["error"]["code"] in {"not_found", "validation_failed"}


def _raise_if_failed(future) -> None:
    """Si el envío en curso murió, su motivo real en vez de «no llegó a empezar»."""
    if future.done() and future.exception() is not None:
        raise future.exception()


def test_a_confirmation_read_during_a_concurrent_confirm_sees_one_consistent_state(
    helper_client: TestClient,
    helper_client_factory,
    helper_headers: dict[str, str],
    helper: FakeHelper,
) -> None:
    """La lectura no interfiere con el envío en curso ni duplica la operación."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    gate = threading.Event()
    helper.gate = gate

    with ThreadPoolExecutor(max_workers=2) as pool:
        sending = pool.submit(
            helper_client_factory().post,
            "/api/v1/enforcement/confirm",
            json={"confirmation_id": confirmation["id"]},
            headers=helper_headers,
        )
        deadline = time.monotonic() + 5
        while not helper.executed and time.monotonic() < deadline:
            _raise_if_failed(sending)
            time.sleep(0.01)
        assert helper.executed, "el envío no llegó a empezar"
        reading = helper_client.get(f"/api/v1/confirmations/{confirmation['id']}")
        gate.set()
        sent = sending.result(timeout=10)

    assert reading.status_code == 200, reading.text
    assert reading.json()["confirmation"]["consumed"] is True
    assert sent.status_code == 200, sent.text
    assert len(helper.mutations()) == 1


# --- reenvío imposible con otro identificador -----------------------------------------


def test_resolving_an_operation_under_another_id_cannot_resend_it(
    helper_client: TestClient, helper_headers: dict[str, str], helper: FakeHelper
) -> None:
    """El reenvío usa la petición persistida: no se puede pedir con otra identidad."""
    _refresh(helper_client, helper_headers)
    confirmation = _prepare(helper_client, helper_headers)
    helper.lost = True
    lost = _confirm(helper_client, helper_headers, confirmation["id"]).json()["operation"]
    before = len(helper.mutations())

    other = helper_client.post(
        "/api/v1/operations/" + "f" * 20 + "/resolve", headers=helper_headers
    )

    assert other.status_code == 404
    assert other.json()["error"]["code"] == "not_found"
    assert len(helper.mutations()) == before, "un id ajeno no reenvía nada"
    assert [
        item["id"] for item in helper_client.get("/api/v1/operations").json()["operations"]
    ] == [lost["id"]]


# --- forma del estado publicada (frontera cliente/servidor) ---------------------------


class _RichStatusHelper(FakeHelper):
    """Doble que declara revisión efectiva y una recuperación bloqueante reales."""

    def call(self, request: dict) -> dict:
        if request["op"] != "status":
            return super().call(request)
        self.requests.append(request)
        return {
            "ok": True,
            "helper_version": "0123456789abcdef",
            "scope_verified": True,
            "namespace": {"not_host": True, "scope_id": "net:[7]"},
            "kernel_consistent": True,
            "current": {
                "token": {"epoch": "e3", "generation": 7},
                "generation": 7,
                "recovery": {"code": "netns_changed", "detail": "detalle del helper con rutas"},
                "pending": None,
                "effective": {"revision": "r0001", "digest": "a" * 16},
                "history": [],
            },
        }


#: Claves cuyo valor deriva del código o del almacén demo: no son forma y cambian con cualquier
#: edición, así que se neutralizan (la clave y su tipo siguen comparándose).
DERIVED_KEYS = frozenset({"store_digest"})

#: ``detail`` de la comprobación de versión: huellas del paquete desplegado y del checkout.
CHECKOUT_DETAIL = re.compile(r"^helper [0-9a-f]+ / checkout [0-9a-f]+$")


def _normalised_status(body: dict) -> dict:
    """Quita lo que cambia entre ejecuciones o con una edición del código, no la forma."""

    def walk(value, key: str = ""):
        if isinstance(value, dict):
            walked = {name: walk(item, name) for name, item in value.items()}
            if "pid" in walked and "starttime" in walked:
                walked["pid"], walked["starttime"] = 4242, 12345
            if isinstance(walked.get("at"), str) and walked["at"].endswith("Z"):
                walked["at"] = "2026-01-01T00:00:00Z"
            return walked
        if isinstance(value, list):
            return [walk(item, key) for item in value]
        if isinstance(value, str) and (key in DERIVED_KEYS or CHECKOUT_DETAIL.match(value)):
            return "—"
        return value

    return walk(body)


def test_the_published_status_shape_matches_the_frontend_fixture(
    api_settings, tmp_path: Path
) -> None:
    """El cliente lee la forma publicada; si el servidor la cambia, esta prueba lo dice.

    La instantánea `frontend/tests/fixtures/enforcement-status.json` es el cuerpo real de
    ``GET /enforcement/status`` con revisión efectiva y recuperación declaradas, y la consume
    ``frontend/tests/status-shape.test.ts``. Se compara la forma completa para que ningún campo
    del cliente (`namespace`, `effective`, `recovery`, `correlation.effective`) pueda quedarse
    en «—» sin que algo falle; los valores derivados de la fuente (pid, instante, huellas del
    paquete y digest del almacén) se neutralizan en ambos lados, así que editar
    ``src/aigate/enforcement/**`` o las reglas demo no invalida la instantánea.
    """
    from aigate.enforcement import demo

    helper = _RichStatusHelper()
    config = ConsoleConfig(
        root=Path(__file__).resolve().parents[2],
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )
    from aigate.enforcement.client import agent_process

    process = agent_process(__import__("os").getpid())
    config.run_dir.mkdir(parents=True, exist_ok=True)
    (config.run_dir / "agent.json").write_text(
        json.dumps({"pid": process["pid"], "starttime": process["starttime"]}), encoding="utf-8"
    )
    console = Console(config, helper)
    console.store.save_rules(
        demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None
    )
    client = TestClient(create_app(api_settings, console=console), base_url=LOCAL)
    session = client.get("/api/v1/session").json()
    headers = {
        "origin": LOCAL,
        "x-aigate-csrf": session["csrf_token"],
        "cookie": f"{session['session_cookie']}={client.cookies.get(session['session_cookie'])}",
    }
    assert client.post("/api/v1/enforcement/status/refresh", headers=headers).status_code == 200

    body = client.get("/api/v1/enforcement/status").json()

    fixture = (
        Path(__file__).resolve().parents[2] / "frontend/tests/fixtures/enforcement-status.json"
    )
    assert fixture.is_file(), "falta la instantánea que consume el cliente"
    snapshot = json.loads(fixture.read_text(encoding="utf-8"))
    assert _normalised_status(body) == _normalised_status(snapshot), (
        "la forma publicada cambió: regenera frontend/tests/fixtures/enforcement-status.json "
        "y ajusta src/api/enforcement.ts"
    )


def test_recovery_codes_are_published_with_a_curated_message(api_settings, tmp_path: Path) -> None:
    """Las recuperaciones del helper tienen código y mensaje curados, nunca el detalle crudo."""
    from aigate.enforcement import demo

    for code in ("netns_changed", "legacy_unbound", "foreign_table", "restore_unverified"):
        assert code in STATUS_REASONS, code

    helper = _RichStatusHelper()
    config = ConsoleConfig(
        root=Path(__file__).resolve().parents[2],
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )
    from aigate.enforcement.client import agent_process

    process = agent_process(__import__("os").getpid())
    config.run_dir.mkdir(parents=True, exist_ok=True)
    (config.run_dir / "agent.json").write_text(
        json.dumps({"pid": process["pid"], "starttime": process["starttime"]}), encoding="utf-8"
    )
    console = Console(config, helper)
    console.store.save_rules(
        demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None
    )
    client = TestClient(create_app(api_settings, console=console), base_url=LOCAL)
    session = client.get("/api/v1/session").json()
    headers = {
        "origin": LOCAL,
        "x-aigate-csrf": session["csrf_token"],
        "cookie": f"{session['session_cookie']}={client.cookies.get(session['session_cookie'])}",
    }
    assert client.post("/api/v1/enforcement/status/refresh", headers=headers).status_code == 200

    response = client.get("/api/v1/enforcement/status")

    recovery = response.json()["record"]["response"]["recovery"]
    assert recovery["code"] == "netns_changed"
    assert recovery["message"] == STATUS_REASONS["netns_changed"]
    assert "detalle del helper" not in response.text
    assert str(config.console_dir) not in response.text

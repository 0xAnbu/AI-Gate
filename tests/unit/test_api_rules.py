"""Contrato de reglas: garantías del backend, conflictos y reconocimientos obligatorios."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.security import ApiSettings
from aigate.application.services.rules import EMPTY_SELECTOR_CODE, RuleService
from aigate.policy.rules import RuleValidationError
from aigate.policy.store import PolicyStore

LOCAL = "http://127.0.0.1:8501"


def rule(**overrides) -> dict:
    payload = {
        "id": "r-web",
        "kind": "blacklist",
        "action": "BLOCK",
        "priority": 100,
        "enabled": True,
        "reason": "bloqueo de prueba",
        "scope": "agent:lab-agent",
        "match": {"dst_net": ["10.203.7.1/32"], "protocol": ["tcp"]},
    }
    payload.update(overrides)
    return payload


@pytest.fixture()
def store(tmp_path: Path) -> PolicyStore:
    store = PolicyStore(tmp_path / "policy")
    store.init()
    return store


@pytest.fixture()
def service(store: PolicyStore) -> RuleService:
    return RuleService(store)


@pytest.fixture()
def client(store: PolicyStore) -> TestClient:
    settings = ApiSettings.local()
    app = create_app(settings, store=store)
    test_client = TestClient(app, base_url=LOCAL)
    session = test_client.get("/api/v1/session")
    token = session.json()["csrf_token"]
    test_client.headers.update({"origin": LOCAL, "x-aigate-csrf": token})
    return test_client


def test_schema_publishes_the_domain_contract(client: TestClient) -> None:
    body = client.get("/api/v1/rules/schema").json()

    assert body["actions"] == ["ALLOW", "ALERT", "BLOCK", "REVIEW"]
    assert body["allowed_actions"]["ml"] == ["ALERT", "REVIEW"]
    assert "tcp" in body["protocols"]
    assert body["empty_selector_code"] == EMPTY_SELECTOR_CODE
    assert body["selector_table"], "la tabla de límites de selectores es parte del contrato"


def test_create_rule_lands_in_the_draft_without_network_effect(client: TestClient) -> None:
    response = client.post("/api/v1/rules", json=rule())

    assert response.status_code == 201
    body = response.json()
    assert body["rule_id"] == "r-web"
    assert [item["id"] for item in body["draft"]["rules"]] == ["r-web"]
    healthy = client.get("/api/v1/enforcement/status")
    assert healthy.status_code in {200, 404}  # crear reglas no toca el helper


def test_empty_selector_requires_explicit_acknowledgement(client: TestClient) -> None:
    payload = rule(id="r-all", match={})

    response = client.post("/api/v1/rules", json=payload)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "rule_invalid"
    assert EMPTY_SELECTOR_CODE in error["fields"]["r-all.match"]

    accepted = client.post(
        "/api/v1/rules",
        params={"acknowledge_empty_selector": "true"},
        json=payload,
    )
    assert accepted.status_code == 201


def test_invalid_field_is_reported_with_its_name(client: TestClient) -> None:
    response = client.post("/api/v1/rules", json=rule(priority="alta"))

    assert response.status_code == 422
    fields = response.json()["error"]["fields"]
    assert any("priority" in key for key in fields)


def test_stale_version_is_a_conflict_not_an_overwrite(client: TestClient) -> None:
    created = client.post("/api/v1/rules", json=rule()).json()
    version = created["draft"]["version"]

    first = client.put(
        "/api/v1/rules/r-web", params={"expected_version": version}, json=rule(reason="uno")
    )
    assert first.status_code == 200

    stale = client.put(
        "/api/v1/rules/r-web", params={"expected_version": version}, json=rule(reason="dos")
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "revision_conflict"


def test_body_id_must_match_the_path(client: TestClient) -> None:
    client.post("/api/v1/rules", json=rule())

    response = client.put("/api/v1/rules/otro", json=rule())

    assert response.status_code == 422
    assert any(key.endswith(".id") or key == "id" for key in response.json()["error"]["fields"])


def test_enable_and_delete_round_trip(client: TestClient) -> None:
    client.post("/api/v1/rules", json=rule())

    disabled = client.post("/api/v1/rules/r-web/enabled", json={"enabled": False})
    assert disabled.status_code == 200
    assert disabled.json()["draft"]["rules"][0]["enabled"] is False

    deleted = client.delete("/api/v1/rules/r-web")
    assert deleted.status_code == 200
    assert deleted.json()["draft"]["rules"] == []


def test_validate_endpoint_does_not_touch_the_store(client: TestClient) -> None:
    before = client.get("/api/v1/rules/draft").json()

    response = client.post("/api/v1/rules/validate", json=[rule(match={})])

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert client.get("/api/v1/rules/draft").json() == before


def test_save_revision_then_restore(client: TestClient) -> None:
    client.post("/api/v1/rules", json=rule())

    saved = client.post("/api/v1/revisions", json={"message": "primera"})
    assert saved.status_code == 201
    revision_id = saved.json()["revision"]["id"]
    assert saved.json()["created"] is True

    second = client.post("/api/v1/revisions", json={"message": "sin cambios"})
    assert second.status_code == 201
    assert second.json()["created"] is False

    history = client.get("/api/v1/revisions").json()
    assert [item["id"] for item in history] == [revision_id]

    restored = client.post(f"/api/v1/revisions/{revision_id}/restore", json={})
    assert restored.status_code == 201


def test_diff_between_revisions_is_computed_in_the_backend(client: TestClient) -> None:
    client.post("/api/v1/rules", json=rule())
    first = client.post("/api/v1/revisions", json={"message": "uno"}).json()["revision"]["id"]
    client.post("/api/v1/rules", json=rule(id="r-otra"))
    second = client.post("/api/v1/revisions", json={"message": "dos"}).json()["revision"]["id"]

    response = client.get("/api/v1/revisions/diff", params={"old": first, "new": second})

    assert response.status_code == 200
    assert response.json()


def test_service_requires_acknowledgement_before_the_store(service: RuleService) -> None:
    with pytest.raises(RuleValidationError) as error:
        service.create(rule(id="r-all", match={}))

    assert any(issue.code == EMPTY_SELECTOR_CODE for issue in error.value.issues)
    assert service.draft()["rules"] == []


def test_mutations_require_session_and_origin(client: TestClient) -> None:
    bare = TestClient(client.app, base_url=LOCAL)

    response = bare.post("/api/v1/rules", json=rule())

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"

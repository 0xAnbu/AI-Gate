"""Reglas y revisiones por HTTP: las garantías del servicio, ejercitadas directas.

Cada prueba habla con ``create_app()`` por HTTP real —sin atajos por dentro— y
comprueba dos cosas a la vez: que el caso de uso del que ya responde la consola se
alcanza igual desde la API, y que la API **no** añade ni pierde garantías por el
camino (precondiciones del borrador, revisión vigente esperada, conflictos de
concurrencia, y lecturas que no escriben).
"""

from __future__ import annotations

import os
from pathlib import Path

from fastapi.testclient import TestClient

from aigate.api.app import MAX_BODY_BYTES
from aigate.application.facade import Console


def _template(client: TestClient) -> dict:
    """Regla válida del borrador vigente: el contrato de la regla lo define el dominio."""
    return dict(client.get("/api/v1/rules/draft").json()["rules"][0])


def _store_snapshot(config) -> dict[str, tuple[int, int]]:
    """Ficheros del almacén con su tamaño y mtime: una lectura no puede cambiarlos."""
    root = Path(config.store_dir)
    return {
        str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _journal_snapshot(config) -> dict[str, tuple[int, int]]:
    root = Path(config.console_dir)
    return {
        str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


# --- esquema y borrador ---------------------------------------------------------------


def test_schema_publishes_the_editor_contract(api_client: TestClient) -> None:
    """El editor no inventa lo que puede ofrecer: lo pregunta."""
    body = api_client.get("/api/v1/rules/schema").json()

    assert body["kinds"] and body["actions"] and body["selector_table"]
    assert body["requires_empty_selector_ack"] is True
    assert body["empty_selector_code"] == "no_selectors"
    assert body["allowed_actions"]["whitelist"] == ["ALLOW"]


def test_draft_publishes_the_head_the_client_must_declare(api_client: TestClient) -> None:
    body = api_client.get("/api/v1/rules/draft").json()

    assert body["head"] == "r0001"
    assert body["base"] == "r0001"
    assert isinstance(body["version"], int)
    assert body["rules"]


# --- mutaciones del borrador ----------------------------------------------------------


def test_create_rule_changes_the_draft_and_never_the_published_revision(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    rule = {**_template(api_client), "id": "bl-api-new", "priority": 55}

    response = api_client.post("/api/v1/rules", json=rule, headers=api_headers)

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["rule_id"] == "bl-api-new"
    assert "bl-api-new" in {item["id"] for item in body["draft"]["rules"]}
    assert body["draft"]["head"] == "r0001", "el borrador no publica nada por su cuenta"
    assert api_console.store.head() == "r0001"
    assert api_console.store.revision("r0001").rules


def test_a_rule_without_selectors_needs_an_explicit_acknowledgement(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Cubrir todo el ámbito es legítimo, pero no silencioso: código y campo estables."""
    wildcard = {**_template(api_client), "id": "all-host", "match": {}}

    refused = api_client.post("/api/v1/rules", json=wildcard, headers=api_headers)

    assert refused.status_code == 422
    error = refused.json()["error"]
    assert error["code"] == "rule_invalid"
    assert "no_selectors" in error["fields"]["all-host.match"]

    accepted = api_client.post(
        "/api/v1/rules",
        json=wildcard,
        params={"acknowledge_empty_selector": True},
        headers=api_headers,
    )

    assert accepted.status_code == 201, accepted.text
    assert "all-host" in {item["id"] for item in accepted.json()["draft"]["rules"]}


def test_a_stale_expected_version_is_a_conflict(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/rules",
        json={**_template(api_client), "id": "bl-race"},
        params={"expected_version": 999},
        headers=api_headers,
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "revision_conflict"
    assert "999" in response.json()["error"]["message"]


def test_update_requires_the_body_id_to_match_the_path(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    template = _template(api_client)
    response = api_client.put(
        "/api/v1/rules/otro-id", json={**template, "id": template["id"]}, headers=api_headers
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "rule_invalid"
    assert "otro-id.id" in response.json()["error"]["fields"]


def test_flag_and_delete_round_trip(api_client: TestClient, api_headers: dict[str, str]) -> None:
    template = _template(api_client)
    created = api_client.post(
        "/api/v1/rules", json={**template, "id": "bl-round"}, headers=api_headers
    )
    assert created.status_code == 201

    flagged = api_client.post(
        "/api/v1/rules/bl-round/enabled", json={"enabled": False}, headers=api_headers
    )
    assert flagged.status_code == 200, flagged.text
    rule = next(item for item in flagged.json()["draft"]["rules"] if item["id"] == "bl-round")
    assert rule["enabled"] is False

    removed = api_client.delete("/api/v1/rules/bl-round", headers=api_headers)
    assert removed.status_code == 200
    assert "bl-round" not in {item["id"] for item in removed.json()["draft"]["rules"]}


def test_import_replaces_the_whole_draft(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    template = _template(api_client)

    response = api_client.post(
        "/api/v1/rules/import", json={"rules": [template]}, headers=api_headers
    )

    assert response.status_code == 200, response.text
    assert [item["id"] for item in response.json()["draft"]["rules"]] == [template["id"]]


def test_validate_reports_fields_and_does_not_touch_the_store(
    api_client: TestClient, api_headers: dict[str, str], api_config
) -> None:
    before = _store_snapshot(api_config)
    template = _template(api_client)

    broken = api_client.post(
        "/api/v1/rules/validate",
        json=[{**template, "id": "x", "action": "NOPE"}],
        headers=api_headers,
    )
    valid = api_client.post("/api/v1/rules/validate", json=[template], headers=api_headers)

    assert broken.status_code == 200
    assert broken.json()["ok"] is False
    assert broken.json()["errors"][0]["field"] == "action"
    assert broken.json()["errors"][0]["code"] == "invalid_action"
    assert valid.status_code == 200 and valid.json()["ok"] is True
    assert _store_snapshot(api_config) == before, "validar no escribe en el almacén"


# --- revisiones -----------------------------------------------------------------------


def test_save_requires_the_head_you_saw(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Guardar sin declarar lo visto es un error de contrato, no un guardado a ciegas."""
    response = api_client.post(
        "/api/v1/revisions", json={"message": "sin head"}, headers=api_headers
    )

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_failed"
    assert "expected_head" in error["fields"]


def test_save_with_an_older_head_is_a_conflict(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    response = api_client.post(
        "/api/v1/revisions", json={"message": "carrera", "expected_head": None}, headers=api_headers
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "revision_conflict"
    assert api_console.store.head() == "r0001"


def test_save_publishes_a_revision_and_never_applies_it(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    template = _template(api_client)
    api_client.post("/api/v1/rules", json={**template, "id": "bl-saved"}, headers=api_headers)

    response = api_client.post(
        "/api/v1/revisions",
        json={"message": "con la regla nueva", "expected_head": "r0001"},
        headers=api_headers,
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["created"] is True
    assert body["revision"]["id"] == "r0002"
    assert body["revision"]["parent"] == "r0001"
    assert body["revision"]["message"] == "con la regla nueva"
    assert api_console.store.status()["effective_state"] == "not_applied"


def test_saving_an_identical_draft_does_not_create_a_revision(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    response = api_client.post(
        "/api/v1/revisions",
        json={"message": "igual", "expected_head": "r0001"},
        headers=api_headers,
    )

    assert response.status_code == 201
    assert response.json()["created"] is False
    assert response.json()["revision"]["id"] == "r0001"
    assert len(api_console.store.history()) == 1


def test_revisions_are_listed_newest_first_with_their_status(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    template = _template(api_client)
    api_client.post("/api/v1/rules", json={**template, "id": "bl-history"}, headers=api_headers)
    api_client.post(
        "/api/v1/revisions",
        json={"expected_head": "r0001", "message": "segunda"},
        headers=api_headers,
    )

    body = api_client.get("/api/v1/revisions").json()

    assert [item["id"] for item in body] == ["r0002", "r0001"]
    assert body[0]["is_head"] is True and body[1]["is_head"] is False
    assert body[1]["parent"] is None


def test_restore_brings_the_old_rules_back_into_the_draft(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    template = _template(api_client)
    api_client.post("/api/v1/rules", json={**template, "id": "bl-to-drop"}, headers=api_headers)
    saved = api_client.post(
        "/api/v1/revisions",
        json={"expected_head": "r0001", "message": "segunda"},
        headers=api_headers,
    ).json()["revision"]
    assert "bl-to-drop" in {item["id"] for item in api_console.store.draft()["rules"]}

    restored = api_client.post(
        "/api/v1/revisions/r0001/restore",
        json={"expected_head": "r0002", "message": "vuelve a r0001"},
        headers=api_headers,
    )

    assert restored.status_code == 201, restored.text
    revision = restored.json()["revision"]
    assert revision["id"] == "r0003"
    assert revision["restored_from"] == "r0001"
    assert revision["parent"] == saved["id"]
    assert "bl-to-drop" not in {item["id"] for item in api_console.store.draft()["rules"]}
    assert api_console.store.status()["effective_state"] == "not_applied"


def test_restore_of_an_unknown_revision_is_a_clean_404(
    api_client: TestClient, api_headers: dict[str, str], api_config
) -> None:
    response = api_client.post(
        "/api/v1/revisions/r9999/restore", json={"expected_head": "r0001"}, headers=api_headers
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
    assert str(api_config.store_dir) not in response.text


def test_diff_compares_two_references(api_client: TestClient, api_headers: dict[str, str]) -> None:
    template = _template(api_client)
    api_client.post("/api/v1/rules", json={**template, "id": "bl-diffed"}, headers=api_headers)

    response = api_client.get("/api/v1/revisions/diff", params={"old": "head", "new": "draft"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["from"] == "head" and body["to"] == "draft"
    assert "bl-diffed" in {item["id"] for item in body["added"]}


# --- admisión, entradas hostiles y lecturas -------------------------------------------


def test_rule_mutations_require_the_local_session(api_client: TestClient) -> None:
    for method, path, body in (
        ("post", "/api/v1/rules", {"id": "x"}),
        ("put", "/api/v1/rules/x", {"id": "x"}),
        ("delete", "/api/v1/rules/x", None),
        ("post", "/api/v1/revisions", {"message": "x"}),
        ("post", "/api/v1/rules/import", {"rules": []}),
    ):
        response = (
            getattr(api_client, method)(path, json=body)
            if body
            else getattr(api_client, method)(path)
        )
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] == "origin_not_allowed"


def test_labels_are_returned_as_data_not_markup(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Ni se escapa ni se interpreta: el texto del operador vuelve tal cual, en JSON."""
    hostile = "bloquea <script>alert('x')</script> a los «hosts» ñandú 🐢 \\o/"
    template = _template(api_client)

    created = api_client.post(
        "/api/v1/rules",
        json={**template, "id": "bl-unicode", "reason": hostile},
        headers=api_headers,
    )

    assert created.status_code == 201, created.text
    assert created.headers["content-type"].startswith("application/json")
    rule = next(item for item in created.json()["draft"]["rules"] if item["id"] == "bl-unicode")
    assert rule["reason"] == hostile


def test_unreadable_ids_are_refused_without_touching_the_filesystem(
    api_client: TestClient, api_headers: dict[str, str], api_config
) -> None:
    """Un id con recorrido de directorios no se convierte en una ruta del servidor."""
    reads = [
        api_client.get("/api/v1/revisions/r0001%2F..%2F..%2Fstate"),
        api_client.get("/api/v1/revisions/..%2F..%2Fstate"),
        api_client.get("/api/v1/revisions/../../../etc/passwd"),
    ]
    mutation = api_client.post(
        "/api/v1/revisions/..%2F..%2Fstate/restore",
        json={"expected_head": "r0001"},
        headers=api_headers,
    )

    for response in (*reads, mutation):
        assert response.status_code in {404, 405, 503}, response.status_code
        assert "Traceback" not in response.text
        assert str(api_config.store_dir) not in response.text
        assert "/etc/passwd" not in response.text


def test_reads_never_write_to_the_store_or_the_journal(api_client: TestClient, api_config) -> None:
    paths = (
        "/api/v1/rules/schema",
        "/api/v1/rules/draft",
        "/api/v1/revisions",
        "/api/v1/revisions/r0001",
        "/api/v1/revisions/diff?old=r0001&new=draft",
    )
    before = (_store_snapshot(api_config), _journal_snapshot(api_config))

    for path in paths:
        assert api_client.get(path).status_code == 200, path

    after = (_store_snapshot(api_config), _journal_snapshot(api_config))
    assert after == before, "una lectura no puede escribir ni sellar el almacén"


def test_error_bodies_stay_inside_the_contract(
    api_client: TestClient, api_headers: dict[str, str], api_config
) -> None:
    """Todo fallo: ``code`` + ``message``, sin traza ni rutas del servidor."""
    failures = [
        api_client.post("/api/v1/rules", json={"id": ""}, headers=api_headers),
        api_client.post("/api/v1/rules", json=[], headers=api_headers),
        api_client.put("/api/v1/rules/x", json={}, headers=api_headers),
        api_client.post("/api/v1/rules/x/enabled", json={}, headers=api_headers),
        api_client.post(
            "/api/v1/revisions",
            json={"message": "x", "expected_head": "r9999"},
            headers=api_headers,
        ),
        api_client.get("/api/v1/revisions/r9999"),
        api_client.get("/api/v1/revisions/diff", params={"old": "r9999", "new": "head"}),
    ]

    for response in failures:
        assert response.status_code >= 400, response.text
        body = response.json()["error"]
        assert body["code"] and body["message"]
        assert "Traceback" not in response.text
        assert str(api_config.store_dir) not in response.text
        assert str(Path(os.sep)) != body["message"]


def test_a_wrong_content_type_is_a_contract_error(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/rules",
        content=b"id=bl-x",
        headers={**api_headers, "content-type": "application/x-www-form-urlencoded"},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_failed"


def test_an_oversized_body_is_refused_before_it_is_parsed(
    api_client: TestClient, api_headers: dict[str, str], api_config
) -> None:
    """Un cuerpo absurdo no se procesa: se corta con un 413 estable."""
    before = _store_snapshot(api_config)
    payload = {**_template(api_client), "id": "bl-huge", "reason": "x" * 7_000_000}

    response = api_client.post("/api/v1/rules", json=payload, headers=api_headers)

    assert response.status_code == 413
    error = response.json()["error"]
    assert error["code"] == "payload_too_large"
    assert error["details"]["max_bytes"] == str(MAX_BODY_BYTES)
    assert _store_snapshot(api_config) == before, "no se llegó a escribir nada"

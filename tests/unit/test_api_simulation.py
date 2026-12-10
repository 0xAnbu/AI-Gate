"""Simulación del borrador por HTTP: impacto, plan y la identidad del cálculo.

El resultado de SIMULATE solo vale para la base, el borrador, la fuente y el modelo
con los que se calculó. La API publica esa identidad como ``key``: si el borrador o
la fuente cambian, la clave cambia y la consola puede marcar el resultado como
obsoleto en lugar de presentarlo como vigente. Simular no aplica, no publica y no
habla con el helper.
"""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from aigate.application.facade import Console

FIXTURE = "fixture:events-lab-e7.json"


def _simulate(client: TestClient, headers: dict[str, str], **body) -> dict:
    response = client.post("/api/v1/simulation", json=body, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _store_snapshot(console: Console) -> dict[str, tuple[int, int]]:
    root = Path(console.cfg.store_dir)
    return {
        str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def test_simulating_without_a_source_returns_only_the_plan(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Sin datos no se inventa impacto empírico; el plan del borrador sí se publica."""
    body = _simulate(api_client, api_headers)

    assert body["impact"] is None
    assert body["plan"]
    assert body["validation"]["ok"] is True
    assert body["key"]["source"] is None
    assert body["key"]["candidate"]["ref"] == "draft"


def test_simulating_over_a_source_measures_impact_with_its_identity(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    body = _simulate(api_client, api_headers, source_id=FIXTURE)

    assert body["impact"] is not None
    assert body["key"]["source"], "la clave identifica la fuente concreta que se usó"
    assert body["key"]["base"]["ref"] == "r0001"
    assert body["key"]["candidate"]["ref"] == "draft"
    # La clave describe lo que el motor consultó: sin modelo declarado, ninguno. El bundle de la
    # columna «Prob. IA (ML)» no altera el impacto, así que su identidad va en `ml_probability`.
    assert body["key"]["model"] is None, "el motor no consultó ningún modelo"
    assert body["ml_probability"]["model"].endswith("flow-classifier")


def test_the_key_changes_when_the_draft_changes(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """La clave es la que permite marcar un resultado como obsoleto, no un adorno."""
    before = _simulate(api_client, api_headers, source_id=FIXTURE)
    template = dict(api_client.get("/api/v1/rules/draft").json()["rules"][0])
    api_client.post("/api/v1/rules", json={**template, "id": "bl-key"}, headers=api_headers)

    after = _simulate(api_client, api_headers, source_id=FIXTURE)

    assert before["key"]["candidate"] != after["key"]["candidate"]
    assert before["key"]["source"] == after["key"]["source"]


def test_simulating_writes_nothing_and_calls_nobody(
    api_client: TestClient,
    api_headers: dict[str, str],
    api_console: Console,
) -> None:
    """Simular es leer: ni publica revisión, ni aplica, ni consulta al helper."""
    store_before = _store_snapshot(api_console)
    head = api_console.store.head()

    _simulate(api_client, api_headers, source_id=FIXTURE)

    assert _store_snapshot(api_console) == store_before
    assert api_console.store.head() == head
    assert api_console.store.status()["effective_state"] == "not_applied"
    assert api_console.journal.operations() == []
    assert api_console.journal.evidences() == []


def test_an_unpublished_source_is_explicit(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/simulation", json={"source_id": "upload:no-existe.json"}, headers=api_headers
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "source_unavailable"


def test_an_unknown_base_is_reported_as_a_store_error(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post("/api/v1/simulation", json={"base": "r9999"}, headers=api_headers)

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "store_error"
    assert "r9999" in response.json()["error"]["message"]


def test_simulation_requires_the_local_session(api_client: TestClient) -> None:
    response = api_client.post("/api/v1/simulation", json={})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"

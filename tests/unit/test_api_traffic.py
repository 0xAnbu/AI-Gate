"""Tráfico por HTTP: MONITOR, evidencias y replay sobre la selección del operador.

Lo que se prueba aquí es el contrato de la corrección REG21: las lecturas derivadas
de MONITOR respetan la fuente, la revisión, el manifiesto y el modelo que eligió el
operador, y exigen la huella del cálculo previo. Una fuente ausente o unos datos que
cambiaron dan un error explícito —nunca un recálculo silencioso con otros parámetros—.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.routes import traffic as routes
from aigate.application.facade import Console
from aigate.application.services.sources import UPLOAD_MAX_BYTES

FIXTURE = "fixture:events-lab-e7.json"
ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture()
def monitor_calls(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, object]]:
    """Registra cada MONITOR real (ref, modelo) sin dejar de ejecutarlo."""
    calls: list[tuple[str, object]] = []
    real = routes.monitor

    def counted(store, ref, loaded, model, **kwargs):
        calls.append((ref, model))
        return real(store, ref, loaded, model, **kwargs)

    monkeypatch.setattr(routes, "monitor", counted)
    return calls


def _monitor(client: TestClient, headers: dict[str, str], **body) -> dict:
    response = client.post(
        "/api/v1/traffic/monitor", json={"source_id": FIXTURE, **body}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_sources_are_published_without_system_paths(api_client: TestClient) -> None:
    body = api_client.get("/api/v1/sources").json()

    ids = [item["id"] for item in body]
    assert FIXTURE in ids
    for item in body:
        assert str(ROOT) not in item["label"] + item["detail"]
        assert item["kind"] in {"fixture", "upload", "replay"}


def test_monitor_returns_decisions_with_their_identity(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    body = _monitor(api_client, api_headers)

    assert body["decisions"]
    assert sum(body["counts"].values()) == len(body["decisions"])
    # La identidad resuelve "head" a la revisión que hay guardada ahora mismo.
    assert body["key"]["ref"]["ref"].startswith("r")
    assert body["key"]["ref"]["digest"]
    assert body["key"]["source"]
    assert body["facets"]["category"]


def test_monitor_of_an_unknown_source_is_explicit(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/traffic/monitor",
        json={"source_id": "fixture:events-no-existe.json"},
        headers=api_headers,
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "source_unavailable"


def test_monitor_requires_the_local_session(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """La puerta de admisión se aplica a la ruta real, no solo al middleware aislado."""
    denied = api_client.post("/api/v1/traffic/monitor", json={"source_id": FIXTURE})
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "origin_not_allowed"

    forged = api_client.post(
        "/api/v1/traffic/monitor",
        json={"source_id": FIXTURE},
        headers={**api_headers, "x-aigate-csrf": "0" * 64},
    )
    assert forged.status_code == 403
    assert forged.json()["error"]["code"] == "csrf_invalid"


def test_evidence_resolves_the_event_by_event_id(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Regresión de la corrección `6ee189f`: la evidencia se busca por ``event_id``."""
    result = _monitor(api_client, api_headers)
    decision = result["decisions"][0]
    query = {
        "source_id": FIXTURE,
        "event_id": decision["event_id"],
        "source_fingerprint": result["key"]["source"],
        "ref_digest": result["key"]["ref"]["digest"],
    }

    response = api_client.get("/api/v1/traffic/evidence", params=query)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["event_id"] == decision["event_id"]
    assert body["classes"]
    assert body["key"] == result["key"]


def test_evidence_honours_the_operator_selection(
    api_client: TestClient, api_headers: dict[str, str], monitor_calls: list
) -> None:
    """El modelo y la revisión son los de la petición, nunca ``use_model=True`` a ciegas."""
    api_client.get(
        "/api/v1/traffic/evidence",
        params={"source_id": FIXTURE, "event_id": "cualquiera"},
    )
    api_client.get(
        "/api/v1/traffic/evidence",
        params={"source_id": FIXTURE, "event_id": "cualquiera", "use_model": "true"},
    )
    api_client.get(
        "/api/v1/traffic/evidence",
        params={"source_id": FIXTURE, "event_id": "cualquiera", "ref": "draft"},
    )

    assert [call[1] for call in monitor_calls] == [None, monitor_calls[1][1], monitor_calls[2][1]]
    # Sin modelo el primer cálculo no pide bundle; con ``use_model=true`` sí.
    assert monitor_calls[0][1] is None
    assert monitor_calls[1][1] is not None
    assert [call[0] for call in monitor_calls] == ["head", "head", "draft"]


def test_derived_reads_reuse_the_monitor_of_the_same_selection(
    api_client: TestClient, api_headers: dict[str, str], monitor_calls: list
) -> None:
    """Dos lecturas con la misma selección y huella no recalculan MONITOR."""
    result = _monitor(api_client, api_headers)
    query = {
        "source_id": FIXTURE,
        "event_id": result["decisions"][0]["event_id"],
        "source_fingerprint": result["key"]["source"],
        "ref_digest": result["key"]["ref"]["digest"],
    }

    first = api_client.get("/api/v1/traffic/evidence", params=query)
    second = api_client.get("/api/v1/traffic/replay", params=query)

    assert (first.status_code, second.status_code) == (200, 200)
    assert len(monitor_calls) == 1  # solo el POST /traffic/monitor


def test_a_stale_source_fingerprint_is_refused(api_client: TestClient, monitor_calls: list) -> None:
    """Datos que cambiaron: 409 explícito y ningún recálculo silencioso."""
    response = api_client.get(
        "/api/v1/traffic/evidence",
        params={
            "source_id": FIXTURE,
            "event_id": "cualquiera",
            "source_fingerprint": "huella-que-ya-no-vale",
        },
    )

    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "stale"
    assert "MONITOR" in error["message"]
    assert error["details"]["source"]
    assert monitor_calls == []


def test_a_stale_revision_digest_is_refused(api_client: TestClient, monitor_calls: list) -> None:
    response = api_client.get(
        "/api/v1/traffic/replay",
        params={"source_id": FIXTURE, "ref_digest": "digest-viejo"},
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "stale"
    assert monitor_calls == []


def test_an_absent_source_is_an_explicit_error_on_derived_reads(
    api_client: TestClient, monitor_calls: list
) -> None:
    for route in ("/api/v1/traffic/evidence", "/api/v1/traffic/replay"):
        response = api_client.get(
            route, params={"source_id": "fixture:events-no-existe.json", "event_id": "x"}
        )
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "source_unavailable"
    assert monitor_calls == []


def test_evidence_of_an_unknown_event_is_not_found(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.get(
        "/api/v1/traffic/evidence",
        params={"source_id": FIXTURE, "event_id": "evento-inexistente"},
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
    assert response.json()["error"]["details"]["event_id"] == "evento-inexistente"


def test_replay_frames_the_selected_source(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/traffic/replay", params={"source_id": FIXTURE})

    assert response.status_code == 200
    body = response.json()
    assert body["position"] == 0.0
    assert body["speed"] == 1.0
    assert body["frame"]["duration"] >= 0
    assert body["visible"]
    assert body["key"]["source"]


def test_replay_honours_the_requested_offset(api_client: TestClient) -> None:
    """El backend decide qué es visible: un desplazamiento mayor revela más eventos."""
    start = api_client.get(
        "/api/v1/traffic/replay", params={"source_id": FIXTURE, "offset": 0}
    ).json()
    later = api_client.get(
        "/api/v1/traffic/replay", params={"source_id": FIXTURE, "offset": 10**6, "speed": 2}
    ).json()

    assert len(later["frame"]["revealed"]) >= len(start["frame"]["revealed"])
    assert later["frame"]["done"] is True
    assert later["speed"] == 2


def test_negative_offsets_are_rejected_as_contract_violations(api_client: TestClient) -> None:
    response = api_client.get("/api/v1/traffic/replay", params={"source_id": FIXTURE, "offset": -1})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_failed"


def test_traffic_reads_never_touch_the_helper(
    api_client: TestClient, api_console: Console, api_headers: dict[str, str]
) -> None:
    _monitor(api_client, api_headers)
    api_client.get("/api/v1/traffic/replay", params={"source_id": FIXTURE})
    api_client.get("/api/v1/traffic/evidence", params={"source_id": FIXTURE, "event_id": "x"})

    assert api_console._transport is None  # type: ignore[attr-defined]


# --- fuentes: subida acotada --------------------------------------------------------


def test_upload_accepts_an_events_file_and_publishes_it(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    data = (ROOT / "fixtures" / "policy" / "events-lab-e7.json").read_bytes()

    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": ("events.json", data, "application/json")},
        headers=api_headers,
    )

    assert response.status_code == 201, response.text
    uploaded = response.json()
    assert uploaded["id"].startswith("upload:")
    assert uploaded["id"] in [item["id"] for item in api_client.get("/api/v1/sources").json()]


def test_upload_over_the_limit_is_rejected_before_storing(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    oversized = b"0" * (UPLOAD_MAX_BYTES + 1)

    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": ("events.json", oversized, "application/json")},
        headers=api_headers,
    )

    assert response.status_code == 413
    error = response.json()["error"]
    assert error["code"] == "validation_failed"
    assert error["details"]["max_bytes"] == str(UPLOAD_MAX_BYTES)


def test_upload_of_a_non_events_file_is_refused_by_the_service(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """El formato lo decide el servicio, no la extensión que declara el navegador."""
    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": ("model.joblib", b"\x80\x04binary", "application/octet-stream")},
        headers=api_headers,
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"


def test_upload_of_malformed_events_is_refused(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/sources/upload",
        files={
            "file": ("events.json", b'[{"event_id": "x", "orig_h": "no-ip"}]', "application/json")
        },
        headers=api_headers,
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"


# --- simulación ---------------------------------------------------------------------


def test_simulation_without_source_returns_the_plan_only(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post("/api/v1/simulation", json={}, headers=api_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["impact"] is None
    assert body["plan"] is not None
    assert body["validation"] is not None
    assert body["key"]["source"] is None


def test_simulation_uses_the_selected_source(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    response = api_client.post(
        "/api/v1/simulation", json={"source_id": FIXTURE}, headers=api_headers
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["impact"] is not None
    assert body["key"]["source"]

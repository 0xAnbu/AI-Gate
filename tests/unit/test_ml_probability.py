"""Probabilidad informativa de la clase ``agent-like``: la inferencia real, ninguna decisión.

La columna «Prob. IA (ML)» se alimenta de :func:`aigate.policy.api.ml_probability`, que reutiliza el
cargador, las validaciones y el esquema de features de la evidencia ML. Estas pruebas fijan el
contrato: el número es el del modelo, el ``N/D`` lleva su motivo real y **ninguna decisión
depende de él** (las reglas siguen viendo el ML que el operador declare).

El bundle es sintético (regresión logística publicada con ``publish_bundle`` real), así que
``load_bundle`` y ``predict`` se ejercen completos sin depender del modelo entrenado del puesto.
"""

from __future__ import annotations

import random
from pathlib import Path

import pandas as pd
import pytest
from sklearn.linear_model import LogisticRegression

from aigate.application.services import simulation, traffic
from aigate.application.services.sources import LoadedSource, Source
from aigate.features import schema as feature_schema
from aigate.models import inference
from aigate.models.train import publish_bundle
from aigate.policy import api
from aigate.policy.events import score_events
from aigate.policy.store import PolicyStore
from tests.unit.test_policy_ml_events import FEATURES, features  # helpers compartidos

MODEL_THRESHOLD = 0.9


def ev(event_id: str, feats: dict | None):
    """Evento con o sin features, construido por el mismo camino que los de producción."""
    from aigate.policy.events import event_from_dict

    data = {
        "event_id": event_id,
        "origin": {"kind": "synthetic", "source": "prueba de la columna ML"},
        "orig_h": "10.203.1.2",
        "resp_h": "198.51.100.20",
        "resp_p": 443,
        "proto": "tcp",
        "direction": "outbound",
        "scope": {"agent": "lab-agent", "provenance": "historical"},
    }
    if feats is not None:
        data["features"] = feats
    return event_from_dict(data)


@pytest.fixture(scope="module")
def bundle(tmp_path_factory):
    """Bundle sintético publicado con ``publish_bundle`` real: el cargador se ejerce completo."""
    rng = random.Random(3)
    rows = [features(rng.uniform(0.1, 50.0), rng.randint(1, 400)) for _ in range(120)]
    frame = pd.DataFrame(rows, columns=list(FEATURES)).astype(feature_schema.DTYPES)
    target = (frame["duration"] > 25).astype("int64")
    estimator = LogisticRegression(max_iter=2000).fit(frame, target)
    report = {
        "selection": {"model": "synthetic_lr", "weighting": "uniform"},
        "data": {"content_fingerprint": "SYNTHETIC", "features_sha256": "SYNTHETIC"},
        "assignment": {"fingerprint": "SYNTHETIC", "dev": {"sessions": 0, "flows": 120}},
        "protocol": {"version": "SYNTHETIC", "seed": 3},
    }
    path = tmp_path_factory.mktemp("bundle") / "flow-classifier"
    publish_bundle(estimator, MODEL_THRESHOLD, report, b"SYNTHETIC\n", path)
    return inference.load_bundle(path)


def loaded(events) -> LoadedSource:
    return LoadedSource(
        source=Source("synthetic", "eventos.json", "prueba"),
        events=events,
        loaded_at="2026-01-01T00:00:00Z",
        fingerprint="fp-ml",
    )


def _store(tmp_path: Path) -> PolicyStore:
    store = PolicyStore(tmp_path / "policy")
    store.init()
    store.replace_draft(
        [
            {
                "id": "wl-lab",
                "kind": "whitelist",
                "reason": "laboratorio",
                "scope": "agent:lab-agent",
                "match": {"protocol": ["tcp"]},
            }
        ]
    )
    store.save_draft("base", expected_head=None)
    store.replace_draft([])  # borrador distinto: cambia la explicación de cada flujo
    return store


def test_probability_is_the_score_of_the_bundle(bundle, tmp_path: Path) -> None:
    """El número es el del clasificador, no un valor inventado ni una constante."""
    events = [ev("e-lento", features(40.0, 60)), ev("e-rapido", features(0.5, 2))]

    probability = api.ml_probability(events, bundle.path)

    assert probability["states"] == {"ok": 2}
    assert "events" in probability
    assert probability["model"].endswith("flow-classifier")
    assert probability["model_versions"] == [bundle.model_version]
    evidence = score_events(events, bundle.path)
    for event in events:
        published = probability["events"][event.event_id]
        assert published["state"] == "ok"
        assert published["probability"] == evidence[event.event_id].score
        assert 0.0 <= published["probability"] <= 1.0
    # El modelo sintético aprendió «duración > 25 s»: el flujo lento puntúa más que el rápido.
    assert (
        probability["events"]["e-lento"]["probability"]
        > probability["events"]["e-rapido"]["probability"]
    )


def test_absent_model_and_missing_features_are_nd_with_their_reason(tmp_path: Path) -> None:
    """Sin bundle o sin features no hay número: se publica el motivo real, nunca un cero."""
    events = [ev("con-features", features(10.0, 20)), ev("sin-features", None)]

    absent = api.ml_probability(events, tmp_path / "models" / "flow-classifier")
    assert absent["states"] == {"absent": 2}
    assert all(item["probability"] is None for item in absent["events"].values())
    assert all(item["reason"] for item in absent["events"].values())
    assert "sin clasificación ML" in absent["reasons"][0]


def test_event_without_features_is_reported_as_such(bundle) -> None:
    """El estado distingue «no hay features» de «no hay modelo»: el ``N/D`` explica qué falta."""
    probability = api.ml_probability([ev("sin-features", None)], bundle.path)

    item = probability["events"]["sin-features"]
    assert item["state"] == "no_features"
    assert item["probability"] is None
    assert "features" in item["reason"]


def test_monitor_and_simulation_publish_the_same_probability(bundle, tmp_path: Path) -> None:
    """Mismo flujo, mismas features y mismo modelo: mismo número en las dos vistas."""
    events = [ev("e1", features(40.0, 60)), ev("e2", features(0.5, 2))]
    store = _store(tmp_path)

    monitor = traffic.monitor(store, "head", loaded(events), None, informative_model=bundle.path)
    result = simulation.simulate(store, "head", loaded(events), None, informative_model=bundle.path)

    assert result["impact"]["changes"], "la simulación debe tener filas con las que comparar"
    monitor_by_event = {row["event_id"]: row["ml_probability"] for row in monitor["decisions"]}
    for change in result["impact"]["changes"]:
        assert change["ml_probability"] == monitor_by_event[change["event_id"]]
        assert change["ml_probability"]["probability"] is not None
    # La columna no cambia lo que el motor consulta: la identidad del bundle va en el resumen.
    assert result["key"]["model"] is None
    assert result["ml_probability"]["model"] == monitor["ml_probability"]["model"]


def test_decisions_do_not_depend_on_the_informative_probability(bundle, tmp_path: Path) -> None:
    """La inferencia informativa no toca decisiones, reglas ganadoras ni evidencia."""
    events = [ev("e1", features(40.0, 60)), ev("e2", features(0.5, 2))]
    store = _store(tmp_path)

    without = traffic.monitor(store, "head", loaded(events), None)
    with_ml = traffic.monitor(store, "head", loaded(events), None, informative_model=bundle.path)

    def strip(decisions: list[dict]) -> list[dict]:
        return [{k: v for k, v in row.items() if k != "ml_probability"} for row in decisions]

    assert strip(without["decisions"]) == strip(with_ml["decisions"])
    assert without["actions"] == with_ml["actions"]
    # Las reglas siguen sin ver el clasificador: el ML explícito del operador es otra cosa.
    assert with_ml["ml"]["states"] == {"disabled": 2}
    assert with_ml["ml_probability"]["states"] == {"ok": 2}
    assert "events" not in with_ml["ml_probability"], (
        "el mapa por evento no se publica en el resumen"
    )


def test_simulation_without_a_source_publishes_no_probability(tmp_path: Path) -> None:
    """Sin fuente no hay impacto ni columna: el plan sigue publicándose."""
    result = simulation.simulate(_store(tmp_path), "head", None, None, informative_model=None)

    assert result["impact"] is None
    assert result["ml_probability"] is None
    assert result["plan"]


def test_a_replay_source_loads_without_a_provenance_document(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Un replay del corpus no trae documento de procedencia: cargarlo no puede romper MONITOR.

    Defecto encontrado al probar el tráfico real: ``load_traffic`` leía ``provenance`` en la rama
    del replay sin haberlo asignado, así que cualquier fuente del corpus devolvía un 500.
    """
    from aigate.application.config import ConsoleConfig
    from aigate.application.services import traffic as traffic_service
    from aigate.application.services.sources import Source
    from tests.unit.synthetic import CONN_FIELDS, CONN_TYPES, write_log

    def flow(ts: str, uid: str, resp_h: str, resp_p: str, service: str) -> tuple[str, ...]:
        base = (ts, uid, "10.203.1.2", resp_h, "50001", resp_p, "1.0", "100", "200", "2", "3")
        return (*base, "tcp", service)

    write_log(
        tmp_path / "data" / "processed" / "ses-1" / "zeek" / "conn.log",
        (*CONN_FIELDS, "proto", "service"),
        (*CONN_TYPES, "enum", "string"),
        [
            flow("100.0", "Cuid0", "192.0.2.10", "443", "-"),
            flow("101.0", "Cuid1", "192.0.2.11", "8443", "ssl"),
        ],
    )
    cfg = ConsoleConfig(
        root=tmp_path, store_dir=None, console_dir=tmp_path / "console", run_dir=tmp_path / "run"
    )
    source = Source("replay", "ses-1", "Replay · ses-1")
    monkeypatch.setattr(traffic_service, "available_sources", lambda _cfg: [source])

    loaded = traffic_service.load_traffic(cfg, source)

    assert loaded.events, "el replay del corpus tiene flujos"
    assert loaded.provenance is None
    # Sin modelo configurado no hay score (el estado lo dice); con el bundle del servidor, `ok`.
    assert set(api.ml_probability(loaded.events, None)["states"]) == {"disabled"}

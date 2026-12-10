"""Motor de políticas: contrato opcional del clasificador ML (D-039), replay Zeek, identidad del
evento y alineación de scores.

El bundle es SINTÉTICO: regresión logística ajustada aquí y publicada con
``publish_bundle`` real, así que ``load_bundle`` y ``predict`` se ejercen completos.
"""

from __future__ import annotations

import json
import random
import shutil

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LogisticRegression

from aigate.features import schema as feature_schema
from aigate.features.dataset import session_observations
from aigate.models import inference
from aigate.models.train import publish_bundle
from aigate.policy import engine
from aigate.policy.events import (
    EvidenceError,
    MLEvidence,
    attach_features,
    event_from_dict,
    replay_session,
    score_events,
)
from aigate.policy.rules import require_rule, validate_rules
from tests.unit.synthetic import CONN_FIELDS, CONN_TYPES, write_log

FEATURES = list(feature_schema.MODEL_FEATURES)
MODEL_THRESHOLD = 0.9


def features(duration: float, pkts: int) -> dict:
    orig, resp = pkts, pkts + 1
    return {
        "duration": duration,
        "orig_pkts": orig,
        "resp_pkts": resp,
        "orig_bytes": orig * 100,
        "resp_bytes": resp * 300,
        "bytes_ratio": (orig * 100) / (orig * 100 + resp * 300),
        "packets_ratio": orig / (orig + resp),
        "packets_per_second": (orig + resp) / duration if duration else 0.0,
        "flows_per_60s": 3,
        "unique_destinations_60s": 2,
        "unique_ports_60s": 1,
    }


@pytest.fixture(scope="module")
def bundle(tmp_path_factory):
    rng = random.Random(3)
    rows = [features(rng.uniform(0.1, 50.0), rng.randint(1, 400)) for _ in range(120)]
    X = pd.DataFrame(rows, columns=FEATURES).astype(feature_schema.DTYPES)
    y = (X["duration"] > 25).astype("int64")
    estimator = LogisticRegression(max_iter=2000).fit(X, y)
    report = {
        "selection": {"model": "synthetic_lr", "weighting": "uniform"},
        "data": {"content_fingerprint": "SYNTHETIC", "features_sha256": "SYNTHETIC"},
        "assignment": {"fingerprint": "SYNTHETIC", "dev": {"sessions": 0, "flows": 120}},
        "protocol": {"version": "SYNTHETIC", "seed": 3},
    }
    path = tmp_path_factory.mktemp("bundle") / "flow-classifier"
    publish_bundle(estimator, MODEL_THRESHOLD, report, b"SYNTHETIC\n", path)
    return inference.load_bundle(path)


def ev(event_id: str, feats: dict | None, **extra):
    data = {
        "event_id": event_id,
        "origin": {"kind": "synthetic", "source": "test"},
        "orig_h": "10.203.1.2",
        "resp_h": "198.51.100.20",
        "resp_p": 443,
        "proto": "tcp",
        "direction": "outbound",
        "scope": {"agent": "lab-agent", "provenance": "historical"},
    } | extra
    if feats is not None:
        data["features"] = feats
    return event_from_dict(data)


def ml_rule(threshold: float, action: str = "ALERT"):
    return require_rule(
        {
            "id": "ml-agentlike",
            "kind": "ml",
            "action": action,
            "scope": "agent:lab-agent",
            "reason": "agent-like estadístico",
            "match": {"ml_score_min": threshold},
        }
    )


# --- D-039 ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "item",
    [
        {"kind": "ml", "action": "BLOCK", "match": {"ml_score_min": 0.5}},
        {"kind": "ml", "action": "ALLOW", "match": {"ml_score_min": 0.5}},
        {"kind": "blacklist", "match": {"ml_score_min": 0.5}},
        {"kind": "whitelist", "match": {"ml_score_min": 0.5}},
    ],
)
def test_ml_rules_with_block_or_allow_are_rejected(item) -> None:
    report = validate_rules([{"id": "r", "scope": "agent:lab-agent", "reason": "x"} | item])
    assert [(i.field, i.code) for i in report.errors] == [("action", "ml_action_forbidden")]


def test_rule_threshold_boundary_is_inclusive_and_distinct_from_model_threshold() -> None:
    rule = ml_rule(0.7)
    event = ev("e", None)
    below = engine.evaluate_event([rule], "r", event, inference_like(0.7 - 1e-9))
    equal = engine.evaluate_event([rule], "r", event, inference_like(0.7))
    assert below["action"] == "ALLOW" and below["trace"][0]["result"] == "no_match"
    assert "umbral de regla 0.7" in below["trace"][0]["detail"]
    assert (equal["action"], equal["rule_id"]) == ("ALERT", "ml-agentlike")
    assert "umbral del modelo 0.9" in equal["reason"]
    assert equal["ml"]["predicted_class"] == 0  # clase del modelo ≠ activación de la regla


def inference_like(score: float) -> MLEvidence:
    return MLEvidence("ok", "", score, int(score >= MODEL_THRESHOLD), MODEL_THRESHOLD, "v", "c")


def test_real_predict_with_synthetic_bundle_and_deterministic_precedence(bundle) -> None:
    low, high = features(2.0, 10), features(48.0, 10)
    events = [ev("low", low), ev("high", high)]
    ml = score_events(events, bundle)
    direct = inference.predict(bundle, pd.DataFrame([low, high], columns=FEATURES))
    assert [ml["low"].score, ml["high"].score] == list(direct["score"])
    assert ml["low"].score < ml["high"].score
    assert ml["high"].model_threshold == MODEL_THRESHOLD

    rule = ml_rule(ml["high"].score)  # igual al score de "high", por encima de "low"
    result = {d["event_id"]: d for d in engine.monitor([rule], "r", events, ml)["decisions"]}
    assert result["low"]["action"] == "ALLOW"
    assert (result["high"]["action"], result["high"]["rule_id"]) == ("ALERT", "ml-agentlike")

    blacklist = require_rule(
        {
            "id": "bl-ip",
            "kind": "blacklist",
            "scope": "agent:lab-agent",
            "reason": "x",
            "match": {"dst_net": ["198.51.100.20/32"]},
        }
    )
    both = engine.monitor([rule, blacklist], "r", events, ml)["decisions"]
    assert [(d["action"], d["rule_id"]) for d in both] == [("BLOCK", "bl-ip")] * 2


def test_absent_incompatible_and_invalid_inputs_keep_deterministic_evaluation(
    bundle, tmp_path
) -> None:
    rule = ml_rule(0.0)
    good, bad = features(10.0, 5), features(10.0, 5) | {"bytes_ratio": 2.0}
    events = [ev("good", good), ev("bad", bad), ev("nofeat", None)]

    absent = score_events(events, tmp_path / "missing")
    assert {e.status for e in absent.values()} == {"absent"}

    broken = tmp_path / "broken"
    shutil.copytree(bundle.path, broken)
    # El bundle se vuelve incompatibile por su contrato, no por permisos: en Windows el modo
    # POSIX no existe y el fichero seguiría siendo confiable.
    metadata = json.loads((broken / "metadata.json").read_text(encoding="utf-8"))
    metadata["input_contract"]["contract_id"] = "0000000000000000"
    (broken / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
    incompatible = score_events(events, broken)
    assert {e.status for e in incompatible.values()} == {"incompatible"}

    mixed = score_events(events, bundle)
    assert mixed["good"].status == "ok" and mixed["good"].score is not None
    assert mixed["bad"].status == "invalid_input" and mixed["bad"].score is None
    assert "bytes_ratio" in mixed["bad"].reason
    assert mixed["nofeat"].status == "no_features"

    for evidence in (absent, incompatible, mixed):
        decisions = engine.monitor([rule], "r", events, evidence)["decisions"]
        for decision in decisions:
            assert decision["action"] in ("ALLOW", "ALERT")
            if decision["ml"]["status"] != "ok":
                assert decision["action"] == "ALLOW" and decision["basis"] == "default"
                assert decision["ml"]["score"] is None
                assert decision["ml_rules_skipped"][0]["rule_id"] == "ml-agentlike"
                assert decision["flow"]["resp_h"] == "198.51.100.20"


# --- Replay Zeek e identidad del evento ------------------------------------------------------


FIELDS = (*CONN_FIELDS, "proto", "service")
TYPES = (*CONN_TYPES, "enum", "string")
ROWS = [  # dos flujos con el mismo ts y endpoints distintos; el último, contradictorio
    ("100.0", "Cuid0", "10.203.1.2", "192.0.2.10", "50001", "443", "1.0", "100", "200", "2", "3"),
    ("100.0", "Cuid1", "10.203.1.2", "192.0.2.11", "50002", "8443", "2.0", "300", "400", "4", "5"),
    ("101.5", "Cuid2", "10.203.1.1", "10.203.1.2", "53", "40000", "0.1", "50", "0", "1", "0"),
    ("102.0", "Cuid3", "fe80::1", "ff02::2", "133", "134", "0.0", "0", "0", "1", "0"),
    ("103.0", "Cuid4", "10.203.1.2", "10.203.1.2", "50003", "50004", "0.1", "1", "1", "1", "1"),
]
PROTO_SERVICE = {
    "Cuid0": ("tcp", "-"),
    "Cuid1": ("tcp", "ssl"),
    "Cuid2": ("udp", "dns"),
    "Cuid3": ("icmp", "-"),
    "Cuid4": ("tcp", "-"),
}
MANIFEST = {
    "session_id": "s1",
    "veth_host": "veth-h-s01",
    "source_namespace": "aigate-s01",
    "ns_ip": "10.203.1.2/30",
}


@pytest.fixture
def session(tmp_path):
    rows = [(*r, *PROTO_SERVICE[r[1]]) for r in ROWS]
    write_log(tmp_path / "s1" / "zeek" / "conn.log", FIELDS, TYPES, rows)
    write_log(
        tmp_path / "s1" / "zeek" / "ssl.log",
        ("ts", "uid", "server_name"),
        ("time", "string", "string"),
        [("100.0", "Cuid1", "API.Ejemplo.org")],
    )
    return tmp_path


def test_replay_builds_events_with_endpoints_scope_and_features(session) -> None:
    events = replay_session("s1", session, MANIFEST, agent="lab-agent")

    assert [e.event_id for e in events] == [f"s1:{i}:Cuid{i}" for i in range(5)]
    assert [(e.resp_h, e.resp_p) for e in events[:2]] == [("192.0.2.10", 443), ("192.0.2.11", 8443)]
    assert events[0].ts == events[1].ts
    assert (events[1].sni, events[1].http_host, events[1].domain) == (
        "api.ejemplo.org",
        None,
        "api.ejemplo.org",
    )
    assert events[0].domain is None and events[0].category is None
    assert [e.service for e in events] == [(), ("ssl",), ("dns",), (), ()]
    assert events[2].name_capable is False and events[0].name_capable is None
    assert [e.direction for e in events] == [
        "outbound",
        "outbound",
        "inbound",
        "external",
        "internal",
    ]
    # P-22/D-043: solo las filas coherentes con el perímetro registrado son historical.
    assert [e.scope.provenance for e in events] == ["historical"] * 3 + ["unknown"] * 2
    assert "veth-h-s01" in events[0].scope.evidence
    assert "incoherente" in events[4].scope.evidence
    assert events[0].scope.agent == "lab-agent" and events[4].scope.agent is None
    assert events[2].category == "TOOL_LOCAL"
    assert events[1].features["orig_pkts"] == 4 and events[1].features["duration"] == 2.0

    declared = replay_session("s1", session, None, agent="lab-agent")
    assert {e.scope.provenance for e in declared} == {"declared"}
    assert {e.direction for e in declared} == {"unknown"}
    no_point = replay_session("s1", session, MANIFEST | {"veth_host": None})
    assert {e.scope.provenance for e in no_point} == {"unknown"}
    assert "veth_host" in no_point[0].scope.evidence


def test_replay_rejects_a_manifest_from_another_session(session) -> None:
    with pytest.raises(EvidenceError, match="no de la sesión reproducida"):
        replay_session("s1", session, MANIFEST | {"session_id": "s2"})


def test_scores_follow_the_event_key_after_reordering(session, bundle) -> None:
    events = replay_session("s1", session)
    observations = session_observations({"session_id": "s1", "label": ""}, session)
    shuffled = list(reversed(observations))
    joined = attach_features(list(reversed(events)), shuffled)
    ml = score_events(joined, bundle)

    for obs in observations:
        key = f"s1:{obs['flow_index']}:{obs['uid']}"
        alone = inference.predict(bundle, pd.DataFrame([obs])[FEATURES])
        assert ml[key].score == pytest.approx(float(alone["score"].iloc[0]), abs=1e-12)
    result = engine.monitor([], "r", joined, ml)
    by_key = {d["event_id"]: d for d in result["decisions"]}
    assert by_key["s1:1:Cuid1"]["flow"]["resp_h"] == "192.0.2.11"
    assert by_key["s1:1:Cuid1"]["ml"]["score"] == ml["s1:1:Cuid1"].score
    assert not np.isclose(ml["s1:0:Cuid0"].score, ml["s1:1:Cuid1"].score)


def test_incoherent_uid_and_duplicate_keys_are_rejected(session) -> None:
    events = replay_session("s1", session)
    observations = session_observations({"session_id": "s1", "label": ""}, session)
    tampered = [dict(o) for o in observations]
    tampered[1]["uid"] = "Cother"
    with pytest.raises(EvidenceError) as caught:
        attach_features(events, tampered)
    assert caught.value.key == "s1:1:Cuid1"

    with pytest.raises(EvidenceError, match="observación duplicada"):
        attach_features(events, [*observations, observations[0]])
    with pytest.raises(EvidenceError, match="clave de evento duplicada"):
        score_events([events[0], events[0]], None)

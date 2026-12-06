"""E7: contrato cliente ↔ helper sin kernel ni privilegios.

Cubre la construcción de la petición desde una revisión guardada, los rechazos previos a
cualquier mutación y las protecciones del punto de entrada privilegiado. Las operaciones
que tocan nftables se prueban con kernel real en ``test_enforcement_userns.py``.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from aigate.enforcement import helper, nft
from aigate.enforcement.client import EnforcementClient, LocalTransport, expected_effective
from aigate.enforcement.demo import AGENT, LabConfig, revision_rules
from aigate.enforcement.scope import ScopeError, accredit, starttime_of
from aigate.policy.store import PolicyStore

PROCESS = {"pid": os.getpid(), "starttime": starttime_of(os.getpid())}


@pytest.fixture
def store(tmp_path) -> PolicyStore:
    s = PolicyStore(tmp_path / "policy")
    s.init()
    rules = revision_rules(LabConfig())
    s.save_rules(rules["nominal"], "nominal", expected_head=None)
    s.save_rules(rules["conflict"], "conflicto", expected_head="r0001")
    return s


def config(tmp_path: Path, uid: int = os.getuid()) -> dict:
    return {
        "format": 1,
        "authorized_uid": uid,
        "state_dir": str(tmp_path / "state"),
        "host_netns_path": "/proc/self/ns/net",
        "nft_path": "/usr/sbin/nft",
        "agents": {
            AGENT: {"netns_path": "/proc/self/ns/net", "perimeter_iface": "veth-n-e7", "uid": uid}
        },
    }


def client(store, tmp_path, caller: int = os.getuid()) -> EnforcementClient:
    enforcer = helper.Enforcer(config(tmp_path), helper.NftRunner("/nonexistent/nft"))
    return EnforcementClient(store, AGENT, LocalTransport(enforcer, caller))


def test_payload_from_saved_revision_keeps_typed_entries_and_order(store) -> None:
    payload = EnforcementClient(store, AGENT, None).revision_payload("r0001")
    assert payload["id"] == "r0001" and payload["digest"] == store.revision("r0001").digest
    assert [(e["rule_id"], e["verdict"]) for e in payload["entries"]] == [
        ("wl-lab-allowed", "accept"),
        ("bl-lab-host", "drop"),
    ]
    assert payload["entries"][0] | {"exceptions": None} == {
        "rule_id": "wl-lab-allowed",
        "verdict": "accept",
        "agent": AGENT,
        "dst_net": ["10.203.7.1/32"],
        "protocol": ["tcp"],
        "dst_port": [18080],
        "exceptions": None,
    }
    assert payload["entries"][1]["exceptions"] == ["wl-lab-allowed"]
    assert payload["plan_digest"] == nft.plan_digest(nft.parse_entries(payload["entries"], AGENT))
    assert payload["excluded"] == []


def test_conflict_revision_has_no_entries_and_explains_exclusions(store) -> None:
    payload = EnforcementClient(store, AGENT, None).revision_payload("r0002")
    assert payload["entries"] == []
    reasons = {e["rule_id"]: e["reason"] for e in payload["excluded"]}
    assert set(reasons) == {"wl-lab-allowed", "bl-lab-host"}
    assert "acción REVIEW" in reasons["bl-lab-host"]


def test_other_agent_rules_and_unsaved_revisions_never_reach_the_helper(store) -> None:
    payload = EnforcementClient(store, "otro-agente", None).revision_payload("r0001")
    assert payload["entries"] == []
    assert {e["status"] for e in payload["excluded"]} == {"other_agent"}
    for ref in ("draft", "empty"):
        with pytest.raises(nft.PlanError) as caught:
            EnforcementClient(store, AGENT, None).revision_payload(ref)
        assert caught.value.code == "unsaved_revision"


def _raw(client_: EnforcementClient, **fields) -> dict:
    request = {"op": "apply", "agent": AGENT, "request_id": "t-1", "agent_process": PROCESS}
    return client_.transport.call(request | fields)


@pytest.mark.parametrize(
    ("mutate", "code"),
    [
        (
            lambda p, r: r | {"expected_effective": {"revision": "r0009", "digest": "0" * 16}},
            "stale_request",
        ),
        (lambda p, r: r | {"revision": p | {"plan_digest": "f" * 16}}, "plan_digest_mismatch"),
        (lambda p, r: r | {"revision": p | {"id": "draft"}}, "invalid_revision"),
        (
            lambda p, r: r | {"revision": p | {"entries": [p["entries"][1]]}},
            "plan_missing_exception",
        ),
        (lambda p, r: r | {"op": "flush"}, "invalid_request"),
        (lambda p, r: r | {"nft_script": "flush ruleset"}, "invalid_request"),
        (lambda p, r: r | {"agent": "otro-agente"}, "unknown_agent"),
        (lambda p, r: {k: v for k, v in r.items() if k != "expected_effective"}, "invalid_request"),
    ],
)
def test_requests_are_rejected_before_any_mutation(store, tmp_path, mutate, code) -> None:
    c = client(store, tmp_path)
    payload = c.revision_payload("r0001")
    base = {"revision": payload, "expected_effective": None}
    response = _raw(c, **mutate(payload, base))
    assert (response["ok"], response["result"], response["error"]["code"]) == (
        False,
        "rejected",
        code,
    )
    state = tmp_path / "state" / f"{AGENT}.json"
    assert not state.exists() or json.loads(state.read_text())["effective"] is None


def test_unauthorized_caller_is_rejected(store, tmp_path) -> None:
    response = client(store, tmp_path, caller=os.getuid() + 1).status()
    assert response["error"]["code"] == "unauthorized"


def test_host_namespace_is_never_accepted_as_agent_scope() -> None:
    cfg = {"netns_path": "/proc/self/ns/net", "uid": os.getuid()}
    with pytest.raises(ScopeError) as caught:
        accredit(AGENT, cfg, "/proc/self/ns/net", PROCESS["pid"], PROCESS["starttime"])
    assert caught.value.code == "host_netns"
    with pytest.raises(ScopeError) as caught:
        accredit(AGENT, cfg, "/proc/self/ns/net", "1234", 5)
    assert caught.value.code == "invalid_agent_process"


def test_entry_point_refuses_without_root_or_with_arguments(capsys) -> None:
    assert helper.main(["--config", "/tmp/x"]) == 2
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "invalid_request"
    if os.geteuid() != 0:
        assert helper.main([]) == 2
        assert json.loads(capsys.readouterr().out)["error"]["code"] == "not_root"


def test_config_must_be_root_owned_when_required(tmp_path) -> None:
    path = tmp_path / "enforcer.json"
    path.write_text(json.dumps(config(tmp_path)))
    if os.geteuid() != 0:
        with pytest.raises(helper.Rejected) as caught:
            helper.load_config(path)
        assert caught.value.code == "untrusted_config"
    assert (
        helper.load_config(path, require_root=False)["agents"][AGENT]["perimeter_iface"]
        == "veth-n-e7"
    )


def test_expected_effective_token_comes_from_status() -> None:
    assert expected_effective({"effective": None}) is None
    status = {"effective": {"revision": "r0001", "digest": "a" * 16, "plan": "b" * 16}}
    assert expected_effective(status) == {"revision": "r0001", "digest": "a" * 16}

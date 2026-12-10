"""Laboratorio de red: contrato cliente ↔ helper sin kernel ni privilegios.

Cubre la construcción de la petición desde una revisión guardada, los rechazos previos a
cualquier mutación, el token de concurrencia (ABA), la idempotencia ligada a la huella de la
petición, la migración del estado del laboratorio de red y los errores del transporte sudo.
Lo que toca nftables se prueba con kernel real en ``test_enforcement_userns.py``.

Sin namespaces propios, el «namespace del agente» de estas pruebas es el del proceso y el
«host» se simula con otro fichero nsfs (``/proc/self/ns/mnt``) para que el helper no los
confunda; los rechazos ocurren antes de leer el kernel.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest

from aigate.enforcement import helper, nft
from aigate.enforcement.client import (
    EnforcementClient,
    EnforcementUnavailable,
    LocalTransport,
    SudoTransport,
    expected_effective,
)
from aigate.enforcement.demo import AGENT, LabConfig, revision_rules
from aigate.enforcement.engine_nft import NftEngine
from aigate.enforcement.scope import ScopeError, accredit, starttime_of
from aigate.policy.store import PolicyStore

if sys.platform == "win32":  # pragma: no cover - el contrato se prueba con ficheros nsfs
    pytest.skip(
        "simula el ámbito con ficheros nsfs de /proc y uids: laboratorio de Linux",
        allow_module_level=True,
    )

PROCESS = {"pid": os.getpid(), "starttime": starttime_of(os.getpid())}
NETNS_ID = "{0.st_dev}:{0.st_ino}".format(os.stat("/proc/self/ns/net"))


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
        "host_netns_path": "/proc/self/ns/mnt",
        "nft_path": "/nonexistent/nft",
        "agents": {
            AGENT: {"netns_path": "/proc/self/ns/net", "perimeter_iface": "veth-n-e7", "uid": uid}
        },
    }


def client(store, tmp_path, caller: int = os.getuid()) -> EnforcementClient:
    enforcer = helper.Enforcer(config(tmp_path), NftEngine("/nonexistent/nft"))
    return EnforcementClient(store, AGENT, LocalTransport(enforcer, caller))


def write_state(tmp_path: Path, state: dict) -> Path:
    directory = tmp_path / "state"
    directory.mkdir(exist_ok=True)
    path = directory / f"{AGENT}.json"
    path.write_text(json.dumps(state))
    return path


def installed(store: PolicyStore, ref: str, op_id: str) -> dict:
    payload = EnforcementClient(store, AGENT, None).revision_payload(ref)
    return {
        "revision": payload["id"],
        "digest": payload["digest"],
        "plan": payload["plan_digest"],
        "entries": payload["entries"],
        "excluded": payload["excluded"],
        "op_id": op_id,
        "installed_at": "2026-12-06T00:00:00Z",
    }


def state_with(store: PolicyStore, generation: int, ref: str | None, **extra) -> dict:
    """Format-2 state bound to this process' namespace (no kernel read needed for rejections)."""
    return (
        helper.new_state()
        | {
            "generation": generation,
            "effective": None if ref is None else installed(store, ref, "op-1"),
            "binding": {"netns_id": NETNS_ID, "since": "x", "op_id": "op-1"},
        }
        | extra
    )


# --- Petición construida desde una revisión guardada ----------------------------------------


def test_payload_from_saved_revision_keeps_typed_entries_and_order(store) -> None:
    payload = EnforcementClient(store, AGENT, None).revision_payload("r0001")
    assert payload["id"] == "r0001" and payload["digest"] == store.revision("r0001").digest
    assert [(e["rule_id"], e["verdict"]) for e in payload["entries"]] == [
        ("wl-lab-allowed", "accept"),
        ("bl-lab-host", "drop"),
    ]
    assert payload["entries"][1]["exceptions"] == ["wl-lab-allowed"]
    assert payload["plan_digest"] == nft.plan_digest(nft.parse_entries(payload["entries"], AGENT))
    assert payload["excluded"] == []


def test_conflict_revision_has_no_entries_and_explains_exclusions(store) -> None:
    payload = EnforcementClient(store, AGENT, None).revision_payload("r0002")
    assert payload["entries"] == []
    reasons = {e["rule_id"]: e["reason"] for e in payload["excluded"]}
    assert set(reasons) == {"wl-lab-allowed", "bl-lab-host"}
    assert "acción REVIEW" in reasons["bl-lab-host"]


def test_sni_exception_and_ml_rules_never_widen_the_installed_filter(store) -> None:
    # T22/T23: la whitelist por SNI excluye el bloqueo por IP compartida; la regla ML (ALERT,
    # D-039) nunca llega como entrada instalable.
    rules = [
        {
            "id": "wl-sni",
            "kind": "whitelist",
            "scope": f"agent:{AGENT}",
            "reason": "nombre permitido",
            "match": {"domain": ["permitido.example"]},
        },
        {
            "id": "bl-shared-ip",
            "kind": "blacklist",
            "scope": f"agent:{AGENT}",
            "reason": "IP compartida",
            "match": {"dst_net": ["198.51.100.20/32"], "protocol": ["tcp"]},
        },
        {
            "id": "ml-agentlike",
            "kind": "ml",
            "action": "ALERT",
            "scope": f"agent:{AGENT}",
            "reason": "estadístico",
            "match": {"ml_score_min": 0.9},
        },
    ]
    ref = store.save_rules(rules, "sni+ml", expected_head="r0002").id
    payload = EnforcementClient(store, AGENT, None).revision_payload(ref)
    assert payload["entries"] == []
    assert {e["rule_id"] for e in payload["excluded"]} == {"wl-sni", "bl-shared-ip", "ml-agentlike"}


def test_other_agent_rules_and_unsaved_revisions_never_reach_the_helper(store) -> None:
    payload = EnforcementClient(store, "otro-agente", None).revision_payload("r0001")
    assert payload["entries"] == []
    assert {e["status"] for e in payload["excluded"]} == {"other_agent"}
    for ref in ("draft", "empty"):
        with pytest.raises(nft.PlanError) as caught:
            EnforcementClient(store, AGENT, None).revision_payload(ref)
        assert caught.value.code == "unsaved_revision"


# --- Rechazos antes de mutar ---------------------------------------------------------------


def _raw(client_: EnforcementClient, **fields) -> dict:
    request = {"op": "apply", "agent": AGENT, "request_id": "t-1", "agent_process": PROCESS}
    return client_.send(request | fields)


@pytest.mark.parametrize(
    ("mutate", "code"),
    [
        (lambda p, r: r | {"expected_effective": None}, "stale_request"),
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
    token = expected_effective(c.status()) if code != "invalid_request" else None
    response = _raw(c, **mutate(payload, {"revision": payload, "expected_effective": token}))
    assert (response["ok"], response["result"], response["error"]["code"]) == (
        False,
        "rejected",
        code,
    )
    state = tmp_path / "state" / f"{AGENT}.json"
    assert not state.exists() or json.loads(state.read_text())["effective"] is None


def test_status_without_kernel_access_reports_error_not_success(store, tmp_path) -> None:
    response = client(store, tmp_path).status()
    assert response["ok"] is False and response["result"] == "failed"
    assert response["error"]["code"] == "nft_error"
    assert response["kernel_consistent"] is None and response["scope_verified"] is False
    assert response["connection_verified"] is False
    assert response["current"]["token"]["generation"] == 0


def test_unauthorized_caller_is_rejected(store, tmp_path) -> None:
    response = client(store, tmp_path, caller=os.getuid() + 1).status()
    assert response["error"]["code"] == "unauthorized"


def test_host_namespace_is_refused_before_any_operation(store, tmp_path) -> None:
    conf = config(tmp_path) | {"host_netns_path": "/proc/self/ns/net"}
    enforcer = helper.Enforcer(conf, NftEngine("/nonexistent/nft"))
    for op in ("status", "cleanup"):
        request = {"op": op, "agent": AGENT, "request_id": f"h-{op}"}
        if op == "cleanup":
            request["expected_effective"] = None
        assert enforcer.handle(request, os.getuid())["error"]["code"] == "scope_host_netns"
    cfg = {"netns_path": "/proc/self/ns/net", "uid": os.getuid()}
    with pytest.raises(ScopeError) as caught:
        accredit(AGENT, cfg, "/proc/self/ns/net", PROCESS["pid"], PROCESS["starttime"])
    assert caught.value.code == "host_netns"


# --- Concurrencia e idempotencia -------------------------------------------------------------


@pytest.mark.parametrize(
    ("ref_then", "ref_now", "generation_now"),
    [("r0001", "r0001", 3), (None, None, 2)],
    ids=["A-B-A por rollback", "sin revisión-A-sin revisión por cleanup"],
)
def test_old_token_of_same_content_is_stale_after_transitions(
    store, tmp_path, ref_then, ref_now, generation_now
) -> None:
    old = state_with(store, 1, ref_then)
    write_state(tmp_path, state_with(store, generation_now, ref_now) | {"epoch": old["epoch"]})
    stale = helper.token(old)
    c = client(store, tmp_path)
    response = c.apply("r0002", stale, PROCESS)
    assert response["error"]["code"] == "stale_request"
    assert response["current"]["token"]["generation"] == generation_now
    assert response["current"]["token"]["revision"] == (None if ref_now is None else "r0001")


def test_token_from_another_state_epoch_is_stale(store, tmp_path) -> None:
    write_state(tmp_path, state_with(store, 0, None))
    foreign = helper.token(helper.new_state())
    response = client(store, tmp_path).cleanup(foreign)
    assert response["error"]["code"] == "stale_request"


def test_failure_before_the_id_check_never_overwrites_a_recorded_result(store, tmp_path) -> None:
    # Una reconciliación que no puede leer el kernel falla antes de comparar huellas: ni el
    # reintento idéntico ni otra petición con el mismo id pueden sustituir el resultado guardado.
    c = client(store, tmp_path)
    token = helper.token(state_with(store, 1, "r0001"))
    original = c.prepare_apply("r0001", token, PROCESS, "req-1")
    recorded = _done(original, "op-1")
    pending = {
        "op_id": "op-2",
        "request_id": "req-2",
        "kind": "cleanup",
        "target": None,
        "previous": installed(store, "r0001", "op-1"),
        "netns_id": NETNS_ID,
        "generation_before": 1,
    }
    path = write_state(
        tmp_path, state_with(store, 1, "r0001", requests={"req-1": recorded}, pending=pending)
    )
    for request in (original, c.prepare_apply("r0002", token, PROCESS, "req-1")):
        assert c.send(request)["error"]["code"] == "nft_error"
    assert json.loads(path.read_text())["requests"]["req-1"] == recorded


def test_malformed_agent_is_rejected_as_json(store, tmp_path) -> None:
    enforcer = helper.Enforcer(config(tmp_path), NftEngine("/nonexistent/nft"))
    response = enforcer.handle({"op": "status", "agent": [1], "request_id": "x"}, os.getuid())
    assert response["error"]["code"] == "unknown_agent"


def _done(request: dict, op_id: str) -> dict:
    return {
        "fingerprint": helper.fingerprint(request),
        "op": request["op"],
        "state": "done",
        "at": "x",
        "response": {"ok": True, "op": request["op"], "op_id": op_id, "result": "applied"},
    }


def test_same_request_id_replays_and_different_content_conflicts(store, tmp_path) -> None:
    c = client(store, tmp_path)
    token = helper.token(state_with(store, 1, "r0001"))
    original = c.prepare_apply("r0001", token, PROCESS, "req-1")
    write_state(
        tmp_path,
        state_with(store, 1, "r0001", requests={"req-1": _done(original, "op-1")}),
    )
    replay = c.send(original)
    assert (replay["replayed"], replay["historical"], replay["op_id"]) == (True, True, "op-1")
    assert replay["current"]["generation"] == 1  # estado actual, separado del histórico
    variants = {
        "otra revisión": c.prepare_apply("r0002", token, PROCESS, "req-1"),
        "otra operación": c.build_request(
            "rollback", "req-1", agent_process=PROCESS, expected_effective=token
        ),
        "otro proceso": c.prepare_apply(
            "r0001", token, PROCESS | {"starttime": PROCESS["starttime"] + 1}, "req-1"
        ),
        "otro token": c.prepare_apply("r0001", token | {"generation": 9}, PROCESS, "req-1"),
    }
    for name, request in variants.items():
        response = c.send(request)
        assert response["error"]["code"] == "request_id_conflict", name


def test_legacy_request_ids_cannot_be_replayed_blindly(store, tmp_path) -> None:
    legacy = {
        "format": 1,
        "effective": None,
        "history": [],
        "pending": None,
        "journal": [{"request_id": "old-req", "response": {"result": "applied"}}],
    }
    write_state(tmp_path, legacy)
    c = client(store, tmp_path)
    response = c.apply("r0001", None, PROCESS, "old-req")
    assert response["error"]["code"] == "request_id_conflict"


# --- Estado persistido del laboratorio de red ------------------------------------------------


def test_format_1_state_is_migrated_without_inventing_a_namespace(store) -> None:
    effective = installed(store, "r0001", "op-old")
    raw = {
        "format": 1,
        "effective": effective,
        "history": [None],
        "pending": None,
        "journal": [{"request_id": "a", "response": {}}, {"request_id": "reconcile:x"}],
    }
    state = helper.migrate_state(raw)
    assert state["format"] == helper.STATE_FORMAT and state["migrated_from"] == 1
    assert state["binding"] is None and state["recovery"] is None
    assert state["effective"] == effective and state["history"] == [None]
    assert state["requests"] == {
        "a": {"fingerprint": None, "op": None, "state": "legacy", "at": None}
    }
    with pytest.raises(helper.Rejected) as caught:
        helper.migrate_state({"format": 7})
    assert caught.value.code == "invalid_state"


# --- Transporte (T24) y punto de entrada ---------------------------------------------------


def test_sudo_transport_errors_are_actionable(tmp_path) -> None:
    exists = str(tmp_path / "helper")
    Path(exists).touch()
    cases = {
        "helper_missing": SudoTransport(("true",), helper_path=str(tmp_path / "no")),
        "transport_timeout": SudoTransport(("sleep", "5"), timeout=0.2, helper_path=exists),
        "sudo_denied": SudoTransport(
            ("sh", "-c", "echo 'sudo: a password is required' >&2; exit 1"), helper_path=exists
        ),
        "invalid_response": SudoTransport(("sh", "-c", "echo roto"), helper_path=exists),
    }
    for code, transport in cases.items():
        with pytest.raises(EnforcementUnavailable) as caught:
            transport.call({"op": "status"})
        assert caught.value.code == code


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
    assert helper.load_config(path, require_root=False)["agents"][AGENT]["perimeter_iface"] == (
        "veth-n-e7"
    )


def test_helper_version_identifies_the_privileged_modules(tmp_path) -> None:
    source = Path(helper.__file__).parent
    for name in helper.CODE_MODULES:
        if (source / name).is_file():
            (tmp_path / name).write_bytes((source / name).read_bytes())
    assert helper.code_version(tmp_path) == helper.HELPER_VERSION
    (tmp_path / "nft.py").write_bytes(b"# alterado\n")
    assert helper.code_version(tmp_path) != helper.HELPER_VERSION


def test_the_installed_copy_fingerprints_like_the_checkout_without_the_other_platforms_modules(
    tmp_path,
):
    """La copia instalada no lleva los módulos de la otra plataforma y aun así debe coincidir."""
    checkout = Path(helper.__file__).resolve().parent
    installed = tmp_path / "installed"
    installed.mkdir()
    uninstall = set(helper.CODE_MODULES) - set(helper.platform_modules())
    assert uninstall, "cada plataforma tiene módulos que la otra no instala"
    for name in helper.platform_modules():
        (installed / name).write_bytes((checkout / name).read_bytes())
    assert helper.code_version(installed) == helper.HELPER_VERSION


def test_blocked_names_travel_in_the_plan_and_are_published_for_the_resolver(tmp_path) -> None:
    """El bloqueo por nombre sale del plan del kernel y llega al fichero que lee el resolutor."""
    policy = PolicyStore(tmp_path / "policy2")
    policy.init()
    policy.save_rules(
        [
            {
                "id": "bl-google",
                "kind": "blacklist",
                "action": "BLOCK",
                "scope": f"agent:{AGENT}",
                "priority": 100,
                "reason": "prueba: el nombre no debe resolver",
                "match": {"domain": ["google.com"]},
            }
        ],
        "dominio",
        expected_head=None,
    )
    enforcer = helper.Enforcer(config(tmp_path), NftEngine("/nonexistent/nft"))
    revision = EnforcementClient(policy, AGENT, LocalTransport(enforcer, os.getuid()))
    payload = revision.revision_payload("r0001")
    assert payload["domains"] == ["google.com"]
    assert payload["entries"] == []
    assert payload["excluded"] == []

    # El lado privilegiado revalida el plan (huella incluida) y publica los nombres.
    installed, entries = enforcer._target({"revision": payload}, AGENT)
    assert entries == []
    assert installed["domains"] == ["google.com"]
    state = helper.new_state()
    state["effective"] = installed
    (tmp_path / "state").mkdir()
    enforcer._save(AGENT, state)
    published = json.loads((tmp_path / "state" / f"{AGENT}.dns").read_text(encoding="utf-8"))
    assert published["domains"] == ["google.com"]

    # Sin revisión efectiva el fichero queda vacío: un rollback no deja bloqueos residuales.
    state["effective"] = None
    enforcer._save(AGENT, state)
    published = json.loads((tmp_path / "state" / f"{AGENT}.dns").read_text(encoding="utf-8"))
    assert published["domains"] == []


def test_a_tampered_blocked_name_is_refused_before_publication(tmp_path) -> None:
    policy = PolicyStore(tmp_path / "policy3")
    policy.init()
    policy.save_rules(
        [
            {
                "id": "bl-google",
                "kind": "blacklist",
                "action": "BLOCK",
                "scope": f"agent:{AGENT}",
                "priority": 100,
                "reason": "prueba",
                "match": {"domain": ["google.com"]},
            }
        ],
        "dominio",
        expected_head=None,
    )
    enforcer = helper.Enforcer(config(tmp_path), NftEngine("/nonexistent/nft"))
    transport = LocalTransport(enforcer, os.getuid())
    payload = EnforcementClient(policy, AGENT, transport).revision_payload("r0001")
    tampered = payload | {"domains": ["otro.example"]}
    with pytest.raises(helper.Rejected) as error:
        enforcer._target({"revision": tampered}, AGENT)
    assert error.value.code == "plan_digest_mismatch"
    assert not (tmp_path / "state" / f"{AGENT}.dns").exists()

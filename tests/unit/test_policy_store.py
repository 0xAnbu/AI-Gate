"""Motor de políticas: revisiones, reapertura en otro proceso, restauración, concurrencia,
fallo y CLI = API.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest
import yaml

from aigate.policy import api
from aigate.policy.rules import RuleValidationError
from aigate.policy.store import PolicyStore, RevisionConflict, StoreError

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "fixtures" / "policy"
ENV = {**os.environ, "PYTHONPATH": str(ROOT / "src") + os.pathsep + str(ROOT)}


def cli(store: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "aigate.policy", "--store", str(store), *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=ENV,
    )


def fixture_rules(name: str) -> list[dict]:
    return yaml.safe_load((FIXTURES / name).read_text(encoding="utf-8"))["rules"]


def snapshot(root: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(root)): p.read_bytes()
        for p in sorted(root.rglob("*"))
        if p.is_file() and p.name != "lock"
    }


@pytest.fixture
def store(tmp_path) -> PolicyStore:
    s = PolicyStore(tmp_path / "policy")
    assert s.init() is True
    assert s.init() is False
    return s


def test_draft_crud_and_field_errors(store) -> None:
    rule = fixture_rules("port-exception.yaml")[0]
    draft = store.add_rule(rule, expected_version=0)
    assert draft["version"] == 1 and draft["base"] is None
    with pytest.raises(RuleValidationError) as dup:
        store.add_rule(rule)
    assert dup.value.issues[0].code == "duplicate_id"
    with pytest.raises(RuleValidationError) as bad:
        store.add_rule(rule | {"id": "x", "match": {"dst_port": [65536]}})
    assert [(i.field, i.code) for i in bad.value.issues] == [
        ("match.dst_port[0]", "port_out_of_range")
    ]
    with pytest.raises(RevisionConflict):
        store.set_enabled(rule["id"], False, expected_version=0)
    draft = store.set_enabled(rule["id"], False, expected_version=1)
    assert draft["rules"][0]["enabled"] is False and draft["version"] == 2
    store.update_rule(rule | {"reason": "nuevo motivo"})
    store.delete_rule(rule["id"])
    assert store.draft()["rules"] == []


def test_save_reopen_restore_and_history(store) -> None:
    store.replace_draft(fixture_rules("port-exception.yaml"))
    saved = store.save_draft("excepción 8443")
    first = saved.revision
    assert saved.created and first.id == "r0001"
    status = store.status()
    assert (status["saved_revision"], status["installed_revision"]) == ("r0001", None)
    assert status["effective_state"] == "not_applied"

    again = store.save_draft("doble clic")  # sin cambios: resultado normal, sin revisión nueva
    assert (again.created, again.revision.id, again.to_dict()["outcome"]) == (
        False,
        "r0001",
        "unchanged",
    )

    reopened = cli(store.root, "show", "head")
    assert reopened.returncode == 0, reopened.stderr
    assert json.loads(reopened.stdout)["rules"] == list(first.rules)

    store.delete_rule("wl-lab-8443")
    status = store.status()["draft"]
    assert status["pending_changes"] is True and status["stale"] is False
    assert store.diff("head", "draft")["removed"][0]["id"] == "wl-lab-8443"
    second = store.save_draft("sin excepción").revision
    assert [r["id"] for r in second.rules] == ["bl-lab-dst"]

    restored = store.restore("r0001", expected_head="r0002")
    assert (restored.id, restored.restored_from, restored.parent) == ("r0003", "r0001", "r0002")
    assert restored.rules == first.rules and restored.digest == first.digest
    history = store.history()
    assert [h["id"] for h in history] == ["r0003", "r0002", "r0001"]
    assert all(h["saved"] and not h["applied"] for h in history)
    assert store.draft()["rules"] == list(first.rules)


def test_stale_draft_cannot_overwrite_a_newer_revision(store) -> None:
    store.replace_draft(fixture_rules("port-exception.yaml"))
    store.save_draft("r1")
    store.save_rules(fixture_rules("sni-exception.yaml"), "otro escritor", expected_head="r0001")
    # El borrador se reinicia con cada guardado; un cliente con base r0001 queda obsoleto.
    with pytest.raises(RevisionConflict, match="r0002"):
        store.save_draft("pestaña antigua", expected_head="r0001")
    with pytest.raises(RevisionConflict):
        store.restore("r0001", expected_head="r0001")
    assert store.head() == "r0002"


def test_restore_from_an_old_tab_cannot_discard_pending_draft_edits(store) -> None:
    """Correctivo de la consola web: dos pestañas ven r0002 y el borrador v; la primera edita
    sin guardar y la segunda restaura r0001 con la vista antigua. El HEAD no cambió, pero el
    borrador sí."""
    store.replace_draft(fixture_rules("port-exception.yaml"))
    store.save_draft("r1")
    store.delete_rule("wl-lab-8443")
    store.save_draft("r2")
    seen = store.status()  # ambas pestañas
    head, version = seen["saved_revision"], seen["draft"]["version"]
    edited = store.set_enabled("bl-lab-dst", False, expected_version=version)  # pestaña A
    with pytest.raises(RevisionConflict, match="borrador"):
        store.restore("r0001", expected_head=head, expected_version=version)  # pestaña B
    assert store.head() == "r0002"
    assert store.draft() == edited  # el cambio pendiente de A sigue intacto
    current = store.status()["draft"]["version"]
    restored = store.restore("r0001", expected_head=head, expected_version=current)
    assert restored.restored_from == "r0001" and store.draft()["base"] == restored.id


def test_store_location_does_not_depend_on_the_working_directory(tmp_path, monkeypatch) -> None:
    target = tmp_path / "persistente"
    monkeypatch.setenv("AIGATE_POLICY_STORE", str(target))
    monkeypatch.chdir(tmp_path)
    assert PolicyStore().root == target
    result = subprocess.run(
        [sys.executable, "-m", "aigate.policy", "init"],
        cwd="/",
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={**ENV, "AIGATE_POLICY_STORE": str(target)},
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == {"store": str(target), "created": True}
    monkeypatch.setenv("AIGATE_POLICY_STORE", "relativa/policy")
    with pytest.raises(StoreError, match="absoluta"):
        PolicyStore()
    monkeypatch.delenv("AIGATE_POLICY_STORE")
    assert PolicyStore().root == ROOT / "var" / "policy"


WRITER = """
import sys, time
from pathlib import Path
import yaml
from aigate.policy.store import PolicyStore, RevisionConflict
store, barrier, name = PolicyStore(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
rules = yaml.safe_load(Path(sys.argv[4]).read_text())["rules"]
while not barrier.exists():
    time.sleep(0.001)
try:
    print("ok", store.save_rules(rules, name, expected_head="r0001").id)
except RevisionConflict:
    print("conflict")
"""


def test_concurrent_writers_with_same_expected_revision(store, tmp_path) -> None:
    store.save_rules(fixture_rules("port-exception.yaml"), "base", expected_head=None)
    barrier = tmp_path / "go"
    procs = [
        subprocess.Popen(
            [sys.executable, "-c", WRITER, str(store.root), str(barrier), name, str(FIXTURES / f)],
            cwd=ROOT,
            env=ENV,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        for name, f in (("A", "sni-exception.yaml"), ("B", "port-exception.yaml"))
    ]
    time.sleep(0.3)
    barrier.touch()
    outputs = sorted(p.communicate(timeout=60)[0].strip() for p in procs)
    assert outputs == ["conflict", "ok r0002"], outputs
    assert [h["id"] for h in store.history()] == ["r0002", "r0001"]


def test_failure_before_publication_preserves_last_valid_revision(store, monkeypatch) -> None:
    first = store.save_rules(fixture_rules("port-exception.yaml"), "válida", expected_head=None)

    def boom(_state):
        raise OSError("fallo inyectado antes de publicar state.json")

    monkeypatch.setattr(store, "_publish_state", boom)
    with pytest.raises(OSError, match="fallo inyectado"):
        store.save_rules(fixture_rules("sni-exception.yaml"), "rota", expected_head="r0001")
    monkeypatch.undo()

    other = cli(store.root, "show", "head")
    assert other.returncode == 0, other.stderr
    assert json.loads(other.stdout) == {"ref": "r0001", "rules": list(first.rules)}
    assert json.loads(cli(store.root, "status").stdout)["saved_revision"] == "r0001"
    retry = store.save_rules(
        fixture_rules("sni-exception.yaml"), "reintento", expected_head="r0001"
    )
    assert retry.id == "r0002" and store.revision("r0002").message == "reintento"


def test_cli_matches_api_and_simulation_does_not_touch_the_store(store) -> None:
    store.replace_draft(fixture_rules("port-exception.yaml"))
    events_file = str(FIXTURES / "events-port.json")
    before = snapshot(store.root)

    sim = cli(
        store.root, "simulate", "--base", "empty", "--candidate", "draft", "--events", events_file
    )
    assert sim.returncode == 0, sim.stderr
    events = api.load_source(events_file)
    expected = api.run_simulate(store, "empty", "draft", events)
    assert json.loads(sim.stdout) == json.loads(json.dumps(expected))
    assert expected["totals"]["action_changed"] == 1
    assert snapshot(store.root) == before

    assert cli(store.root, "save", "-m", "excepción").returncode == 0
    unchanged = cli(store.root, "save", "-m", "rerun")
    assert unchanged.returncode == 2 and "sin cambios" in unchanged.stderr
    assert json.loads(unchanged.stdout)["created"] is False
    assert [h["id"] for h in store.history()] == ["r0001"]
    mon = cli(store.root, "monitor", "--events", events_file)
    plan = cli(store.root, "plan")
    assert json.loads(mon.stdout) == json.loads(json.dumps(api.run_monitor(store, "head", events)))
    assert json.loads(plan.stdout) == json.loads(json.dumps(api.run_plan(store, "head")))

    invalid = cli(
        store.root, "rule", "add", "--json", '{"id": "x", "kind": "ml", "action": "BLOCK"}'
    )
    assert invalid.returncode == 1
    codes = {i["code"] for i in json.loads(invalid.stderr)["issues"]}
    assert {"ml_action_forbidden", "missing_threshold", "missing_reason"} <= codes
    stale = cli(store.root, "save", "-m", "x", "--expect-head", "none")
    assert stale.returncode == 3 and "conflicto" in stale.stderr


def test_saved_revision_plan_excludes_drop_shadowed_by_prior_review(store, tmp_path) -> None:
    # Correctivo del motor de políticas, caso A por la CLI: misma revisión guardada para
    # monitor y plan.
    rules = fixture_rules("port-exception.yaml")
    rules[0] |= {"kind": "deterministic", "action": "BLOCK", "priority": 100}
    rules[1] |= {"kind": "deterministic", "action": "REVIEW", "priority": 1}
    variant = tmp_path / "caso-a.yaml"
    variant.write_text(yaml.safe_dump({"rules": rules}), encoding="utf-8")
    events_file = str(FIXTURES / "events-port.json")

    for args in (("import", str(variant)), ("validate",), ("save", "-m", "correctivo del motor")):
        assert cli(store.root, *args).returncode == 0
    mon = json.loads(cli(store.root, "monitor", "--ref", "head", "--events", events_file).stdout)
    plan = json.loads(cli(store.root, "plan", "--ref", "head").stdout)

    actions = {d["event_id"]: (d["action"], d["revision"]) for d in mon["decisions"]}
    assert actions["syn-port-8443"] == ("REVIEW", "r0001")
    assert actions["syn-port-443"] == ("BLOCK", "r0001")
    assert plan["revision"] == "r0001" and plan["install_order"] == []
    blocked = next(e for e in plan["rules"] if e["rule_id"] == "bl-lab-dst")
    assert blocked["status"] == "monitor_only"
    assert [c["rule_id"] for c in blocked["conflicts"]] == ["wl-lab-8443"]
    assert mon["effective_state"] == plan["effective_state"] == "not_applied"

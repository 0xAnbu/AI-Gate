"""Laboratorio de red con kernel y nftables reales, sin sudo, en un namespace de usuario.

Ejecuta ``scripts/lab_userns.py`` bajo ``unshare -rnm``: topología de dos namespaces con
veth, fixture HTTP en dos puertos, FIXTURE del agente con un hijo, tabla ajena y el núcleo
privilegiado usado a través de la fachada de la consola web, más los escenarios adversos del
correctivo.
Se omite (con motivo) donde el sistema no permite namespaces de usuario sin privilegios o
falta ``nft`` (p. ej. runners con AppArmor ``apparmor_restrict_unprivileged_userns``). No
sustituye a la validación con sudo.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def _userns_available() -> str | None:
    if shutil.which("unshare") is None or shutil.which("nft") is None:
        return "faltan unshare o nft"
    probe = subprocess.run(
        ["unshare", "-rnm", "--", "nft", "list", "ruleset"],
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        check=False,
    )
    if probe.returncode != 0:
        return f"namespaces de usuario no disponibles: {probe.stderr.strip()[:200]}"
    return None


SKIP = _userns_available()


@pytest.fixture(scope="module")
def lab(tmp_path_factory) -> dict:
    if SKIP:
        pytest.skip(SKIP)
    out = tmp_path_factory.mktemp("e7") / "evidence.json"
    result = subprocess.run(
        [
            "unshare",
            "-rnm",
            "--fork",
            sys.executable,
            str(ROOT / "scripts/lab_userns.py"),
            "--out",
            str(out),
        ],
        cwd=ROOT,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=600,
        check=False,
    )
    assert out.exists(), result.stderr[-3000:]
    return json.loads(out.read_text())


def test_walkthrough_passes_every_check(lab) -> None:
    failed = [c for c in lab["walkthrough"]["checks"] if not c["passed"]]
    assert failed == []
    assert len(lab["walkthrough"]["checks"]) >= 19


def test_trace_from_e6_decision_to_kernel_counters(lab) -> None:
    steps = {s["step"]: s["data"] for s in lab["walkthrough"]["timeline"]}
    assert steps["e6_trace:nominal"]["decisions"]["agent_blocked"]["rule_id"] == "bl-lab-host"
    applied = steps["apply:nominal"]
    assert applied["scope"]["provenance"] == "verified" and applied["connection_verified"] is False
    assert any(m["descendant"] for m in applied["scope"]["descendants"])
    header = steps["status:after_nominal_probes"]["kernel"]["header"]
    assert (header["revision"], header["op"]) == (steps["revisions"]["nominal"], applied["op_id"])
    delta = steps["counter_delta:nominal"]
    assert delta["bl-lab-host"] >= 2 and delta["wl-lab-allowed"] >= 2
    probes = steps["probes:nominal"]
    assert probes["external_blocked"]["ok"] and probes["agent_blocked"]["outcome"] == "timeout"
    assert steps["e6_trace:conflict"]["plan"]["install_order"] == []


def test_recovery_never_touches_wrong_namespace_or_foreign_tables(lab) -> None:
    s = lab["scenarios"]
    assert s["T06_foreign_table_during_recovery"] | {"resumed_outcome": None} == {
        "recovery": "foreign_table",
        "apply": "recovery_required",
        "cleanup": "recovery_required",
        "foreign_untouched": True,
        "resumed_outcome": None,
        "resumed_consistent": True,
        "resumed_effective": "r0001",
    }
    assert set(s["T05_foreign_table_ordinary"].values()) == {False, "foreign_table", True}
    assert s["T05_foreign_table_ordinary"]["untouched"]
    recreated = s["T07_T29_recreated_namespace"]
    assert recreated["recovery"] == "netns_changed" and recreated["nothing_restored_in_new_netns"]
    assert recreated["apply_blocked"] == "recovery_required" and recreated["rebind"] == "rebound"
    assert recreated["voluntary_apply_new"] == "applied" and recreated["installed_in_new_netns"]
    assert recreated["original_netns_stray_cleaned"] == "cleaned"
    assert s["T08_host_netns"] == {
        "status": "scope_host_netns",
        "cleanup": "scope_host_netns",
        "host_unchanged": True,
    }
    swapped = s["netns_substituted_during_apply"]
    assert swapped["result"] == "failed_restored" and swapped["nothing_in_other_netns"]
    assert lab["foreign_table_preserved"] and lab["host_sim_ruleset_preserved"]


def test_crashes_unknown_kernel_and_failed_restore_are_explicit(lab) -> None:
    s = lab["scenarios"]
    crash = s["T09_crash_between_kernel_and_record"]
    assert crash["crash_raised"] and crash["reconciled_applied"]
    assert crash["generation_after_reopen"] == crash["retry_generation"] == 1
    assert crash["retry_replayed"] and crash["T17_historical_flag"]
    assert crash["T17_current_effective"] == "r0002"
    unknown = s["T10_owned_table_unexpected"]
    assert unknown["kernel_consistent"] and unknown["generation_unchanged"]
    failed = s["T11_restore_unverified"]
    assert (failed["ok"], failed["result"], failed["recovery"]) == (
        False,
        "failed_unverified",
        "restore_unverified",
    )
    assert failed["kernel_consistent"] is False and failed["recovery_after_repair"] is None
    # Con restore_unverified abierto y la ruta en otro namespace, nada se escribe allí.
    assert failed["M1_other_netns_recovery"] == "netns_changed"
    assert failed["recovery_when_netns_back"] == "restore_unverified"
    assert failed["M1_other_netns_cleanup"] == "recovery_required"
    assert failed["M1_other_netns_untouched"]
    assert s["crash_after_commit"] == {
        "retry_replayed": True,
        "retry_result": "applied",
        "generation": 1,
    }
    legacy = s["T25_legacy_state"]
    assert legacy["migrated_binding_source"] == "kernel_header"
    assert legacy["legacy_pending_recovery"] == "legacy_unbound" and legacy["rebind"] == "rebound"
    assert s["unauthorized_uid"] == "unauthorized"

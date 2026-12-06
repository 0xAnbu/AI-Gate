"""E7 con kernel y nftables reales, sin sudo, en un namespace de usuario.

Ejecuta ``scripts/e7_userns_lab.py`` bajo ``unshare -rnm``: topología de dos namespaces con
veth, fixture HTTP en dos puertos, FIXTURE del agente con un hijo, tabla ajena y el núcleo
privilegiado usado a través de la fachada de E8. Se omite (con motivo) donde el sistema no
permite namespaces de usuario sin privilegios o falta ``nft`` (p. ej. runners con AppArmor
``apparmor_restrict_unprivileged_userns``). No sustituye a la validación con sudo.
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
            str(ROOT / "scripts/e7_userns_lab.py"),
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
    assert len(lab["walkthrough"]["checks"]) >= 16


def test_trace_from_scope_to_counters(lab) -> None:
    steps = {s["step"]: s["data"] for s in lab["walkthrough"]["timeline"]}
    applied = steps["apply:nominal"]
    assert applied["scope"]["provenance"] == "verified"
    assert any(m["descendant"] for m in applied["scope"]["descendants"])
    assert applied["verification"]["kernel_header"]["revision"] == steps["revisions"]["nominal"]
    delta = steps["counter_delta:nominal"]
    assert delta["bl-lab-host"] >= 2 and delta["wl-lab-allowed"] >= 2
    probes = steps["probes:nominal"]
    assert probes["external_blocked"]["ok"] and probes["agent_blocked"]["outcome"] == "timeout"


def test_failures_restarts_and_isolation(lab) -> None:
    s = lab["scenarios"]
    crash = s["crash_between_kernel_and_record"]
    assert s["crash_raised"] and crash["reconciled"]["applied"]
    assert crash["consistent_after_reopen"] and crash["retry_replayed"]
    unknown = s["unknown_kernel_restores_last_good"]
    assert (
        unknown["consistent"]
        and unknown["intruder_removed"]
        and not unknown["reconciled"]["applied"]
    )
    assert (
        s["netns_substituted"]["result"] == "failed_restored"
        and s["netns_substituted"]["kernel_restored"]
    )
    assert s["host_netns_rejected"]["code"] == "scope_host_netns"
    assert s["unauthorized_uid"]["code"] == "unauthorized"
    assert (
        s["uncertain_table"]["error"]["code"] == "foreign_table"
        and s["uncertain_table"]["untouched"]
    )
    assert lab["foreign_table_preserved"] and lab["host_sim_ruleset_preserved"]

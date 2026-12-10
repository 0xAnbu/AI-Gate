"""Consola web con kernel y nftables reales, sin sudo: el recorrido de la consola en un userns.

Ejecuta ``scripts/userns_lab.py walkthrough`` bajo ``unshare -rnm``: los mismos servicios
que usa la web (confirmación persistida, envío idempotente, verificación con sondas fijas) contra
el núcleo del helper con ``nft`` real. Se omite donde no hay namespaces de usuario. No sustituye
a la validación con el helper instalado vía sudo ni a la prueba en navegador.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from tests.unit.test_enforcement_userns import SKIP

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def walkthrough(tmp_path_factory) -> dict:
    if SKIP:
        pytest.skip(SKIP)
    out = tmp_path_factory.mktemp("e8") / "evidence.json"
    result = subprocess.run(
        [
            "unshare",
            "-rnm",
            "--fork",
            sys.executable,
            str(ROOT / "scripts/userns_lab.py"),
            "walkthrough",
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


def test_console_walkthrough_passes_every_check(walkthrough) -> None:
    failed = [c for c in walkthrough["checks"] if not c["passed"]]
    assert failed == []
    criteria = {c["criterion"] for c in walkthrough["checks"]}
    assert {"F17", "F18", "F19", "F20", "F21/F23", "F22", "F29", "F31", "F33", "F37"} <= criteria


def test_block_verdict_requires_the_full_evidence_chain(walkthrough) -> None:
    steps = {s["step"]: s["data"] for s in walkthrough["timeline"]}
    evidence = steps["verify:applied"]
    block = next(v for v in evidence["verdicts"] if v["kind"] == "block")
    assert block["verified"] and block["baseline"] is not None
    assert evidence["stable"] and evidence["correlation"]["state"] == "reconciled"
    assert evidence["counter_delta"]["bl-lab-host"] >= 2
    assert evidence["probes"]["external_blocked"]["http_status"] == 200
    assert {evidence["probes"][k]["outcome"] for k in ("agent_blocked", "child_blocked")} == {
        "timeout"
    }

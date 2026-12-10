#!/usr/bin/env python3
"""Recorrido del laboratorio de red como usuario ordinario contra el helper instalado (sin sudo).

Precondiciones (una vez, el operador con sudo): ``sudo scripts/enforcer_install.sh install``
y ``sudo scripts/lab_setup.sh up``. Después, como el usuario autorizado::

    .venv/bin/python scripts/lab_demo.py preflight
    .venv/bin/python scripts/lab_demo.py run --out lab-evidence.json
    .venv/bin/python scripts/lab_demo.py extract lab-evidence.json   # resumen, sin re-ejecutar

``run`` arranca el fixture HTTP en 10.203.7.1:18080 y :18443, crea un almacén de revisiones
temporal, guarda dos revisiones explícitas de laboratorio y recorre: línea base, preview,
aplicación, sondas desde el agente, su hijo y un control externo con contadores, reintentos,
rechazos, sustitución por una revisión con conflicto, rollback, reapertura y cleanup. Toda
llamada privilegiada pasa por ``EnforcementClient`` + ``SudoTransport``, la fachada de la
consola web.
Sale con 0 solo si todas las comprobaciones pasan. ``preflight`` y ``run`` exigen que la
versión del helper instalado (``helper_version``) sea la del checkout que se valida.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from aigate.enforcement import demo  # noqa: E402
from aigate.enforcement.client import (  # noqa: E402
    EnforcementClient,
    EnforcementUnavailable,
    SudoTransport,
)
from aigate.enforcement.helper import HELPER_VERSION  # noqa: E402
from aigate.policy.store import PolicyStore  # noqa: E402


def git(*args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(ROOT), *args], capture_output=True, text=True, check=False
    )
    return result.stdout.strip() if result.returncode == 0 else "desconocido"


def provenance() -> dict[str, Any]:
    return {
        "git_head": git("rev-parse", "HEAD"),
        "git_branch": git("rev-parse", "--abbrev-ref", "HEAD"),
        "enforcement_dirty": git("status", "--porcelain", "--", "src/aigate/enforcement") != "",
        "checkout_helper_version": HELPER_VERSION,
    }


def lab_config(run_dir: Path) -> demo.LabConfig:
    return demo.LabConfig(
        agent_socket=run_dir / "agent.sock",
        agent_info=run_dir / "agent.json",
        fixture_server=ROOT / "fixtures" / "fixture_server.py",
    )


def preflight(cfg: demo.LabConfig, store_dir: Path) -> int:
    problems = []
    if not cfg.agent_info.exists():
        problems.append(f"falta {cfg.agent_info}: ejecuta 'sudo scripts/lab_setup.sh up'")
    store = PolicyStore(store_dir)
    store.init()
    print(json.dumps(provenance(), indent=2))
    try:
        status = EnforcementClient(store, demo.AGENT, SudoTransport()).status()
        print(json.dumps(status, indent=2, ensure_ascii=False))
        if not status.get("ok"):
            problems.append(f"el helper responde con error: {status.get('error')}")
        if status.get("helper_version") != HELPER_VERSION:
            problems.append(
                f"helper instalado {status.get('helper_version')} ≠ checkout {HELPER_VERSION}: "
                "'sudo scripts/enforcer_install.sh install'"
            )
        if status.get("current", {}).get("recovery"):
            problems.append(f"recuperación pendiente: {status['current']['recovery']}")
    except EnforcementUnavailable as error:
        problems.append(f"{error.code}: {error} — ¿'sudo scripts/enforcer_install.sh install'?")
    for problem in problems:
        print(f"PREFLIGHT: {problem}", file=sys.stderr)
    print("PREFLIGHT OK" if not problems else "PREFLIGHT FALLA")
    return 0 if not problems else 1


def extract(path: Path) -> int:
    """Summarize saved evidence (what the operator returns) without touching the kernel."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    data = raw.get("walkthrough", raw)  # evidencia userns: recorrido + escenarios
    checks = data.get("checks", [])
    steps = {s["step"]: s["data"] for s in data.get("timeline", [])}
    applied = steps.get("apply:nominal", {})
    final = steps.get("status:final", {})
    summary = {
        "passed": data.get("passed"),
        "environment": raw.get("environment", data.get("environment")),
        "provenance": data.get("provenance"),
        "helper_version": applied.get("helper_version"),
        "checks": f"{sum(c['passed'] for c in checks)}/{len(checks)}",
        "failed_checks": [c["check"] for c in checks if not c["passed"]],
        "namespace": applied.get("namespace"),
        "applied": {k: applied.get(k) for k in ("result", "op_id", "kernel_consistent")},
        "kernel_header": steps.get("status:after_nominal_probes", {})
        .get("kernel", {})
        .get("header"),
        "counter_delta": steps.get("counter_delta:nominal"),
        "rejections": {k: (v or {}).get("code") for k, v in steps.get("rejections", {}).items()},
        "final": {
            "kernel_consistent": final.get("kernel_consistent"),
            "table_exists": final.get("kernel", {}).get("exists"),
            "token": final.get("current", {}).get("token"),
        },
    }
    if "scenarios" in raw:
        summary["scenarios"] = raw["scenarios"]
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0 if data.get("passed") else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("command", choices=("preflight", "run", "extract"))
    parser.add_argument("evidence", nargs="?", help="JSON de evidencias (solo extract)")
    parser.add_argument("--run-dir", default=f"/run/user/{os.getuid()}/aigate-e7")
    parser.add_argument(
        "--store", default=None, help="almacén de revisiones (por defecto temporal)"
    )
    parser.add_argument("--out", default=None, help="fichero JSON de evidencias")
    args = parser.parse_args(argv)
    if args.command == "extract":
        if not args.evidence:
            parser.error("extract necesita el fichero de evidencias")
        return extract(Path(args.evidence))
    cfg = lab_config(Path(args.run_dir))
    store_dir = Path(args.store) if args.store else None
    if args.command == "preflight":
        # Almacén temporal: preflight no debe crear el directorio del laboratorio (/run/user/<uid>/
        # aigate-e7), que «lab_setup.sh up» exige inexistente.
        with tempfile.TemporaryDirectory(prefix="aigate-preflight-") as tmp:
            return preflight(cfg, store_dir or Path(tmp) / "store")
    origin = provenance()
    try:
        installed = SudoTransport().call({"op": "status", "agent": demo.AGENT, "request_id": "v"})
    except EnforcementUnavailable as error:
        print(f"laboratorio de red: helper no disponible ({error.code}): {error}", file=sys.stderr)
        return 1
    if installed.get("helper_version") != HELPER_VERSION:
        print(
            f"laboratorio de red: helper instalado {installed.get('helper_version')} "
            f"≠ checkout {HELPER_VERSION}; "
            "reinstalar antes de validar",
            file=sys.stderr,
        )
        return 1
    result = demo.run(cfg, SudoTransport(), store_dir, reopen=SudoTransport)
    result["environment"] = "laboratorio privilegiado: helper vía sudo, namespace aigate-e7 real"
    result["provenance"] = origin | {"installed_helper_version": installed["helper_version"]}
    text = json.dumps(result, indent=2, ensure_ascii=False)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(demo.summary(result))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

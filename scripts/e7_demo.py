#!/usr/bin/env python3
"""Recorrido E7 como usuario ordinario contra el helper instalado (sin sudo interactivo).

Precondiciones (una vez, el operador con sudo): ``sudo scripts/enforcer_install.sh install``
y ``sudo scripts/e7_lab.sh up``. Después, como el usuario autorizado::

    .venv/bin/python scripts/e7_demo.py preflight
    .venv/bin/python scripts/e7_demo.py run --out e7-evidence.json

``run`` arranca el fixture HTTP en 10.203.7.1:18080 y :18443, crea un almacén de revisiones
temporal, guarda dos revisiones explícitas de laboratorio y recorre: línea base, preview,
aplicación, sondas desde el agente, su hijo y un control externo con contadores, reintentos,
rechazos, sustitución por una revisión con conflicto, rollback, reapertura y cleanup. Toda
llamada privilegiada pasa por ``EnforcementClient`` + ``SudoTransport``, la fachada de E8.
Sale con 0 solo si todas las comprobaciones pasan.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from aigate.enforcement import demo  # noqa: E402
from aigate.enforcement.client import (  # noqa: E402
    EnforcementClient,
    EnforcementUnavailable,
    SudoTransport,
)
from aigate.policy.store import PolicyStore  # noqa: E402


def lab_config(run_dir: Path) -> demo.LabConfig:
    return demo.LabConfig(
        agent_socket=run_dir / "agent.sock",
        agent_info=run_dir / "agent.json",
        fixture_server=ROOT / "fixtures" / "fixture_server.py",
    )


def preflight(cfg: demo.LabConfig, store_dir: Path) -> int:
    problems = []
    if not cfg.agent_info.exists():
        problems.append(f"falta {cfg.agent_info}: ejecuta 'sudo scripts/e7_lab.sh up'")
    store = PolicyStore(store_dir)
    store.init()
    try:
        status = EnforcementClient(store, demo.AGENT, SudoTransport()).status()
        print(json.dumps(status, indent=2, ensure_ascii=False))
        if not status.get("ok"):
            problems.append(f"el helper responde con error: {status.get('error')}")
    except EnforcementUnavailable as error:
        problems.append(f"{error} — ¿'sudo scripts/enforcer_install.sh install'?")
    for problem in problems:
        print(f"PREFLIGHT: {problem}", file=sys.stderr)
    print("PREFLIGHT OK" if not problems else "PREFLIGHT FALLA")
    return 0 if not problems else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("command", choices=("preflight", "run"))
    parser.add_argument("--run-dir", default=f"/run/user/{os.getuid()}/aigate-e7")
    parser.add_argument(
        "--store", default=None, help="almacén de revisiones (por defecto temporal)"
    )
    parser.add_argument("--out", default=None, help="fichero JSON de evidencias")
    args = parser.parse_args(argv)
    cfg = lab_config(Path(args.run_dir))
    store_dir = Path(args.store) if args.store else None
    if args.command == "preflight":
        return preflight(cfg, store_dir or Path(args.run_dir) / "preflight-store")
    result = demo.run(cfg, SudoTransport(), store_dir, reopen=SudoTransport)
    result["environment"] = "laboratorio privilegiado: helper vía sudo, namespace aigate-e7 real"
    text = json.dumps(result, indent=2, ensure_ascii=False)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(demo.summary(result))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

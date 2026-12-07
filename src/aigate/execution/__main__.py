"""CLI de identidad de ejecución: ``python -m aigate.execution <subcomando>``.

    launch --record F --agent NOMBRE [--provider P] [--route R] [--netns NS] -- CMD...
    verify --record F [--json]
    show   --record F
    stop   --record F

``launch`` lanza ``CMD`` dentro de un scope cgroup v2 transitorio propio, comprueba la
pertenencia **antes** de dar la ejecución por acreditada y, si no la puede comprobar, detiene
su propio scope y falla: un contexto no comprobado nunca se presenta como seguro.

Códigos de salida: 0 acreditado/ok, 1 no acreditado (``verify``), 2 error de registro o de
entorno, 3 entorno sin soporte (``UNSUPPORTED``), 4 lanzamiento no acreditado (scope detenido).
"""

from __future__ import annotations

import argparse
import json
import secrets
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from aigate.enforcement.scope import read_stat

from .cgroup import MIN_SYSTEMD, detect, scope_command, systemd_version, unit_name
from .identity import (
    IdentityError,
    Observation,
    build_record,
    load_record,
    netns_identity,
    now_iso,
    read_cgroup_path,
    save_record,
    summarize,
    verify,
)

PIDFILE_TIMEOUT: float = 10.0


def _json_line(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, sort_keys=True), flush=True)


def _read_pidfile(path: Path, process: subprocess.Popen, timeout: float) -> int | None:
    """PID del payload, o ``None`` si el scope murió o no lo escribió a tiempo."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            text = path.read_text().strip()
        except OSError:
            text = ""
        if text.isdigit():
            return int(text)
        if process.poll() is not None:
            return None
        time.sleep(0.02)
    return None


def _stop_unit(unit: str) -> int:
    result = subprocess.run(
        ["systemctl", "--user", "stop", unit], capture_output=True, text=True, check=False
    )
    if result.returncode != 0 and "not loaded" in result.stderr:  # ya retirada por --collect
        return 0
    if result.returncode != 0:
        print(f"no se pudo detener {unit}: {result.stderr.strip()}", file=sys.stderr)
    return result.returncode


def _launch(args: argparse.Namespace) -> int:
    support = detect()
    if not support.ok:
        _json_line({"ok": False, "status": "UNSUPPORTED", "reason": support.reason})
        return 3
    version = systemd_version()
    if version is None or version < MIN_SYSTEMD:
        _json_line(
            {
                "ok": False,
                "status": "UNSUPPORTED",
                "reason": f"systemd-run {version} < {MIN_SYSTEMD}: sin --expand-environment",
            }
        )
        return 3
    execution_id = args.execution_id or secrets.token_hex(8)
    unit = unit_name(execution_id)
    record_path = Path(args.record).expanduser()
    pidfile = record_path.parent / f".{execution_id}.pid"
    record_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    pidfile.unlink(missing_ok=True)
    payload = [
        "/bin/sh",
        "-c",
        'printf %s "$$" > "$1"; shift; exec "$@"',
        "aigate-pid",
        str(pidfile),
    ]
    wrapped = (["ip", "netns", "exec", args.netns, "--"] if args.netns else []) + args.command
    argv = scope_command(execution_id, payload + wrapped)
    print(f"execution {execution_id}: {unit}", file=sys.stderr)
    process = subprocess.Popen(argv)
    try:
        pid = _read_pidfile(pidfile, process, PIDFILE_TIMEOUT)
        if pid is None:
            _stop_unit(unit)
            _json_line({"ok": False, "status": "UNAVAILABLE", "reason": "sin pid del scope"})
            return 4
        try:
            _, ticks, _ = read_stat(pid, Path("/proc"))
            path = read_cgroup_path(pid)
            netns = netns_identity(pid)
        except OSError as error:
            # Murió antes de poder observarlo: no se acredita nada y se retira el scope propio.
            _stop_unit(unit)
            status = "NOT_RUNNING" if isinstance(error, FileNotFoundError) else "UNAVAILABLE"
            _json_line({"ok": False, "status": status, "reason": f"proceso {pid}: {error}"})
            return 4
        if path is None:
            _stop_unit(unit)
            _json_line({"ok": False, "status": "UNAVAILABLE", "reason": "sin cgroup legible"})
            return 4
        record = build_record(
            execution_id=execution_id,
            agent={"name": args.agent, "provider": args.provider, "route": args.route},
            pid=pid,
            start_time_ticks=ticks,
            cgroup_path=path,
            namespace_name=args.netns or "(namespace actual)",
            namespace_identity=netns,
            status="VERIFIED",
            reason="launch_pending_observation",
        )
        observation = verify(record)
        record["verification"] = {
            "status": observation.status,
            "observed_at": observation.observed_at,
            "reason": observation.reason,
        }
        if not observation.verified:
            _stop_unit(unit)
            _json_line({"ok": False, "execution_id": execution_id} | observation.as_dict())
            return 4
        save_record(record_path, record)
        _json_line(
            {
                "ok": True,
                "execution_id": execution_id,
                "record": str(record_path),
                "unit": unit,
            }
            | observation.as_dict()
        )
        code = process.wait()
        final = verify(record)
        _json_line({"execution_id": execution_id, "exit_code": code, "final": final.as_dict()})
        return code
    finally:
        pidfile.unlink(missing_ok=True)


def _verify(args: argparse.Namespace) -> int:
    try:
        record = load_record(Path(args.record).expanduser())
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    observation: Observation = verify(record)
    if args.json:
        _json_line({"status": observation.status} | summarize(record, observation))
    else:
        print(f"{observation.status}: {observation.reason} (observado {observation.observed_at})")
        print(
            f"ejecución {record['execution_id']} · agente {record['agent']['name']} · "
            f"unit {record['cgroup']['identity']} · procesos {observation.processes}"
        )
    if observation.status == "UNSUPPORTED":
        return 3
    return 0 if observation.verified else 1


def _show(args: argparse.Namespace) -> int:
    try:
        record = load_record(Path(args.record).expanduser())
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    print(json.dumps(summarize(record, verify(record)), indent=2, sort_keys=True))
    return 0


def _stop(args: argparse.Namespace) -> int:
    try:
        record = load_record(Path(args.record).expanduser())
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    unit = unit_name(record["execution_id"])  # derivada del id: nunca del registro libre
    code = _stop_unit(unit)
    observation = verify(record)
    _json_line(
        {"unit": unit, "stopped": code == 0, "observed_at": now_iso()} | observation.as_dict()
    )
    return 0 if code == 0 else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m aigate.execution", description=__doc__)
    sub = parser.add_subparsers(dest="subcommand", required=True)

    launch = sub.add_parser("launch", help="lanzar y acreditar un agente en un scope propio")
    launch.add_argument("--record", required=True, help="ruta del registro JSON (0600)")
    launch.add_argument("--agent", required=True, help="nombre configurado del agente")
    launch.add_argument("--provider", default="")
    launch.add_argument("--route", default="")
    launch.add_argument("--netns", default=None, help="network namespace autorizado")
    launch.add_argument("--execution-id", default=None, help="16 hex (por defecto aleatorio)")
    launch.add_argument("command", nargs=argparse.REMAINDER)
    launch.set_defaults(handler=_launch)

    check = sub.add_parser("verify", help="observar ahora la validez de un registro")
    check.add_argument("--record", required=True)
    check.add_argument("--json", action="store_true")
    check.set_defaults(handler=_verify)

    show = sub.add_parser("show", help="registro + observación actual, en JSON")
    show.add_argument("--record", required=True)
    show.set_defaults(handler=_show)

    stop = sub.add_parser("stop", help="detener el scope propio de un registro")
    stop.add_argument("--record", required=True)
    stop.set_defaults(handler=_stop)

    args = parser.parse_args(argv)
    if args.subcommand == "launch":
        # argparse REMAINDER conserva el separador ``--``; se retira para no pasarlo al hijo.
        args.command = list(args.command)
        if args.command and args.command[0] == "--":
            args.command = args.command[1:]
        if not args.command:
            parser.error("launch requiere un comando tras --")
    return int(args.handler(args))


if __name__ == "__main__":
    raise SystemExit(main())

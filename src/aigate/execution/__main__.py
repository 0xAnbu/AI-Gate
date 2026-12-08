"""CLI de identidad de ejecución: ``python -m aigate.execution <subcomando>``.

    launch --record F --agent NOMBRE [--provider P] [--route R] [--netns NS] -- CMD...
    verify --record F [--json]
    show   --record F
    stop   --record F

El backend lo decide la plataforma: en Linux, un scope cgroup v2 transitorio
(:mod:`aigate.execution.cgroup`); en Windows, un Job Object con nombre propio
(:mod:`aigate.execution.winidentity`). ``--netns`` solo tiene sentido en Linux.

``launch`` lanza ``CMD`` dentro de un ámbito propio, comprueba la pertenencia **antes** de
dar la ejecución por acreditada y, si no la puede comprobar, retira su propio ámbito y falla:
un contexto no comprobado nunca se presenta como seguro. Mientras el agente vive, ``launch``
espera su salida porque es quien sostiene el ámbito (en Windows, cerrar el job lo mataría).

``verify``/``show``/``stop`` aceptan también el registro de la otra plataforma: se puede
*mostrar* (la observación resulta ``UNAVAILABLE`` sin el kernel correspondiente), nunca
acreditar.

Códigos de salida: 0 acreditado/ok, 1 no acreditado (``verify``), 2 error de registro o de
entorno, 3 entorno sin soporte (``UNSUPPORTED``), 4 lanzamiento no acreditado (ámbito
retirado).
"""

from __future__ import annotations

import argparse
import json
import secrets
import subprocess
import sys
import time
from pathlib import Path
from types import ModuleType
from typing import Any

from aigate.enforcement.scope import read_stat
from aigate.platform import WINDOWS, enable_utf8_stdio, winjob
from aigate.platform import backend as platform_backend

from . import identity, winidentity
from .cgroup import MIN_SYSTEMD, detect, scope_command, systemd_version, unit_name
from .identity import (
    IdentityError,
    build_record,
    netns_identity,
    now_iso,
    read_cgroup_path,
    save_record,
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


def _record_backend(path: Path) -> ModuleType:
    """Módulo que entiende el registro de ``path``, según el campo ``format`` del propio registro.

    Ver un registro de otro host es legítimo (la observación dirá ``UNAVAILABLE`` sin el kernel
    que le corresponde); acreditarlo no. Lanzar siempre usa el backend de la plataforma.
    """
    try:
        document = json.loads(Path(path).expanduser().read_text(encoding="utf-8"))
    except OSError, ValueError:
        return winidentity if WINDOWS else identity
    if isinstance(document, dict) and document.get("format") == winidentity.FORMAT:
        return winidentity
    return identity


def _record_label(records: ModuleType) -> str:
    """Backend que entiende el registro consultado (puede no ser el de esta plataforma)."""
    return "windows" if records is winidentity else "linux"


def _scope_label(records: ModuleType, record: dict[str, Any]) -> str:
    """Etiqueta del ámbito propio: la unidad de Linux o el job de Windows."""
    if records is winidentity:
        return f"job {record['job']}"
    return f"unit {record['cgroup']['identity']}"


def _launch(args: argparse.Namespace) -> int:
    support = detect()
    if not support.ok:
        _json_line(
            {
                "ok": False,
                "backend": platform_backend(),
                "status": "UNSUPPORTED",
                "reason": support.reason,
            }
        )
        return 3
    version = systemd_version()
    if version is None or version < MIN_SYSTEMD:
        _json_line(
            {
                "ok": False,
                "backend": platform_backend(),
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
            _json_line(
                {
                    "ok": False,
                    "backend": platform_backend(),
                    "status": "UNAVAILABLE",
                    "reason": "sin pid del scope",
                }
            )
            return 4
        try:
            _, ticks, _ = read_stat(pid, Path("/proc"))
            path = read_cgroup_path(pid)
            netns = netns_identity(pid)
        except OSError as error:
            # Murió antes de poder observarlo: no se acredita nada y se retira el scope propio.
            _stop_unit(unit)
            status = "NOT_RUNNING" if isinstance(error, FileNotFoundError) else "UNAVAILABLE"
            _json_line(
                {
                    "ok": False,
                    "backend": platform_backend(),
                    "status": status,
                    "reason": f"proceso {pid}: {error}",
                }
            )
            return 4
        if path is None:
            _stop_unit(unit)
            _json_line(
                {
                    "ok": False,
                    "backend": platform_backend(),
                    "status": "UNAVAILABLE",
                    "reason": "sin cgroup legible",
                }
            )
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
            _json_line(
                {"ok": False, "backend": platform_backend(), "execution_id": execution_id}
                | observation.as_dict()
            )
            return 4
        save_record(record_path, record)
        _json_line(
            {
                "ok": True,
                "backend": platform_backend(),
                "execution_id": execution_id,
                "record": str(record_path),
                "unit": unit,
            }
            | observation.as_dict()
        )
        code = process.wait()
        final = verify(record)
        _json_line(
            {
                "backend": platform_backend(),
                "execution_id": execution_id,
                "exit_code": code,
                "final": final.as_dict(),
            }
        )
        return code
    finally:
        pidfile.unlink(missing_ok=True)


def _win_launch(args: argparse.Namespace) -> int:
    """Lanza el agente dentro de un Job Object propio y lo acredita observándolo."""
    support = winidentity.support()
    if not support.ok:
        _json_line(
            {
                "ok": False,
                "backend": platform_backend(),
                "status": "UNAVAILABLE",
                "reason": support.reason,
            }
        )
        return 3
    execution_id = args.execution_id or secrets.token_hex(8)
    record_path = Path(args.record).expanduser()
    try:
        name = winjob.job_name(execution_id)
        job = winjob.create_job(name)
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 2
    except winjob.JobError as error:
        _json_line(
            {
                "ok": False,
                "backend": platform_backend(),
                "status": "UNAVAILABLE",
                "reason": str(error),
            }
        )
        return 3
    print(f"execution {execution_id}: {name}", file=sys.stderr)
    try:
        started = winjob.launch(args.command, job)
        record = winidentity.build_record(
            execution_id=execution_id,
            agent={"name": args.agent, "provider": args.provider, "route": args.route},
            command=args.command[0],
            sid=winidentity.scope_sid(started["pid"]),
            pid=started["pid"],
            starttime=started["creation_time"],
            members=winidentity.members_of(job),
            status="ACTIVE",
            reason="launch_pending_observation",
        )
        observation = winidentity.verify(record)
        record["status"] = observation.status
        record["reason"] = observation.reason
        if not observation.verified:
            winjob.terminate_job(job)
            _json_line(
                {"ok": False, "backend": platform_backend(), "execution_id": execution_id}
                | observation.as_dict()
            )
            return 4
        winidentity.save_record(record_path, record)
        _json_line(
            {
                "ok": True,
                "backend": platform_backend(),
                "execution_id": execution_id,
                "record": str(record_path),
                "job": name,
            }
            | observation.as_dict()
        )
        code = winjob.wait(started["pid"])
        final = winidentity.verify(record)
        _json_line(
            {
                "backend": platform_backend(),
                "execution_id": execution_id,
                "exit_code": code,
                "final": final.as_dict(),
            }
        )
        return int(code or 0)
    except (IdentityError, OSError, winjob.JobError) as error:
        print(str(error), file=sys.stderr)
        return 2
    finally:
        try:
            winjob.close(job)
        except winjob.JobError:  # el handle ya no es utilizable: nada que cerrar
            pass


def _verify(args: argparse.Namespace) -> int:
    path = Path(args.record).expanduser()
    records = _record_backend(path)
    try:
        record = records.load_record(path)
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    observation = records.verify(record)
    if args.json:
        _json_line(
            {"status": observation.status, "backend": _record_label(records)}
            | records.summarize(record, observation)
        )
    else:
        print(f"{observation.status}: {observation.reason} (observado {observation.observed_at})")
        print(
            f"ejecución {record['execution_id']} · agente {record['agent']['name']} · "
            f"{_scope_label(records, record)} · procesos {observation.processes}"
        )
    if observation.status == "UNSUPPORTED":
        return 3
    return 0 if observation.verified else 1


def _show(args: argparse.Namespace) -> int:
    path = Path(args.record).expanduser()
    records = _record_backend(path)
    try:
        record = records.load_record(path)
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    summary = {"backend": _record_label(records)} | records.summarize(
        record, records.verify(record)
    )
    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0


def _win_stop(record: dict[str, Any]) -> int:
    """Termina el job del registro (``KILL_ON_JOB_CLOSE`` no basta: el handle puede vivirlo)."""
    name = record["job"]
    stopped = False
    try:
        job = winjob.open_job(name)
        try:
            winjob.terminate_job(job)
            stopped = True
        finally:
            winjob.close(job)
    except (ValueError, winjob.JobError) as error:
        print(f"no se pudo detener {name}: {error}", file=sys.stderr)
    observation = winidentity.verify(record)
    _json_line(
        {
            "backend": platform_backend(),
            "job": name,
            "stopped": stopped,
            "observed_at": now_iso(),
        }
        | observation.as_dict()
    )
    return 0 if stopped else 1


def _stop(args: argparse.Namespace) -> int:
    path = Path(args.record).expanduser()
    records = _record_backend(path)
    try:
        record = records.load_record(path)
    except IdentityError as error:
        print(str(error), file=sys.stderr)
        return 2
    if records is winidentity:
        return _win_stop(record)
    unit = unit_name(record["execution_id"])  # derivada del id: nunca del registro libre
    code = _stop_unit(unit)
    observation = verify(record)
    _json_line(
        {
            "backend": platform_backend(),
            "unit": unit,
            "stopped": code == 0,
            "observed_at": now_iso(),
        }
        | observation.as_dict()
    )
    return 0 if code == 0 else 1


def main(argv: list[str] | None = None) -> int:
    enable_utf8_stdio()
    parser = argparse.ArgumentParser(prog="python -m aigate.execution", description=__doc__)
    sub = parser.add_subparsers(dest="subcommand", required=True)

    launch = sub.add_parser("launch", help="lanzar y acreditar un agente en un ámbito propio")
    launch.add_argument("--record", required=True, help="ruta del registro JSON (0600)")
    launch.add_argument("--agent", required=True, help="nombre configurado del agente")
    launch.add_argument("--provider", default="")
    launch.add_argument("--route", default="")
    launch.add_argument("--netns", default=None, help="network namespace autorizado (Linux)")
    launch.add_argument("--execution-id", default=None, help="16 hex (por defecto aleatorio)")
    launch.add_argument("command", nargs=argparse.REMAINDER)
    launch.set_defaults(handler=_win_launch if WINDOWS else _launch)

    check = sub.add_parser("verify", help="observar ahora la validez de un registro")
    check.add_argument("--record", required=True)
    check.add_argument("--json", action="store_true")
    check.set_defaults(handler=_verify)

    show = sub.add_parser("show", help="registro + observación actual, en JSON")
    show.add_argument("--record", required=True)
    show.set_defaults(handler=_show)

    stop = sub.add_parser("stop", help="detener el ámbito propio de un registro")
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

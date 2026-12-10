"""Interfaz de línea de órdenes del orquestador (la ayuda la imprime ``linux-aigate.sh``).

Códigos de salida: ``0`` correcto, ``1`` fallo operativo (con causa y acción), ``2`` uso incorrecto.
Solo se aceptan las seis órdenes del producto y la única opción pública es ``up --user``: no hay
variantes por laboratorio, por agente ni por revisión, porque el ciclo de vida es uno.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass

from . import paths
from .context import build_context
from .runtime import AdminError, Busy, Journal, Lock, State

USAGE = "uso: sudo ./linux-aigate.sh up --user NOMBRE | down | update | shell | status | verify"

COMMANDS = ("up", "down", "update", "shell", "status", "verify")


class UsageError(AdminError):
    pass


@dataclass(frozen=True)
class Options:
    user: str | None = None
    assume_yes: bool = False


def parse(argv: list[str]) -> tuple[str, Options]:
    if not argv:
        raise UsageError("falta el comando", action=USAGE)
    command = argv[0]
    if command not in COMMANDS:
        raise UsageError(f"comando no admitido: {command!r}", action=USAGE)
    user: str | None = None
    assume_yes = False
    rest = list(argv[1:])
    while rest:
        item = rest.pop(0)
        if item == "--user":
            if command != "up":
                raise UsageError("--user solo se admite en 'up'", action=USAGE)
            if not rest:
                raise UsageError("--user necesita un nombre", action=USAGE)
            user = rest.pop(0)
        elif item.startswith("--user="):
            if command != "up":
                raise UsageError("--user solo se admite en 'up'", action=USAGE)
            user = item.split("=", 1)[1]
        else:
            raise UsageError(
                f"opción no admitida: {item!r}",
                action="las órdenes no aceptan ramas, commits, tags ni URLs; " + USAGE,
            )
    return command, Options(user=user, assume_yes=assume_yes)


def _dispatch(command: str, context, options: Options) -> int:
    from .commands import down, shell, status, up, update, verify

    module = {
        "up": up,
        "down": down,
        "update": update,
        "shell": shell,
        "status": status,
        "verify": verify,
    }[command]
    return module.run(context, options)


def reconcile(context) -> None:
    """Recuperación tras una interrupción: el estado no se queda mintiendo.

    Los estados transitorios solo existen mientras el proceso vive; el *lock* se libera al morir,
    así que si vemos uno de ellos aquí es que la operación anterior se cortó. No se inventa el
    estado: se marca ``DEGRADED`` y se deja que el comando en curso (o ``status``) lo observe.
    """
    state = context.state()
    if not state.transient:
        return
    context.reporter.warn(
        f"la operación anterior ({state.command or state.state}) se interrumpió",
        f"desde {state.since}; se reconcilia con el estado real",
    )
    context.set_state(
        "DEGRADED",
        detail=f"operación {state.command or state.state} interrumpida en {state.since}",
        revision=state.revision,
    )


def main(argv: list[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    layout = paths.Layout()
    try:
        command, options = parse(arguments)
    except AdminError as error:
        _report_error(error)
        return 2
    try:
        context = build_context(layout, command)
    except AdminError as error:
        _report_error(error)
        return 1
    try:
        with Lock(layout, command):
            reconcile(context)
            result = _dispatch(command, context, options)
    except Busy as error:
        _report_error(error)
        Journal(layout).record(command, "busy", detail=error.message)
        return 1
    except AdminError as error:
        _report_error(error, log=layout.logs)
        State(
            state="FAILED" if command in ("up", "update") else context.state().state,
            command=command,
            detail=error.message,
        ).store(layout)
        Journal(layout).record(command, "failed", detail=error.message, log=context.log)
        return 1
    except KeyboardInterrupt:
        print(
            f"\n{paths.PRODUCT} · interrumpido: el estado real queda registrado; "
            "ejecuta 'status' para verlo",
            file=sys.stderr,
        )
        Journal(layout).record(command, "interrupted", log=context.log)
        return 130
    Journal(layout).record(
        command,
        "ok",
        revision=context.instance.revision if context.instance else "",
        log=context.log,
    )
    return result


def _report_error(error: AdminError, log=None) -> None:
    print(f"{paths.PRODUCT} · error: {error.message}", file=sys.stderr)
    if error.action:
        print(f"{paths.PRODUCT} · recuperación: {error.action}", file=sys.stderr)
    if log is not None:
        print(f"{paths.PRODUCT} · detalle: {log}", file=sys.stderr)


__all__ = ["main", "parse", "UsageError", "Options", "reconcile"]

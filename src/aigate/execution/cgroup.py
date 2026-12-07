"""cgroup v2: detección del entorno y construcción del lanzamiento autorizado.

Mecanismo elegido (B.3 de E9): **unidad transitoria del gestor de usuario de systemd**
(``systemd-run --user --scope``). Ventajas frente a un subárbol delegado a mano:

* el gestor de usuario ya es el único dueño de su subárbol (no se crea un segundo gestor);
* no se tocan permisos de ``/sys/fs/cgroup`` ni se habilitan controladores;
* ``systemd-run --scope`` bloquea al hijo hasta que el gestor ha confirmado la creación del
  scope, de modo que el proceso **ejecuta ya dentro** del cgroup: no hay ventana en la que
  corra código no controlado fuera del ámbito (B.3);
* ``--collect`` retira la unidad al terminar; ``stop`` de la propia unidad es la limpieza.

La pertenencia al cgroup se hereda por ``fork``/``exec`` y no se pierde al cambiar de
network namespace, así que ``ip netns exec <netns> -- <agente>`` dentro del scope conserva
ambas cosas. Este módulo no valida pertenencia (eso es :mod:`aigate.execution.identity`).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from aigate import platform

ROOT: Final = Path("/sys/fs/cgroup")
MOUNTINFO: Final = Path("/proc/self/mountinfo")
#: Prefijo de las unidades propias: una ejecución de AIGate no puede llamarse de otra forma.
UNIT_PREFIX: Final = "aigate-"
UNIT_SUFFIX: Final = ".scope"
#: 16 hex: el nombre de unidad admite solo caracteres seguros y no colisiona con `rNNNN`.
EXECUTION_ID_RE: Final = re.compile(r"^[0-9a-f]{16}$")
#: ``systemd-run`` compone un ``ExecStart`` y, sin esta opción, expande variables de entorno
#: tipo ``$VAR`` **y convierte ``$$`` en ``$``**: corrompe silenciosamente el argv del agente.
#: Requiere systemd ≥ 254; :func:`systemd_version` lo comprueba antes de lanzar.
EXPAND_ENV_FLAG: Final = "--expand-environment=no"
MIN_SYSTEMD: Final = 254


@dataclass(frozen=True)
class Support:
    """Capacidad del entorno para el mecanismo mínimo (sin privilegios adicionales)."""

    version: int
    unified: bool
    user_manager: bool
    systemd_run: bool
    reason: str

    @property
    def ok(self) -> bool:
        return self.unified and self.user_manager and self.systemd_run


def real_uid(proc: Path = Path("/proc")) -> int:
    """UID **fuera** del user namespace actual.

    Dentro de ``unshare -r`` ``os.getuid()`` devuelve 0, pero el cgroup del agente vive en
    ``user-1001.slice``. El mapeo de ``/proc/self/uid_map`` da el UID del host que corresponde
    al UID interno; sin él, la comprobación del slice propio fallaría en todo laboratorio de
    usuario.
    """
    uid = os.getuid()
    try:
        for line in (proc / "self" / "uid_map").read_text().splitlines():
            fields = line.split()
            if len(fields) != 3:
                continue
            inside, outside, count = (int(f) for f in fields)
            if inside <= uid < inside + count:
                return outside + (uid - inside)
    except OSError, ValueError:
        pass
    return uid


def _mounted_unified(mountinfo: Path) -> bool:
    try:
        text = mountinfo.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return any(
        line.rpartition(" - ")[2].split(" ")[0] == "cgroup2"
        for line in text.splitlines()
        if " - " in line
    )


def detect(
    root: Path = ROOT,
    mountinfo: Path = MOUNTINFO,
    uid: int | None = None,
    runtime_dir: str | None = None,
) -> Support:
    """¿Existe cgroup v2 unificado, gestor de usuario y ``systemd-run`` para este usuario?"""
    unified = _mounted_unified(mountinfo) and (root / "cgroup.controllers").is_file()
    uid = platform.current_uid() if uid is None else uid
    runtime = runtime_dir if runtime_dir is not None else os.environ.get("XDG_RUNTIME_DIR")
    runtime_path = Path(runtime) if runtime else Path(f"/run/user/{uid}")
    manager = (runtime_path / "systemd" / "private").exists()
    run_bin = shutil.which("systemd-run") is not None
    if not unified:
        reason = "sin cgroup v2 unificado montado (v1 no soportado)"
        version = 1 if _mounted_v1(mountinfo) else 0
    elif not manager:
        reason = f"sin gestor de usuario de systemd ({runtime_path}/systemd/private)"
        version = 2
    elif not run_bin:
        reason = "systemd-run no está en PATH"
        version = 2
    else:
        reason = "ok"
        version = 2
    return Support(version, unified, manager, run_bin, reason)


def _mounted_v1(mountinfo: Path) -> bool:
    try:
        text = mountinfo.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return any(
        line.rpartition(" - ")[2].split(" ")[0] == "cgroup"
        for line in text.splitlines()
        if " - " in line
    )


def unit_name(execution_id: str) -> str:
    """Nombre de unidad propio, derivado de un id validado (nunca de texto libre)."""
    if not EXECUTION_ID_RE.match(execution_id):
        raise ValueError(f"execution_id inválido: {execution_id!r} (16 hex)")
    return f"{UNIT_PREFIX}{execution_id}{UNIT_SUFFIX}"


def execution_id_of(path: str) -> str | None:
    """Id de ejecución si ``path`` es un cgroup de AIGate; ``None`` para el resto."""
    name = path.rstrip("/").rsplit("/", 1)[-1]
    if not (name.startswith(UNIT_PREFIX) and name.endswith(UNIT_SUFFIX)):
        return None
    candidate = name[len(UNIT_PREFIX) : -len(UNIT_SUFFIX)]
    return candidate if EXECUTION_ID_RE.match(candidate) else None


def parse_proc_cgroup(text: str) -> str | None:
    """Ruta del cgroup v2 de ``/proc/<pid>/cgroup`` (línea ``0::/ruta``); ``None`` si no hay."""
    for line in text.splitlines():
        parts = line.split(":", 2)
        if len(parts) == 3 and parts[0] == "0" and parts[1] == "" and parts[2].startswith("/"):
            return parts[2]
    return None


def authorized(path: str | None, *, unit: str, uid: int) -> bool:
    """¿Es ``path`` el cgroup del scope ``unit`` de este usuario?

    No se adivina la ruta completa (varía con la configuración del gestor): se exige que el
    último componente sea la unidad propia y que la ruta esté bajo el slice del usuario, lo
    que descarta otro usuario, otro slice o una unidad ajena.
    """
    if not path or not path.startswith("/") or ".." in path.split("/"):
        return False
    parts = [p for p in path.split("/") if p]
    if len(parts) < 4 or parts[-1] != unit:
        return False
    return f"user-{uid}.slice" in parts and "user.slice" in parts


def systemd_version() -> int | None:
    """Versión mayor de ``systemd-run``; ``None`` si no se puede determinar."""
    try:
        result = subprocess.run(
            ["systemd-run", "--version"], capture_output=True, text=True, check=False
        )
    except OSError:
        return None
    match = re.search(r"systemd (\d+)", result.stdout or result.stderr)
    return int(match.group(1)) if match else None


def scope_command(execution_id: str, argv: list[str]) -> list[str]:
    """argv para lanzar ``argv`` dentro del scope transitorio de ``execution_id``.

    ``systemd-run --scope`` crea la unidad con el PID del hijo que está a punto de ejecutar,
    espera la confirmación del gestor y solo entonces lo deja continuar: el proceso ya está
    en el cgroup antes de su primer byte de código. La entrada al network namespace se
    compone en ``argv`` (``ip netns exec <ns> --`` o ``nsenter -t <holder> -n --``): se
    ejecuta **dentro** del scope, así que no existe ni un instante fuera de ambos ámbitos.
    """
    return [
        "systemd-run",
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        EXPAND_ENV_FLAG,
        f"--unit={unit_name(execution_id)}",
        "--",
        *argv,
    ]

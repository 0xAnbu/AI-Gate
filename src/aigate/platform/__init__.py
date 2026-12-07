"""Primitivas del sistema operativo con una sola interfaz para Linux y Windows.

El núcleo de AIGate (política, ML, captura, consola, persistencia) no debe tener ramas por
plataforma más allá de este módulo: aquí viven las diferencias que sí son inevitables.

* plataforma actual y capacidades declaradas por el backend elegido;
* directorio de ejecución del laboratorio;
* bloqueo de ficheros (:mod:`aigate.platform.locks`);
* ``fsync`` de directorio (no existe en Windows);
* instante de creación de un proceso, que junto al pid identifica una ejecución sin ambigüedad;
* elevación y confianza en un fichero propiedad de otro usuario.

Las funciones específicas de Windows solo se importan cuando se ejecutan en Windows, de modo
que este módulo es importable y verificable en Linux.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Final

from .locks import exclusive, lock, try_lock, unlock

__all__ = [
    "POSIX",
    "WINDOWS",
    "backend",
    "capabilities",
    "current_uid",
    "elevated",
    "enable_utf8_stdio",
    "exclusive",
    "fsync_dir",
    "lock",
    "name",
    "process_image",
    "process_start_time",
    "run_dir",
    "sandboxed",
    "try_lock",
    "trust_problem",
    "unlock",
]

WINDOWS: Final = sys.platform == "win32"
POSIX: Final = os.name == "posix"

#: Nombre corto de la plataforma; aparece en la consola y en los registros de ejecución.
_LINUX: Final = "linux"
_USER_NAMESPACE_MAP: Final = Path("/proc/self/uid_map")


def name() -> str:
    if WINDOWS:
        return "windows"
    return _LINUX if sys.platform.startswith("linux") else sys.platform


def backend() -> str:
    """Implementación elegida para las tres dependencias del sistema (sin importarlas)."""
    return "windows" if WINDOWS else "linux"


def capabilities() -> dict[str, str]:
    """Qué implementación cubre cada responsabilidad dependiente del sistema."""
    if WINDOWS:
        return {
            "execution": "Job Objects",
            "scope": "identidad de seguridad dedicada (SID)",
            "observation": "tabla de conexiones + ETW",
            "capture": "Pktmon → PCAP → Zeek",
            "enforcement": "WFP (Fwpuclnt)",
            "helper": "servicio local por Named Pipe",
            "install": "PowerShell",
        }
    return {
        "execution": "cgroup v2 (systemd-run --user --scope)",
        "scope": "network namespace",
        "observation": "/proc",
        "capture": "tcpdump/tshark → Zeek",
        "enforcement": "nftables (helper con sudo)",
        "helper": "helper privilegiado por stdin/stdout",
        "install": "bash",
    }


def current_uid() -> int:
    """UID efectivo; ``0`` donde no existe (Windows, que usa SID)."""
    getuid = getattr(os, "getuid", None)
    return 0 if getuid is None else getuid()


def elevated() -> bool:
    """¿El proceso se ejecuta con privilegios administrativos?"""
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        from . import winproc

        return winproc.elevated()
    return os.geteuid() == 0


def sandboxed() -> bool:
    """``True`` dentro de un namespace de usuario propio (``unshare -r``); nunca en Windows."""
    if WINDOWS:
        return False
    try:
        fields = _USER_NAMESPACE_MAP.read_text().split()
    except OSError:
        return False
    return fields[:3] != ["0", "0", "4294967295"]


def run_dir(fallback: Path) -> Path:
    """Directorio de ejecución del laboratorio.

    En Linux se conserva ``/run/user/<uid>/aigate-e7`` (efímero, del usuario); en Windows,
    donde no existe ``/run``, se usa ``<fallback>/run`` dentro del directorio de la consola.
    """
    if WINDOWS:
        return Path(fallback) / "run"
    return Path(f"/run/user/{current_uid()}/aigate-e7")


def process_start_time(pid: int) -> int:
    """Instante de creación del proceso, en unidades de la plataforma.

    Solo se compara por igualdad (identifica una ejecución concreta de un pid), por lo que
    Linux usa ``starttime`` de ``/proc`` y Windows el ``FILETIME`` de ``GetProcessTimes``.
    """
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        from . import winproc

        return winproc.process_start_time(pid)
    fields = Path(f"/proc/{pid}/stat").read_text()
    return int(fields[fields.rindex(")") + 1 :].split()[19])


def process_image(pid: int) -> str | None:
    """Ruta del ejecutable de ``pid``, o ``None`` si no se puede leer."""
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        from . import winproc

        return winproc.process_image(pid)
    try:
        return os.readlink(f"/proc/{pid}/exe")
    except OSError:
        return None


def fsync_dir(path: Path) -> None:
    """Persist a directory entry; no-op where the concept does not exist (Windows)."""
    if WINDOWS:
        return
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def enable_utf8_stdio() -> None:
    """Escribe JSON con UTF-8 aunque la consola use otra codificación (Windows cp1252).

    Las CLI imprimen con ``ensure_ascii=False``: sin esto, una flecha o un acento en un plan
    rompe el proceso con ``UnicodeEncodeError`` en la consola de Windows. Si la codificación es
    desconocida (flujo redirigido o de pruebas sin ``encoding``), no se toca.
    """
    for stream in (sys.stdout, sys.stderr):
        encoding = (getattr(stream, "encoding", None) or "").lower().replace("-", "")
        if encoding and encoding != "utf8" and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")


def trust_problem(path: Path, *, privileged: bool = False) -> str | None:
    """¿Es ``path`` un fichero en el que se puede confiar? ``None`` si lo es.

    ``privileged`` exige propietario administrativo (root/SYSTEM/Administrators) para
    configuración y binarios del helper; si no, exige propietario igual al usuario actual
    (bundle del modelo). En ambos casos, no escribible por terceros y sin seguir enlaces.
    """
    import stat

    try:
        info = path.lstat()
    except OSError as error:
        return f"{path}: no se puede inspeccionar ({error})"
    if stat.S_ISLNK(info.st_mode):
        return f"{path}: enlace simbólico; no se sigue"
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        from . import winproc

        return winproc.trust_problem(path, privileged=privileged)
    if privileged and info.st_uid != 0:
        return f"{path}: debe ser de root"
    if not privileged and info.st_uid != current_uid():
        return f"{path}: pertenece a otro usuario"
    if info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
        return f"{path}: escribible por grupo u otros"
    return None

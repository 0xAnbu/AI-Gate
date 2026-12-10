"""Ciclo de vida de la consola (API + SPA en un solo proceso) como usuario ordinario.

La consola no la arranca este módulo «por su cuenta»: se ejecuta ``linux-launcher.sh`` con la
identidad del usuario autorizado, que es quien prepara el entorno, comprueba el artefacto y
termina con ``exec`` en ``python -m aigate.api``. Así el arranque administrativo y el arranque de
desarrollo usan exactamente la misma ruta (no hay una segunda forma de arrancar el servidor).

En segundo plano y en su propia sesión: el orquestador recupera el control de la terminal, cerrar
la sesión de root no se lleva la consola por delante, y el PID que se registra es el del propio
servidor (el launcher llega ahí con ``exec``, sin cambiar de proceso).
"""

from __future__ import annotations

import os
import signal
import subprocess
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from . import paths, proc
from .runtime import AdminError, Instance, _read_json, _write_json, now_iso


@dataclass(frozen=True)
class ConsoleRuntime:
    pid: int
    starttime: int | None
    port: int
    url: str
    log: str
    started_at: str

    @classmethod
    def load(cls, layout: paths.Layout) -> ConsoleRuntime | None:
        data = _read_json(layout.runtime_file)
        if not data:
            return None
        console = data.get("console")
        if not isinstance(console, dict):
            return None
        try:
            return cls(
                pid=int(console["pid"]),
                starttime=None if console.get("starttime") is None else int(console["starttime"]),
                port=int(console.get("port", paths.CONSOLE_PORT)),
                url=str(console.get("url", "")),
                log=str(console.get("log", "")),
                started_at=str(console.get("started_at", "")),
            )
        except KeyError, TypeError, ValueError:
            return None

    def store(self, layout: paths.Layout) -> None:
        _write_json(layout.runtime_file, {"format": 1, "console": asdict(self)})


class Console:
    """Arranque, parada y salud del servidor único del producto."""

    #: El entorno virtual y las dependencias pueden tardar; la espera es por salud, no por tiempo.
    START_TIMEOUT = 900
    STOP_TIMEOUT = 45

    def __init__(self, layout: paths.Layout, instance: Instance, port: int = paths.CONSOLE_PORT):
        self.layout = layout
        self.instance = instance
        self.port = port

    # --- observación (solo lectura) -----------------------------------------------------------

    @property
    def workspace(self) -> Path:
        return self.instance.workspace

    @property
    def launcher(self) -> Path:
        return self.workspace / paths.LAUNCHER

    @property
    def venv_python(self) -> Path:
        return self.workspace / ".venv" / "bin" / "python"

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def log_path(self) -> Path:
        return self.workspace / "var" / "console" / "console.log"

    def is_our_server(self, pid: int) -> bool:
        """¿Ese PID es el servidor de *este* checkout? (ruta del intérprete + módulo + puerto)."""
        line = proc.cmdline(pid)
        if not line:
            return False
        return (
            str(self.venv_python) in line and "aigate.api" in line and f"--port {self.port}" in line
        )

    def listener(self) -> int | None:
        for pid in proc.subscriber_pids(self.port):
            if self.is_our_server(pid):
                return pid
        return None

    def foreign_listener(self) -> int | None:
        """Proceso ajeno que ocupa el puerto: no se toca, solo se informa."""
        for pid in proc.subscriber_pids(self.port):
            if not self.is_our_server(pid):
                return pid
        return None

    def health(self, timeout: float = 3.0) -> dict[str, Any] | None:
        return proc.health(self.port, timeout=timeout)

    def running(self) -> bool:
        pid = self.listener()
        return pid is not None and self.health() is not None

    def describe(self) -> dict[str, Any]:
        """Estado observado de la consola para `status` (nunca modifica nada)."""
        runtime = ConsoleRuntime.load(self.layout)
        pid = self.listener()
        payload = self.health() if pid is not None else None
        recorded = bool(runtime and proc.alive(runtime.pid, runtime.starttime))
        frontend = (payload or {}).get("frontend") or {}
        return {
            "pid": pid,
            "healthy": bool(payload),
            "recorded": recorded,
            "port": self.port,
            "url": self.url,
            "frontend": frontend.get("state"),
            "version": (payload or {}).get("version"),
            "foreign": self.foreign_listener(),
            "runtime": runtime,
        }

    # --- arranque -----------------------------------------------------------------------------

    def _start_command(self, log: Path, *, prepare_only: bool) -> list[str]:
        """Comando de arranque: el launcher prepara lo que falte y termina sirviendo la consola."""
        uid, user = self.instance.authorized_uid, self.instance.authorized_user
        gid = _gid_of(user)
        shell_line = (
            'exec bash "$1" --port "$2" --prepare >>"$3" 2>&1'
            if prepare_only
            else 'exec bash "$1" --port "$2" >>"$3" 2>&1'
        )
        command = [*proc.drop_privileges(uid, gid)]
        environment = proc.environment_for(uid, user)
        command += [f"{key}={value}" for key, value in sorted(environment.items())]
        command += ["/bin/sh", "-c", shell_line, "sh", str(self.launcher), str(self.port), str(log)]
        return command

    def prepare(self) -> None:
        """Prepara el entorno y el artefacto sin arrancar el servidor (usado por ``update``)."""
        self._prepare_console_dir()
        log = self.log_path()
        command = self._start_command(log, prepare_only=True)
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=self.START_TIMEOUT, check=False
        )
        if result.returncode != 0:
            raise AdminError(
                f"la preparación del entorno de la consola falló (código {result.returncode})",
                action=f"revisa {log} y el último bloque de la salida del comando",
            )

    def _prepare_console_dir(self) -> None:
        """``var/console`` lo crea el usuario, nunca root (puede ser un enlace del agente)."""
        target = self.workspace / "var" / "console"
        if target.is_dir():
            return
        result = proc.run_as_user(
            self.instance.authorized_uid,
            _gid_of(self.instance.authorized_user),
            self.instance.authorized_user,
            ["mkdir", "-p", "-m", "0700", str(target)],
        )
        proc.must_succeed(result, "no se pudo crear var/console")

    def start(self) -> ConsoleRuntime:
        if not self.launcher.is_file():
            raise AdminError(
                f"no existe {self.launcher}: el checkout no está en la revisión instalada",
                action="ejecuta 'sudo ./linux-aigate.sh update' o revisa el checkout registrado",
            )
        if self.running():
            existing = ConsoleRuntime.load(self.layout)
            if existing:  # ya estaba arrancada: no se duplica
                return existing
            pid = self.listener()
            runtime = ConsoleRuntime(
                pid=pid or 0,
                starttime=proc.starttime(pid or 0),
                port=self.port,
                url=self.url,
                log=str(self.log_path()),
                started_at=now_iso(),
            )
            runtime.store(self.layout)
            return runtime
        foreign = self.foreign_listener()
        if foreign is not None:
            raise AdminError(
                f"el puerto {self.port} lo ocupa el proceso {foreign} "
                f"({Path(f'/proc/{foreign}/comm').read_text(encoding='utf-8').strip()}), "
                "que no es la consola de AI-Gate",
                action="libéralo o cambia el puerto de la consola; no se mata un proceso ajeno",
            )
        self._prepare_console_dir()
        log = self.log_path()
        command = self._start_command(log, prepare_only=False)
        process = subprocess.Popen(  # noqa: S603 - argv construido aquí, sin shell libre
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            close_fds=True,
        )
        started = proc.starttime(process.pid)
        runtime = ConsoleRuntime(
            pid=process.pid,
            starttime=started,
            port=self.port,
            url=self.url,
            log=str(log),
            started_at=now_iso(),
        )
        runtime.store(self.layout)
        try:
            proc.wait_for(
                lambda: self._ready(process),
                timeout=self.START_TIMEOUT,
                what="la consola responda en " + self.url,
                action=f"revisa {log}",
            )
        except AdminError:
            self._kill(process.pid)
            raise
        return runtime

    def _ready(self, process: subprocess.Popen[bytes]) -> bool:
        if process.poll() is not None:
            raise AdminError(
                f"la consola terminó antes de responder (código {process.returncode})",
                action=f"revisa {self.log_path()}",
            )
        if self.health(timeout=2.0) is None:
            return False
        return self.listener() is not None

    # --- parada -------------------------------------------------------------------------------

    def _kill(self, pid: int) -> None:
        try:
            os.killpg(pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        deadline = time.monotonic() + self.STOP_TIMEOUT
        while time.monotonic() < deadline:
            if proc.starttime(pid) is None:
                return
            time.sleep(0.2)
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            return
        time.sleep(0.5)

    def stop(self) -> str:
        """Detiene la consola propia. Idempotente: sin consola no hace nada y lo dice."""
        runtime = ConsoleRuntime.load(self.layout)
        pid = self.listener()
        candidates = [item for item in {pid, runtime.pid if runtime else None} if item]
        stopped = False
        for candidate in candidates:
            if not self.is_our_server(candidate):
                continue
            self._kill(candidate)
            stopped = True
        if runtime is not None:
            _write_json(self.layout.runtime_file, {"format": 1, "console": None})
        if self.health(timeout=1.0) is not None:
            raise AdminError(
                f"algo sigue respondiendo en {self.url} después de detener la consola",
                action=f"comprueba 'ss -ltnp sport = :{self.port}' antes de continuar",
            )
        return "detenida" if stopped else "no estaba en marcha"


def _gid_of(user: str) -> int:
    import pwd

    try:
        return pwd.getpwnam(user).pw_gid
    except KeyError as error:
        raise AdminError(f"el usuario {user} no existe en el sistema") from error


def tail(path: Path, lines: int = 15) -> str:
    """Últimas líneas de un registro, para acompañar un error (nunca el fichero entero)."""
    try:
        content = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return ""
    return "\n".join(content[-lines:])

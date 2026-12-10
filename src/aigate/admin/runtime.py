"""Estado operativo, exclusión mutua y registro de operaciones.

El estado del producto tiene un solo dueño (este módulo) y vive en la raíz administrativa, no en
el checkout del usuario: así una instalación interrumpida se puede recuperar sin depender de
nada escribible por el agente.

Transiciones (``docs/OPERATIONS.md``): ``STOPPED → STARTING → RUNNING → STOPPING → STOPPED``,
``RUNNING → UPDATING → RUNNING|FAILED`` y ``→ DEGRADED`` cuando algo está instalado pero no
operativo. Los estados transitorios (``STARTING``, ``STOPPING``, ``UPDATING``) nunca se quedan
escritos para siempre: si el proceso muere, el siguiente comando lo detecta (el *lock* se libera
solo al morir el proceso) y reconcilia con lo que el kernel y los procesos dicen de verdad.
"""

from __future__ import annotations

import errno
import fcntl
import json
import os
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import paths

FORMAT = 1


class AdminError(Exception):
    """Fallo del orquestador con causa y acción de recuperación para el operador."""

    def __init__(self, message: str, *, action: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.action = action


class Busy(AdminError):
    """Otra operación administrativa incompatible está en curso."""

    def __init__(self, holder: str) -> None:
        super().__init__(
            f"hay otra operación administrativa en curso ({holder or 'sin identificar'})",
            action="espera a que termine; si no hay ningún proceso de AI-Gate, "
            "'sudo ./linux-aigate.sh status' dirá qué quedó a medias",
        )


def now_iso() -> str:
    return datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def stamp() -> str:
    return datetime.now(tz=UTC).strftime("%Y%m%dT%H%M%SZ")


def _write_json(path: Path, payload: dict[str, Any], mode: int = 0o644) -> None:
    """Escritura atómica: nadie lee un fichero de estado a medias."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError, json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


@dataclass(frozen=True)
class Instance:
    """Lo que el operador no debe volver a escribir: usuario autorizado, origen y checkout."""

    authorized_user: str
    authorized_uid: int
    workspace: Path
    revision: str
    origin: str = paths.ORIGIN
    created_at: str = field(default_factory=now_iso)
    format: int = FORMAT

    def to_json(self) -> dict[str, Any]:
        return asdict(self) | {"workspace": str(self.workspace)}

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> Instance:
        return cls(
            authorized_user=str(data["authorized_user"]),
            authorized_uid=int(data["authorized_uid"]),
            workspace=Path(str(data["workspace"])),
            revision=str(data["revision"]),
            origin=str(data.get("origin", paths.ORIGIN)),
            created_at=str(data.get("created_at", "")),
            format=int(data.get("format", FORMAT)),
        )

    @classmethod
    def load(cls, layout: paths.Layout) -> Instance | None:
        data = _read_json(layout.instance_file)
        if data is None:
            return None
        try:
            return cls.from_json(data)
        except KeyError, TypeError, ValueError:
            return None

    def store(self, layout: paths.Layout) -> None:
        # 0600: el usuario autorizado no es un secreto, pero la configuración de la instalación
        # solo la escribe y la lee root (una cuenta ordinaria no debe poder reescribirla).
        _write_json(layout.instance_file, self.to_json(), mode=0o600)


@dataclass(frozen=True)
class State:
    """Foto del estado operativo. ``detail`` explica por qué, en lenguaje de operador."""

    state: str = "STOPPED"
    command: str = ""
    since: str = field(default_factory=now_iso)
    revision: str = ""
    detail: str = ""

    @property
    def transient(self) -> bool:
        return self.state in paths.TRANSIENT_STATES

    @classmethod
    def load(cls, layout: paths.Layout) -> State:
        data = _read_json(layout.state_file)
        if data is None:
            return cls()
        state = str(data.get("state", "STOPPED"))
        if state not in paths.STATES:
            state = "FAILED"
        return cls(
            state=state,
            command=str(data.get("command", "")),
            since=str(data.get("since", "")),
            revision=str(data.get("revision", "")),
            detail=str(data.get("detail", "")),
        )

    def store(self, layout: paths.Layout) -> None:
        _write_json(layout.state_file, asdict(self) | {"format": FORMAT})


class Lock:
    """Exclusión mutua entre operaciones administrativas (``flock``, liberado al morir).

    No hay estado de «bloqueado» que limpiar a mano: si el proceso muere, el núcleo libera el
    *lock* y el siguiente comando ve el estado real. El contenido del fichero solo sirve para
    decir quién lo tenía cuando está ocupado.
    """

    def __init__(self, layout: paths.Layout, command: str) -> None:
        self._path = layout.lock_file
        self._command = command
        self._handle: Any = None

    def __enter__(self) -> Lock:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(self._path, "a+", encoding="utf-8")  # noqa: SIM115 - se cierra en __exit__
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            if error.errno not in (errno.EACCES, errno.EAGAIN):
                handle.close()
                raise
            handle.seek(0)  # en modo «a+» la posición inicial es el final del fichero
            holder = handle.read().strip()
            handle.close()
            raise Busy(holder) from error
        self._handle = handle
        handle.seek(0)
        handle.truncate()
        handle.write(f"pid={os.getpid()} command={self._command} since={now_iso()}\n")
        handle.flush()
        return self

    def __exit__(self, *_: object) -> None:
        if self._handle is None:
            return
        self._handle.close()
        self._handle = None


class Journal:
    """Registro persistente de operaciones y de la salida técnica de cada una.

    La consola informa de lo que el operador necesita; el detalle (comandos, errores de `git`,
    `nft` o `pip`) queda aquí, en la raíz administrativa, para poder diagnosticar después.
    """

    def __init__(self, layout: paths.Layout) -> None:
        self._layout = layout

    def begin(self, command: str) -> Path:
        self._layout.logs.mkdir(parents=True, exist_ok=True)
        path = self._layout.run_log(command, stamp())
        path.touch(mode=0o640, exist_ok=True)
        return path

    def append(self, path: Path, text: str) -> None:
        if not text:
            return
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(text if text.endswith("\n") else f"{text}\n")

    def record(
        self,
        command: str,
        result: str,
        *,
        revision: str = "",
        detail: str = "",
        log: Path | None = None,
    ) -> None:
        self._layout.logs.mkdir(parents=True, exist_ok=True)
        entry = {
            "at": now_iso(),
            "command": command,
            "result": result,
            "revision": revision,
            "detail": detail,
            "log": str(log) if log else "",
            "invoked_by": os.environ.get("AIGATE_INVOKED_BY", ""),
        }
        with open(self._layout.operations_log, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def tail(self, limit: int = 10) -> list[dict[str, Any]]:
        try:
            lines = self._layout.operations_log.read_text(encoding="utf-8").splitlines()
        except OSError:
            return []
        out: list[dict[str, Any]] = []
        for line in lines[-limit:]:
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        return out

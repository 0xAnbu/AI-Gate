"""Procesos e identidad: ejecutar como el usuario autorizado y no confundir PIDs.

Dos reglas que el orquestador no puede saltarse:

* **el producto nunca corre como root** — la consola, el entorno virtual, ``npm``, los agentes y
  cualquier herramienta de desarrollo se ejecutan con la identidad del usuario autorizado mediante
  ``setpriv`` (grupos suplementarios incluidos, capacidades heredadas vacías). Root solo prepara lo
  que exige privilegios;
* **un PID no identifica un proceso** — junto al PID se guarda su ``starttime`` de ``/proc``, igual
  que hace el helper (P-28). Un PID reutilizado por otro proceso no se mata ni se da por vivo.
"""

from __future__ import annotations

import http.client
import json
import os
import re
import subprocess
import time
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from . import paths
from .runtime import AdminError

DEFAULT_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
SETPRIV = "/usr/bin/setpriv"
ENV = "/usr/bin/env"


def environment_for(uid: int, user: str) -> dict[str, str]:
    """Entorno mínimo del usuario: sin variables heredadas del agente ni de root."""
    home = Path(pwd_home(uid))
    return {
        "HOME": str(home),
        "USER": user,
        "LOGNAME": user,
        "PATH": f"{home}/.local/bin:{DEFAULT_PATH}",
        "LANG": os.environ.get("LANG", "C.UTF-8"),
        "SHELL": "/bin/bash",
    }


def pwd_home(uid: int) -> str:
    import pwd

    try:
        return pwd.getpwuid(uid).pw_dir
    except KeyError as error:  # pragma: no cover - el uid ya se validó antes
        raise AdminError(f"el uid {uid} no existe en el sistema") from error


def pwd_shell(uid: int) -> str:
    import pwd

    try:
        return pwd.getpwuid(uid).pw_shell or "/bin/sh"
    except KeyError as error:  # pragma: no cover
        raise AdminError(f"el uid {uid} no existe en el sistema") from error


def drop_privileges(uid: int, gid: int) -> list[str]:
    """Prefijo que abandona los privilegios y ejecuta con la identidad del usuario.

    ``--init-groups`` restaura los grupos suplementarios del usuario (los de root no se heredan) y
    las capacidades heredadas y ambientales se vacían explícitamente.
    """
    return [
        SETPRIV,
        f"--reuid={uid}",
        f"--regid={gid}",
        "--init-groups",
        "--inh-caps=-all",
        "--ambient-caps=-all",
        "--reset-env",
        ENV,
    ]


def run_as_user(
    uid: int,
    gid: int,
    user: str,
    argv: Iterable[str],
    *,
    timeout: int = 600,
    cwd: Path | None = None,
    extra_env: dict[str, str] | None = None,
    capture: bool = True,
) -> subprocess.CompletedProcess[str]:
    """Ejecuta un comando como el usuario autorizado y devuelve su resultado sin levantar."""
    environment = environment_for(uid, user) | (extra_env or {})
    command = [*drop_privileges(uid, gid)]
    command += [f"{key}={value}" for key, value in sorted(environment.items())]
    command += list(argv)
    return subprocess.run(
        command,
        capture_output=capture,
        text=True,
        timeout=timeout,
        check=False,
        cwd=str(cwd) if cwd else None,
        stdin=subprocess.DEVNULL,
    )


def must_succeed(
    result: subprocess.CompletedProcess[str], what: str, *, action: str = ""
) -> subprocess.CompletedProcess[str]:
    if result.returncode == 0:
        return result
    detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
    raise AdminError(
        f"{what} falló (código {result.returncode}): {detail[-1] if detail else 'sin salida'}",
        action=action,
    )


def starttime(pid: int) -> int | None:
    """Campo 22 de ``/proc/<pid>/stat``: identifica la instancia de ese PID."""
    try:
        data = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    tail = data[data.rfind(")") + 2 :].split()
    try:
        return int(tail[19])
    except IndexError, ValueError:
        return None


def alive(pid: int, expected_starttime: int | None) -> bool:
    """¿Sigue vivo *ese* proceso? Un PID reutilizado no cuenta."""
    if pid <= 0:
        return False
    if expected_starttime is None:
        return False
    return starttime(pid) == expected_starttime


def cmdline(pid: int) -> str:
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return ""
    return raw.replace(b"\0", b" ").decode("utf-8", "replace").strip()


def subscriber_pids(port: int) -> list[int]:
    """PIDs que escuchan en ``port`` (loopback), leídos del kernel con ``ss``."""
    result = subprocess.run(
        ["ss", "-H", "-ltnp", f"sport = :{port}"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    pids: list[int] = []
    for line in result.stdout.splitlines():
        for token in line.split("pid=")[1:]:
            digits = token.split(",")[0].strip()
            if digits.isdigit():
                pids.append(int(digits))
    return pids


def http_json(
    method: str,
    url_path: str,
    *,
    port: int = paths.CONSOLE_PORT,
    body: dict[str, Any] | None = None,
    timeout: float = 3.0,
) -> tuple[int, dict[str, Any] | None]:
    """Petición HTTP a loopback con ``Host`` local explícito (la API rechaza otro ``Host``)."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    payload = None if body is None else json.dumps(body).encode()
    headers = {"Host": f"127.0.0.1:{port}", "Accept": "application/json"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    try:
        connection.request(method, url_path, body=payload, headers=headers)
        response = connection.getresponse()
        raw = response.read()
    except OSError, http.client.HTTPException:
        return 0, None
    finally:
        connection.close()
    if not raw:
        return response.status, None
    try:
        parsed = json.loads(raw.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return response.status, None
    return response.status, parsed if isinstance(parsed, dict) else None


def health(port: int = paths.CONSOLE_PORT, timeout: float = 3.0) -> dict[str, Any] | None:
    status, payload = http_json("GET", paths.HEALTH_PATH, port=port, timeout=timeout)
    return payload if status == 200 else None


def wait_for(
    predicate: Callable[[], Any],
    *,
    timeout: float,
    interval: float = 0.25,
    what: str,
    action: str = "",
) -> Any:
    """Espera a que una comprobación real se cumpla. No hay esperas «por si acaso»."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    raise AdminError(f"tiempo agotado esperando {what}", action=action)


def netns_identity(name: str) -> str | None:
    """Identidad real de un namespace de red: ``dev:ino`` del inodo de ``/run/netns/<nombre>``."""
    try:
        info = os.stat(f"/run/netns/{name}")
    except OSError:
        return None
    return f"{info.st_dev}:{info.st_ino}"


def process_netns_identity(pid: int) -> str | None:
    try:
        info = os.stat(f"/proc/{pid}/ns/net")
    except OSError:
        return None
    return f"{info.st_dev}:{info.st_ino}"


def display_netns(identity: str | None) -> str:
    """Identidad de namespace en una sola forma: ``5:4026532733`` y ``net:[4026532733]`` son el
    mismo namespace y se muestran igual, pero solo se comparan ``dev:ino``."""
    if not identity:
        return "net:[?]"
    match = re.search(r"(\d+)\D*$", identity)
    return f"net:[{match.group(1)}]" if match else "net:[?]"

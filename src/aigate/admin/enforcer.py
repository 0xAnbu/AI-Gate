"""Helper privilegiado de enforcement: instalación, huellas y operaciones de solo lectura.

No hay contrato nuevo ni ejecución genérica: se reutiliza ``scripts/enforcer_install.sh`` para
instalar, comprobar y retirar el helper, y el protocolo JSON del helper (una petición por stdin,
sin argumentos) para consultar estado y borrar la tabla propia. Desde el orquestador las
peticiones se envían **como el usuario autorizado** (``sudo -u usuario sudo -n wrapper``), que es
la identidad que la regla de sudoers autoriza y la que el helper verifica; root no se salta esa
comprobación.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import paths
from .runtime import AdminError, Instance

HELPER_TIMEOUT = 120


class HelperUnavailable(AdminError):
    """El helper no respondió o respondió algo que no es su contrato."""

    def __init__(self, message: str, *, action: str = "") -> None:
        super().__init__(message, action=action)


@dataclass(frozen=True)
class EnforcerInstall:
    """Instalación observada del helper (solo lecturas)."""

    installed: bool
    helper_version: str | None
    expected_version: str | None
    recorded_revision: str | None
    recorded_user: str | None
    authorized_uid: int | None
    problems: tuple[str, ...]

    @property
    def compatible(self) -> bool:
        return (
            self.installed
            and not self.problems
            and self.helper_version is not None
            and self.helper_version == self.expected_version
        )


def _request_id(op: str) -> str:
    return f"aigate-admin-{op}-{uuid.uuid4().hex[:12]}"


def call(request: dict[str, Any], user: str, *, timeout: int = HELPER_TIMEOUT) -> dict[str, Any]:
    """Una petición al helper con la identidad autorizada. Devuelve la respuesta o falla."""
    if not paths.HELPER_WRAPPER.is_file():
        raise HelperUnavailable(
            "el helper de enforcement no está instalado",
            action="'sudo ./linux-aigate.sh up' lo instala desde la copia protegida",
        )
    payload = json.dumps(request)
    result = subprocess.run(
        ["sudo", "-u", user, "sudo", "-n", str(paths.HELPER_WRAPPER)],
        input=payload,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        env={
            "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "LANG": "C.UTF-8",
        },
    )
    raw = (result.stdout or "").strip()
    if not raw:
        detail = (result.stderr or "").strip().splitlines()
        raise HelperUnavailable(
            f"el helper no respondió (código {result.returncode})"
            + (f": {detail[-1]}" if detail else ""),
            action="comprueba la regla de sudoers y la instalación del helper",
        )
    try:
        response = json.loads(raw.splitlines()[-1])
    except json.JSONDecodeError as error:
        raise HelperUnavailable(f"respuesta del helper no interpretable: {raw[:200]}") from error
    if not isinstance(response, dict):
        raise HelperUnavailable(f"respuesta del helper no interpretable: {raw[:200]}")
    return response


def status(user: str) -> dict[str, Any]:
    """``status`` del helper: estado real del kernel en el namespace fijado (solo lectura).

    Puede reconciliar una operación pendiente; es la única escritura que hace el helper al
    consultar su estado y el orquestador solo lo llama en las operaciones que ya lo hacen.
    """
    return call({"op": "status", "agent": paths.AGENT, "request_id": _request_id("status")}, user)


def effective_token(response: dict[str, Any]) -> dict[str, Any] | None:
    current = response.get("current") or {}
    token = current.get("token")
    return token if isinstance(token, dict) else None


def cleanup(user: str, token: dict[str, Any]) -> dict[str, Any]:
    """Borra **solo** la tabla propia del helper (``cleanup``), con el token vigente."""
    return call(
        {
            "op": "cleanup",
            "agent": paths.AGENT,
            "request_id": _request_id("cleanup"),
            "expected_effective": token,
        },
        user,
    )


def counts_as_blocked(response: dict[str, Any]) -> bool:
    """¿Queda algo instalado según el helper? (tabla propia o revisión efectiva)."""
    current = response.get("current") or {}
    kernel = response.get("kernel") or {}
    return bool(current.get("effective")) or bool(kernel.get("exists"))


def recovery_of(response: dict[str, Any]) -> dict[str, Any] | None:
    current = response.get("current") or {}
    recovery = current.get("recovery")
    return recovery if isinstance(recovery, dict) else None


def install(release: Path, user: str, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    """Reinstala el helper desde la copia protegida (instalador existente, sin variantes)."""
    return _installer(release, "install", user=user, timeout=timeout)


def check(release: Path, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    return _installer(release, "check", timeout=timeout)


def uninstall(release: Path, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    return _installer(release, "uninstall", timeout=timeout)


def _installer(
    release: Path, command: str, *, user: str | None = None, timeout: int = 300
) -> subprocess.CompletedProcess[str]:
    script = release / paths.ENFORCER_INSTALL
    if not script.is_file():
        raise AdminError(f"no existe {script} en la revisión instalada")
    argv = ["bash", str(script), command]
    if user is not None:
        argv += ["--user", user]
    return subprocess.run(
        argv,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        cwd=str(release),
        stdin=subprocess.DEVNULL,
    )


def helper_version(release: Path) -> str | None:
    """Huella del helper compilada por el código de esa revisión (no un SHA de Git)."""
    source = release / "src"
    if not source.is_dir():
        return None
    result = subprocess.run(
        [
            str(paths.SYSTEM_PYTHON),
            "-IB",
            "-c",
            "import sys; sys.path.insert(0, sys.argv[1]);"
            "from aigate.enforcement.helper import HELPER_VERSION; print(HELPER_VERSION)",
            str(source),
        ],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    value = (result.stdout or "").strip()
    return value if result.returncode == 0 and value else None


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError, json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def observe(release: Path, instance: Instance) -> EnforcerInstall:
    """Todo lo que se puede saber del helper instalado sin preguntarle (huellas incluidas)."""
    problems: list[str] = []
    version_file = _read_json(paths.ENFORCER_VERSION)
    configuration = _read_json(paths.ENFORCER_CONF)
    installed = paths.HELPER_WRAPPER.is_file()
    if not installed:
        return EnforcerInstall(
            installed=False,
            helper_version=None,
            expected_version=helper_version(release),
            recorded_revision=None,
            recorded_user=None,
            authorized_uid=None,
            problems=("helper no instalado",),
        )
    if not paths.protected(paths.HELPER_WRAPPER):
        problems.append("el helper instalado no es de root o es escribible por terceros")
    if configuration is None:
        problems.append("falta o no es legible /etc/aigate/enforcer.json")
    else:
        uid = configuration.get("authorized_uid")
        if uid != instance.authorized_uid:
            problems.append(
                f"el helper autoriza uid {uid} y la instalación autorizó {instance.authorized_uid}"
            )
        agent = (configuration.get("agents") or {}).get(paths.AGENT) or {}
        if agent.get("netns_path") != f"/run/netns/{paths.NETNS}":
            problems.append(f"el agente {paths.AGENT} no apunta al namespace {paths.NETNS}")
        if agent.get("perimeter_iface") != paths.VETH_NS:
            problems.append(f"la interfaz de perímetro configurada no es {paths.VETH_NS}")
        nft_path = configuration.get("nft_path")
        if not isinstance(nft_path, str) or not os.access(nft_path, os.X_OK):
            problems.append(f"nft no utilizable en {nft_path!r}")
    sums_ok = _verify_sums()
    if not sums_ok:
        problems.append("las huellas de la instalación no coinciden (/etc/aigate/enforcer.sha256)")
    sudoers_ok = _verify_sudoers()
    if not sudoers_ok:
        problems.append("la regla de sudoers no es la esperada para el helper")
    recorded_revision = str(version_file.get("git_head")) if version_file else None
    recorded_user = str(version_file.get("authorized_user")) if version_file else None
    installed_version = str(version_file.get("helper_version")) if version_file else None
    expected = helper_version(release)
    if version_file is None:
        problems.append("falta /etc/aigate/enforcer.version (instalación anterior: reinstalar)")
    else:
        if recorded_revision != instance.revision:
            problems.append(
                f"el helper se instaló desde {str(recorded_revision)[:12]} y la instalación "
                f"activa es {instance.revision[:12]}"
            )
        if installed_version != expected:
            problems.append(
                f"helper instalado {installed_version} ≠ esperado {expected}: reinstalar"
            )
    authorized_uid = None
    if configuration is not None:
        candidate = configuration.get("authorized_uid")
        authorized_uid = candidate if isinstance(candidate, int) else None
    return EnforcerInstall(
        installed=True,
        helper_version=installed_version,
        expected_version=expected,
        recorded_revision=recorded_revision,
        recorded_user=recorded_user,
        authorized_uid=authorized_uid,
        problems=tuple(problems),
    )


def _verify_sums() -> bool:
    if not paths.ENFORCER_SUMS.is_file():
        return False
    result = subprocess.run(
        ["sha256sum", "--quiet", "--strict", "-c", str(paths.ENFORCER_SUMS)],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        cwd="/",
        stdin=subprocess.DEVNULL,
    )
    return result.returncode == 0


def _verify_sudoers() -> bool:
    path = paths.SUDOERS
    try:
        info = path.stat()
        content = path.read_text(encoding="utf-8").strip().splitlines()
    except OSError:
        return False
    if info.st_uid != 0 or not content:
        return False
    if info.st_mode & 0o022:
        return False
    line = content[-1]
    if str(paths.HELPER_WRAPPER) not in line or '""' not in line or "NOPASSWD" not in line:
        return False
    result = subprocess.run(
        ["visudo", "-cqf", str(path)],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    return result.returncode == 0


def describe(response: dict[str, Any] | None) -> dict[str, Any]:
    """Resumen de una respuesta de ``status`` para la tabla (sin texto crudo del helper)."""
    if response is None:
        return {"available": False}
    current = response.get("current") or {}
    kernel = response.get("kernel") or {}
    return {
        "available": bool(response.get("ok")),
        "result": response.get("result"),
        "helper_version": response.get("helper_version"),
        "kernel_consistent": response.get("kernel_consistent"),
        "scope_verified": response.get("scope_verified"),
        "effective": kernel.get("exists"),
        "generation": current.get("generation"),
        "pending": current.get("pending") is not None,
        "recovery": current.get("recovery"),
        "header": kernel.get("header"),
        "error": response.get("error"),
        "at": response.get("at") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

"""Portabilidad de la consola: primitivas de plataforma, bloqueos, backend y scripts Windows.

Todo se comprueba en Linux con dobles de ``aigate.platform``: lo que exige Windows real (WFP,
Job Objects, named pipe) tiene sus propias pruebas. Aquí se fijan las garantías que la consola
necesita en las dos plataformas:

* confianza en un fichero (enlace, permisos, propietario) y su uso por el bundle del modelo;
* exclusión mutua del bloqueo de fichero entre dos manejadores;
* directorio de ejecución y capacidades declaradas por plataforma;
* el arranque de la consola solo en loopback y nunca con privilegios administrativos;
* los scripts de ``scripts/windows`` existen, parsean y declaran sus parámetros.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from aigate import platform
from aigate.api import __main__ as api_entry
from aigate.dashboard import __main__ as compat_entry
from aigate.application import config as services

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts" / "windows"
#: El launcher de un solo comando vive en la raíz del repositorio, como ``linux-launcher.sh``.
LAUNCHER = ROOT / "windows-launcher.ps1"
POWERSHELL = shutil.which("pwsh") or shutil.which("powershell")

#: Responsabilidades dependientes del sistema que ``capabilities()`` debe declarar.
SYSTEM_CAPABILITIES = frozenset(
    {"execution", "scope", "observation", "capture", "enforcement", "helper", "install"}
)
#: Parámetros documentados de cada script (su nombre es el contrato de la línea de órdenes).
SCRIPT_PARAMETERS = {
    "install.ps1": {"PythonCommand", "Dev"},
    "run.ps1": {"Address", "Port", "Transport", "ConsoleDir", "Demo"},
    "install-helper.ps1": {
        "Target",
        "Account",
        "AuthorizedAccount",
        "AgentAccount",
        "PipeName",
        "TaskName",
    },
    "lab.ps1": {"HostIp", "AllowedPort", "BlockedPort", "StoreDir", "NoServer"},
    "uninstall.ps1": {"Target", "Account", "TaskName", "Force"},
    "smoke-test.ps1": {"Port", "PythonCommand", "SkipTests", "SkipServer"},
}
#: Scripts que exigen una consola elevada; el resto se ejecuta como usuario ordinario.
ELEVATION_SCRIPTS = frozenset({"install-helper.ps1", "uninstall.ps1"})
#: Nombre lógico del launcher de la raíz (su ruta no está en ``scripts/windows``).
LAUNCHER_NAME = "windows-launcher.ps1"
LAUNCHER_PARAMETERS = {"Port", "NoDemo", "ForceDemo", "PythonCommand"}
#: Todos los scripts con su contrato de parámetros, por nombre lógico.
ALL_SCRIPTS = {**SCRIPT_PARAMETERS, LAUNCHER_NAME: LAUNCHER_PARAMETERS}


def _path(name: str) -> Path:
    return LAUNCHER if name == LAUNCHER_NAME else SCRIPTS / name


# --- confianza en un fichero (modelo y configuración) -----------------------------------------


def test_trust_problem_rejects_a_symlink(tmp_path) -> None:
    target = tmp_path / "model.joblib"
    target.write_text("{}")
    target.chmod(0o600)
    link = tmp_path / "bundle"
    link.symlink_to(target)

    problem = platform.trust_problem(link)

    assert problem is not None and "enlace simbólico" in problem
    assert platform.trust_problem(target) is None


@pytest.mark.parametrize("mode", [0o660, 0o606, 0o666])
def test_trust_problem_rejects_group_or_world_writable(tmp_path, mode) -> None:
    if sys.platform == "win32":  # pragma: no cover - Windows no tiene bits de grupo/mundo
        pytest.skip("el modo POSIX no existe en Windows: allí la privacidad es la ACL")
    path = tmp_path / "bundle.bin"
    path.write_text("x")
    path.chmod(0o600)
    assert platform.trust_problem(path) is None

    path.chmod(mode)

    problem = platform.trust_problem(path)
    assert problem is not None and "escribible" in problem


def test_trust_problem_reports_a_missing_path(tmp_path) -> None:
    problem = platform.trust_problem(tmp_path / "no-existe")

    assert problem is not None and "no se puede inspeccionar" in problem


@pytest.mark.skipif(platform.current_uid() == 0, reason="como root el propietario siempre cuadra")
def test_trust_problem_privileged_demands_a_root_owner(tmp_path) -> None:
    path = tmp_path / "enforcer.json"
    path.write_text("{}")
    path.chmod(0o600)

    assert platform.trust_problem(path) is None
    assert "debe ser de root" in (platform.trust_problem(path, privileged=True) or "")


# --- bloqueo exclusivo ------------------------------------------------------------------------


def test_try_lock_is_exclusive_between_two_handles(tmp_path) -> None:
    lock_path = tmp_path / "lock"
    with lock_path.open("a") as first, lock_path.open("a") as second:
        assert platform.try_lock(first)
        assert platform.try_lock(second) is False
        with pytest.raises(TimeoutError):
            platform.lock(second, timeout=0)
        platform.unlock(first)
        assert platform.try_lock(second) is True
        platform.unlock(second)

    with lock_path.open("a") as handle:  # liberado: no queda ningún rastro
        assert platform.try_lock(handle) is True
        platform.unlock(handle)


def test_exclusive_releases_the_lock_when_the_body_raises(tmp_path) -> None:
    lock_path = tmp_path / "lock"
    with lock_path.open("a") as first:
        with pytest.raises(RuntimeError):
            with platform.exclusive(first):
                raise RuntimeError("fallo dentro de la sección crítica")
        assert platform.try_lock(first) is True
        platform.unlock(first)


def test_exclusive_serialises_two_holders(tmp_path) -> None:
    lock_path = tmp_path / "lock"
    with lock_path.open("a") as first, lock_path.open("a") as second:
        with platform.exclusive(first):
            with pytest.raises(TimeoutError):
                with platform.exclusive(second, timeout=0):
                    pytest.fail("no debería entrar: el bloqueo está tomado")
        with platform.exclusive(second, timeout=0):
            pass


# --- plataforma, configuración y capacidades ---------------------------------------------------


def test_run_dir_differs_per_platform(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(platform, "WINDOWS", True)
    windows = platform.run_dir(tmp_path)
    monkeypatch.setattr(platform, "WINDOWS", False)
    posix = platform.run_dir(tmp_path)

    assert windows == tmp_path / "run"
    assert posix == Path(f"/run/user/{platform.current_uid()}/aigate-e7")
    assert windows != posix


def test_console_config_takes_run_dir_and_transport_from_the_platform(
    tmp_path, monkeypatch
) -> None:
    console_dir = tmp_path / "console"
    monkeypatch.setattr(platform, "WINDOWS", True)
    windows = services.ConsoleConfig.from_env({services.CONSOLE_ENV: str(console_dir)})
    monkeypatch.setattr(platform, "WINDOWS", False)
    linux = services.ConsoleConfig.from_env({services.CONSOLE_ENV: str(console_dir)})

    assert windows.run_dir == console_dir / "run"
    assert windows.transport == "pipe"
    assert linux.run_dir == Path(f"/run/user/{platform.current_uid()}/aigate-e7")
    assert linux.transport == "sudo"
    assert windows.run_dir != linux.run_dir


def test_console_config_accepts_the_short_transport_variable(tmp_path) -> None:
    console_dir = tmp_path / "console"
    cfg = services.ConsoleConfig.from_env(
        {
            services.CONSOLE_ENV: str(console_dir),
            services.TRANSPORT_ENV_SHORT: "userns-lab",
            services.LAB_CONFIG_ENV: str(tmp_path / "enforcer.json"),
        }
    )

    assert cfg.transport == "userns-lab"
    assert cfg.lab_config == tmp_path / "enforcer.json"


def test_console_config_rejects_an_unknown_transport() -> None:
    with pytest.raises(services.ConsoleError):
        services.ConsoleConfig.from_env({services.TRANSPORT_ENV: "shell"})


def test_capabilities_declare_every_system_dependency(monkeypatch) -> None:
    monkeypatch.setattr(platform, "WINDOWS", True)
    windows = platform.capabilities()
    monkeypatch.setattr(platform, "WINDOWS", False)
    linux = platform.capabilities()

    assert set(windows) == set(linux) == SYSTEM_CAPABILITIES
    assert windows["enforcement"] != linux["enforcement"]
    assert "SID" in windows["scope"] and "namespace" in linux["scope"]
    assert platform.backend() == "linux"


def test_console_capabilities_add_platform_and_chosen_transport(tmp_path) -> None:
    cfg = services.ConsoleConfig(
        root=ROOT,
        store_dir=None,
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
        transport="pipe",
    )

    caps = services.capabilities(cfg)

    assert set(caps) == SYSTEM_CAPABILITIES | {"platform", "transport"}
    assert caps["platform"] == platform.name()
    assert caps["transport"] == "pipe"
    assert caps["enforcement"] == platform.capabilities()["enforcement"]


# --- arranque de la consola -------------------------------------------------------------------


def test_console_refuses_anything_but_loopback(monkeypatch) -> None:
    """El servidor único conserva la puerta: solo loopback, y con código de salida."""
    monkeypatch.setattr(platform, "elevated", lambda: False)
    monkeypatch.setattr(platform, "sandboxed", lambda: False)

    assert compat_entry.main(["--address", "10.0.0.1", "--port", "8501"]) == 2
    assert api_entry.main(["--address", "0.0.0.0", "--port", "8501"]) == 2


def test_console_refuses_privileges_outside_a_user_namespace(monkeypatch, capsys) -> None:
    monkeypatch.setattr(platform, "elevated", lambda: True)
    monkeypatch.setattr(platform, "sandboxed", lambda: False)

    assert compat_entry.main(["--address", "127.0.0.1", "--port", "8501"]) == 2
    assert "usuario ordinario" in capsys.readouterr().err


def test_console_accepts_a_port_outside_the_allowed_range() -> None:
    """El rango de puerto se valida antes de arrancar, no durante."""
    assert compat_entry.main(["--address", "127.0.0.1", "--port", "80"]) == 2


# --- scripts de PowerShell ---------------------------------------------------------------------


def _structural_report(script: str) -> dict[str, object]:
    """Informe sin PowerShell: delimitadores equilibrados y parámetros declarados."""
    text = _without_comments_and_strings(script)
    parameters = _declared_parameters(text)
    return {
        "errors": [] if _balanced(text) else ["delimitadores desequilibrados"],
        "parameters": parameters,
        "should_process": "SupportsShouldProcess" in text,
        "requires_admin": bool(re.search(r"(?im)^#requires\s+-runasadministrator", script)),
        "unguarded_throws": [],
    }


def _without_comments_and_strings(script: str) -> str:
    """Quita comentarios, cadenas y here-strings: lo que queda es sintaxis y nombres."""
    out: list[str] = []
    index, length = 0, len(script)
    while index < length:
        if script.startswith("<#", index):
            end = script.find("#>", index + 2)
            index = length if end < 0 else end + 2
            continue
        if script.startswith("@'", index) or script.startswith('@"', index):
            terminator = "\n" + script[index + 1 : index + 2] + "@"
            end = script.find(terminator, index + 2)
            index = length if end < 0 else end + len(terminator)
            out.append('""')
            continue
        char = script[index]
        if char == "#":
            end = script.find("\n", index)
            index = length if end < 0 else end + 1
            continue
        if char in ("'", '"'):
            index += 1
            while index < length:
                if char == '"' and script[index] == "`":
                    index += 2
                    continue
                if script[index] == char:
                    if char == "'" and script[index + 1 : index + 2] == "'":
                        index += 2
                        continue
                    index += 1
                    break
                index += 1
            out.append('""')
            continue
        out.append(char)
        index += 1
    return "".join(out)


def _balanced(text: str) -> bool:
    pairs = {")": "(", "]": "[", "}": "{"}
    stack: list[str] = []
    for char in text:
        if char in "([{":
            stack.append(char)
        elif char in pairs:
            if not stack or stack.pop() != pairs[char]:
                return False
    return not stack


def _declared_parameters(text: str) -> list[str]:
    """Nombres de los parámetros del bloque ``param(...)``, en orden de declaración."""
    lowered = text.lower()
    start = lowered.find("param")
    if start < 0 or not lowered[start + len("param") :].lstrip().startswith("("):
        return []
    opened = lowered.index("(", start)
    depth, index = 0, opened
    while index < len(text):
        if text[index] == "(":
            depth += 1
        elif text[index] == ")":
            depth -= 1
            if depth == 0:
                break
        index += 1
    block = text[opened + 1 : index]
    return list(dict.fromkeys(re.findall(r"\$([A-Za-z_]\w*)", block)))


def _powershell_report(path: Path) -> dict[str, object]:
    """Informe del parser real de PowerShell (``pwsh``/``powershell`` en el PATH)."""
    command = "\n".join(
        [
            "$errors = $null",
            "$path = $env:AIGATE_PS_SCRIPT",
            "$ast = [System.Management.Automation.Language.Parser]::ParseFile("
            "$path, [ref]$null, [ref]$errors)",
            "$info = [ordered]@{ errors = @(); parameters = @(); "
            "should_process = $false; requires_admin = $false; unguarded_throws = @() }",
            "if ($errors) { $info.errors = @($errors | ForEach-Object { $_.Message }) }",
            "if ($ast.ScriptRequirements) { "
            "$info.requires_admin = $ast.ScriptRequirements.IsElevationRequired -eq $true }",
            "if ($ast.ParamBlock) {",
            "  $info.parameters = @($ast.ParamBlock.Parameters | "
            "ForEach-Object { $_.Name.VariablePath.UserPath })",
            "  $info.should_process = @($ast.ParamBlock.Attributes | "
            "Where-Object { $_.TypeName.Name -eq 'CmdletBinding' } | "
            "ForEach-Object { $_.NamedArguments } | "
            "Where-Object { $_.ArgumentName -eq 'SupportsShouldProcess' } | "
            "ForEach-Object { $_.Argument.SafeGetValue() }).Count -gt 0",
            "}",
            "$info.unguarded_throws = @($ast.FindAll({ param($n) "
            "$n -is [System.Management.Automation.Language.ThrowStatementAst] }, $true) | "
            "Where-Object { $_.Parent -is "
            "[System.Management.Automation.Language.NamedBlockAst] } | "
            "ForEach-Object { $_.Extent.StartLineNumber })",
            "$info | ConvertTo-Json -Compress",
        ]
    )
    result = subprocess.run(
        [POWERSHELL, "-NoProfile", "-NonInteractive", "-Command", command],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
        env={**os.environ, "AIGATE_PS_SCRIPT": str(path)},
        check=False,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    return json.loads(result.stdout)


def _report(path: Path, use_powershell: bool) -> dict[str, object]:
    if use_powershell:
        return _powershell_report(path)
    return _structural_report(path.read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", sorted(ALL_SCRIPTS))
def test_windows_script_declares_its_documented_parameters(name) -> None:
    path = _path(name)

    report = _report(path, use_powershell=POWERSHELL is not None)

    assert report["errors"] == []
    assert set(report["parameters"]) == ALL_SCRIPTS[name]
    assert report["should_process"] is True
    assert report["unguarded_throws"] == []


@pytest.mark.parametrize("name", sorted(ALL_SCRIPTS))
def test_windows_script_structure_is_valid_without_powershell(name) -> None:
    """El chequeo estructural (sin ``pwsh``) debe coincidir con el del parser real."""
    path = _path(name)
    structural = _structural_report(path.read_text(encoding="utf-8"))

    assert structural["errors"] == []
    assert set(structural["parameters"]) == ALL_SCRIPTS[name]
    if POWERSHELL is not None:
        assert structural["parameters"] == _powershell_report(path)["parameters"]


@pytest.mark.parametrize("name", sorted(ALL_SCRIPTS))
def test_only_the_privileged_scripts_require_elevation(name) -> None:
    report = _report(_path(name), use_powershell=POWERSHELL is not None)

    assert report["requires_admin"] is (name in ELEVATION_SCRIPTS)

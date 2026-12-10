"""Punto de entrada administrativo: superficie de las seis órdenes y verificación de los flujos.

Se comprueba lo que no necesita privilegios: la ayuda, el rechazo de una ejecución sin sudo, el
rechazo de variantes operativas que el producto no admite, y la lógica que compara los seis flujos
del laboratorio con la expectativa de la política efectiva. La acreditación con kernel real
(helper, namespace, nftables) se hace en el laboratorio autorizado, no aquí.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

# El orquestador administrativo es Linux (POSIX): `windows-aigate.ps1` todavía no existe. En otras
# plataformas el módulo no es importable y estas comprobaciones no aplican; no se silencian.
pytest.importorskip("fcntl", reason="el orquestador administrativo es Linux/POSIX")

ROOT = Path(__file__).resolve().parents[2]
SHIM = ROOT / "linux-aigate.sh"
LAUNCHER = ROOT / "scripts" / "linux-launcher.sh"
NON_ROOT = pytest.mark.skipif(os.geteuid() == 0, reason="estas comprobaciones exigen no ser root")


def _run(*arguments: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    environment = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": os.environ.get("HOME", "/tmp"),
        "LANG": "C.UTF-8",
        **(env or {}),
    }
    return subprocess.run(
        list(arguments),
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        env=environment,
    )


def test_help_is_the_only_thing_that_does_not_need_privileges() -> None:
    result = _run("bash", str(SHIM), "--help")
    assert result.returncode == 0
    for command in ("up --user", "down", "update", "shell", "status", "verify"):
        assert command in result.stdout
    assert "LAB_ONLY" in result.stdout
    assert "nunca como root" in result.stdout


@NON_ROOT
def test_shim_refuses_privileged_commands_without_root() -> None:
    for command in ("up", "down", "update", "shell", "status", "verify"):
        result = _run("bash", str(SHIM), command)
        assert result.returncode == 1, command
        assert "necesita sudo" in result.stderr
    missing = _run("bash", str(SHIM))
    assert missing.returncode == 1 and "falta el comando" in missing.stderr


@NON_ROOT
def test_orchestrator_refuses_to_run_without_real_root() -> None:
    result = _run(
        sys.executable,
        "-c",
        "from aigate.admin.cli import main; raise SystemExit(main(['status']))",
        env={"PYTHONPATH": str(ROOT / "src")},
    )
    assert result.returncode == 1
    assert "root del sistema" in result.stderr


def test_orchestrator_rejects_operational_variants() -> None:
    for arguments in (
        ["up", "--lab"],
        ["lab", "up"],
        ["agent", "--", "opencode"],
        ["update", "--ref", "main"],
    ):
        result = _run(
            sys.executable,
            "-c",
            "import sys; from aigate.admin.cli import main; raise SystemExit(main(sys.argv[1:]))",
            *arguments,
            env={"PYTHONPATH": str(ROOT / "src")},
        )
        assert result.returncode in (1, 2), arguments
        assert "no admitid" in result.stderr or "uso:" in result.stderr


def test_shell_arguments_pick_the_configuration_that_carries_the_marker() -> None:
    from aigate.admin.commands.shell import _shell_arguments

    wrapper = Path("/tmp/rc")
    assert _shell_arguments("bash", wrapper) == ["--init-file", "/tmp/rc", "-i"]
    assert _shell_arguments("zsh", wrapper) == ["-i"]
    assert _shell_arguments("fish", None) == ["-l", "-i"]  # shell de inicio conocida
    assert _shell_arguments("nu", None) == ["-i"]  # shell sin `-l`: interactiva y punto


@pytest.mark.parametrize(
    ("shell", "rc_name", "template_name", "prompt_variable"),
    [("bash", ".bashrc", "BASH_RC", "PS1"), ("zsh", ".zshrc", "ZSH_RC", "PROMPT")],
)
def test_prompt_marker_survives_the_user_configuration(
    tmp_path: Path,
    shell: str,
    rc_name: str,
    template_name: str,
    prompt_variable: str,
) -> None:
    """El marcador se antepone *después* de cargar la configuración del usuario, sin editarla."""
    executable = shutil.which(shell)
    if executable is None:
        pytest.skip(f"{shell} no está instalado")
    from aigate.admin.commands import shell as shell_module

    home = tmp_path / "home"
    home.mkdir()
    (home / rc_name).write_text(f'{prompt_variable}="propio> "\n', encoding="utf-8")
    template = getattr(shell_module, template_name)
    assert rc_name in template and "(aigate-e7)" in template
    wrapper = tmp_path / ("aigate-bashrc" if shell == "bash" else ".zshrc")
    wrapper.write_text(template, encoding="utf-8")
    environment = {"HOME": str(home), "PATH": os.environ.get("PATH", "/usr/bin:/bin")}
    if shell == "bash":
        command = [executable, "--init-file", str(wrapper), "-i", "-c", 'printf %s "$PS1"']
    else:
        environment["ZDOTDIR"] = str(wrapper.parent)
        command = [executable, "-i", "-c", 'print -r -- "$PROMPT"']
    result = subprocess.run(
        command, capture_output=True, text=True, timeout=60, check=False, env=environment
    )
    assert result.stdout.startswith("(aigate-e7)"), result.stdout + result.stderr
    assert "propio> " in result.stdout  # la configuración del usuario se cargó y se conserva


def test_entrypoint_constants_match_the_orchestrator() -> None:
    """La puerta repite la raíz, el origen y el intérprete a propósito: antes de ejecutar el
    orquestador tiene que poder comprobarlos. Esta prueba impide que las dos copias se separen."""
    from aigate.admin import paths

    script = SHIM.read_text(encoding="utf-8")
    assert f'readonly ADMIN_ROOT="{paths.ADMIN_ROOT}"' in script
    assert f'readonly ORIGIN="{paths.ORIGIN}"' in script
    assert f'readonly SYSTEM_PYTHON="{paths.SYSTEM_PYTHON}"' in script
    assert '"$ADMIN_ROOT/state/active"' in script
    assert '"$ADMIN_ROOT/releases/$revision/linux-aigate.sh"' in script


def test_lab_setup_mirrors_the_trusted_helper_constants() -> None:
    """El laboratorio arranca el resolutor del perímetro con el estado del helper privilegiado:
    si el directorio o el nombre del agente se separan, el bloqueo por nombre deja de aplicarse."""
    from aigate.admin import paths

    lab = (ROOT / "scripts" / "lab_setup.sh").read_text(encoding="utf-8")
    installer = (ROOT / "scripts" / "enforcer_install.sh").read_text(encoding="utf-8")
    assert f'readonly HELPER_STATE="{paths.HELPER_STATE}"' in lab
    agent = installer.split('"agents": {', 1)[1].split('"', 2)[1]
    assert f'readonly AGENT="{agent}"' in lab
    assert '"$HELPER_STATE/$AGENT.dns"' in lab


def test_launcher_offers_the_internal_prepare_mode() -> None:
    result = _run("bash", str(LAUNCHER), "--help")
    assert result.returncode == 0
    assert "--prepare" in result.stdout
    # El arranque ordinario sigue siendo el mismo: el orquestador no añade otra forma de servir.
    script = LAUNCHER.read_text(encoding="utf-8")
    assert 'exec "$PY" -m aigate.api' in script


def _lab_demo():
    """``scripts/lab_demo.py`` por ruta: no es un paquete importable desde las pruebas."""
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "lab_demo_under_test", ROOT / "scripts" / "lab_demo.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _evidence(agent_ok: bool, child_ok: bool, external_ok: bool) -> dict:
    probes = {
        "agent_allowed": {"ok": agent_ok, "http_status": 200 if agent_ok else None},
        "child_allowed": {"ok": child_ok, "http_status": 200 if child_ok else None},
        "external_allowed": {"ok": external_ok, "http_status": 200 if external_ok else None},
        "agent_blocked": {"ok": agent_ok, "http_status": 200 if agent_ok else None},
        "child_blocked": {"ok": child_ok, "http_status": 200 if child_ok else None},
        "external_blocked": {"ok": external_ok, "http_status": 200 if external_ok else None},
    }
    expected = {
        "allowed": {"action": "ALLOW", "rule_id": None, "installed": False},
        "blocked": {"action": "ALLOW", "rule_id": None, "installed": False},
    }
    return {
        "probes": probes,
        "expected": expected,
        "counter_delta": {},
        "stable": True,
        "kernel_consistent": False,
        "correlation": {"state": "none"},
    }


def test_flow_check_accepts_the_six_flows_without_policy() -> None:
    assert _lab_demo().print_flows(_evidence(True, True, True)) == 0


def test_flow_check_flags_any_flow_that_does_not_match(capsys: pytest.CaptureFixture[str]) -> None:
    assert _lab_demo().print_flows(_evidence(True, False, True)) == 2
    assert "[FALLO]" in capsys.readouterr().out


def test_flow_check_flags_an_external_control_without_connectivity() -> None:
    assert _lab_demo().print_flows(_evidence(True, True, False)) == 2


def test_blocked_expectation_requires_a_verified_timeout() -> None:
    print_flows = _lab_demo().print_flows
    evidence = _evidence(True, True, True)
    evidence["expected"]["blocked"] = {"action": "BLOCK", "rule_id": "bl-lab", "installed": True}
    # Con la política aplicada, agente e hijo deben fallar por timeout: aquí conectan, así que el
    # flujo no se da por bueno aunque la conexión «funcione».
    assert print_flows(evidence) == 2
    evidence["probes"]["agent_blocked"] = {"ok": False, "outcome": "timeout"}
    evidence["probes"]["child_blocked"] = {"ok": False, "outcome": "timeout"}
    assert print_flows(evidence) == 0


def test_lab_demo_verify_fails_loudly_without_lab(tmp_path: Path) -> None:
    result = _run(
        sys.executable,
        str(ROOT / "scripts" / "lab_demo.py"),
        "verify",
        "--run-dir",
        str(tmp_path / "sin-laboratorio"),
        env={
            "PYTHONPATH": str(ROOT / "src"),
            "AIGATE_CONSOLE_DIR": str(tmp_path / "console"),
            "AIGATE_POLICY_STORE": str(tmp_path / "policy"),
        },
    )
    assert result.returncode == 1
    assert "VERIFY FALLA" in result.stderr
    assert "lab_setup.sh up" in result.stderr

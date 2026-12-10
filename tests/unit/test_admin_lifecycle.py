"""Orquestador administrativo: estado, exclusión mutua, revisiones y frontera de confianza.

Lo que se prueba aquí es la lógica que decide si una operación administrativa puede ejecutarse y
si una copia de código merece ser ejecutada como root: transiciones de estado, *lock*, comparación
de revisiones, verificación de propiedad y permisos, detección de cambios por componente y la
superficie de línea de órdenes. Nada de esto necesita root ni toca el kernel; la acreditación
privilegiada (helper, namespace real, nftables) se hace en el laboratorio autorizado y no se simula.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

# El orquestador administrativo es Linux (POSIX): `windows-aigate.ps1` todavía no existe. En otras
# plataformas el módulo no es importable y estas comprobaciones no aplican; no se silencian.
pytest.importorskip("fcntl", reason="el orquestador administrativo es Linux/POSIX")

from aigate.admin import components, gitops, paths, proc, report, runtime  # noqa: E402
from aigate.admin.cli import Options, UsageError, parse

ROOT = Path(__file__).resolve().parents[2]
OWNER = os.getuid()


def _git_repository(path: Path) -> Path:
    """Clon mínimo con lo que el orquestador exige a una copia ejecutable."""
    path.mkdir(parents=True, exist_ok=True)
    for relative, content in (
        (paths.LAUNCHER, "#!/usr/bin/env bash\n"),
        (paths.ENFORCER_INSTALL, "#!/usr/bin/env bash\n"),
        (paths.LAB_SETUP, "#!/usr/bin/env bash\n"),
        ("src/aigate/admin/cli.py", "def main(argv):\n    return 0\n"),
    ):
        target = path / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    environment = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": str(path),
        "GIT_CONFIG_NOSYSTEM": "1",
    }
    identity = ["-c", "user.email=test@example.invalid", "-c", "user.name=test"]
    # Un clon con umask 022 no deja nada escribible por grupo ni por otros; el del puesto puede
    # ser 002, así que se fija el umask de Git y se normaliza lo ya escrito.
    for item in [path, *path.rglob("*")]:
        item.chmod(0o755 if item.is_dir() else 0o644)
    for command in (
        ["git", "init", "--quiet", "-b", "main"],
        ["git", *identity, "add", "--all"],
        ["git", *identity, "commit", "--quiet", "-m", "inicial"],
    ):
        subprocess.run(
            command,
            cwd=path,
            check=True,
            env=environment,
            capture_output=True,
            umask=0o022,
        )
    return path


def test_layout_never_accepts_a_path_as_revision() -> None:
    layout = paths.Layout(Path("/opt/aigate"))
    assert layout.release("a" * 40) == Path("/opt/aigate/releases") / ("a" * 40)
    for invalid in ("../../etc", "main", "A" * 40, "a" * 39):
        with pytest.raises(ValueError):
            layout.release(invalid)


def test_origin_forms_are_the_same_repository() -> None:
    approved = paths.normalize_origin(paths.ORIGIN)
    for form in (
        "https://github.com/0xAnbu/AI-Gate.git",
        "https://github.com/0xAnbu/AI-Gate",
        "git@github.com:0xAnbu/AI-Gate.git",
        "ssh://git@github.com/0xAnbu/AI-Gate.git",
        "git://github.com/0xAnbu/AI-Gate",
    ):
        assert paths.normalize_origin(form) == approved
    assert paths.normalize_origin("https://github.com/otro/AI-Gate.git") != approved
    assert paths.normalize_origin("") == ""


def test_protected_rejects_foreign_owners_world_writable_and_writable_ancestors(
    tmp_path: Path,
) -> None:
    target = tmp_path / "releases"
    target.mkdir()
    target.chmod(0o755)  # el umask del puesto puede dejar 0775, que es escribible por el grupo
    assert paths.protected(Path(tmp_path / "no-existe"), owner=OWNER) is False
    assert paths.protected(target, owner=OWNER, check_parents=False) is True
    # El árbol temporal cuelga de un padre escribible por terceros: sin comprobar ancestros se
    # acepta, con ellos se rechaza. Es la diferencia entre «parece de root» y «es de root».
    assert paths.protected(target, owner=OWNER) is False
    world_writable = tmp_path / "abierto"
    world_writable.mkdir()
    world_writable.chmod(0o777)
    assert paths.protected(world_writable, owner=OWNER, check_parents=False) is False
    foreign = paths.protected(Path("/etc"), owner=OWNER, check_parents=False)
    assert foreign is (OWNER == 0)


def test_lock_is_exclusive_and_says_who_holds_it(tmp_path: Path) -> None:
    layout = paths.Layout(tmp_path)
    with runtime.Lock(layout, "up"):
        assert layout.lock_file.exists()
        holder = layout.lock_file.read_text(encoding="utf-8")
        assert f"pid={os.getpid()}" in holder and "command=up" in holder
        with pytest.raises(runtime.Busy) as error:
            with runtime.Lock(layout, "down"):
                pass
        assert "up" in str(error.value)
    with runtime.Lock(layout, "down"):  # liberado al salir
        pass


def test_instance_is_persisted_for_root_only(tmp_path: Path) -> None:
    layout = paths.Layout(tmp_path)
    instance = runtime.Instance(
        authorized_user="operador",
        authorized_uid=4242,
        workspace=Path("/home/operador/AI-Gate"),
        revision="b" * 40,
    )
    instance.store(layout)
    assert (layout.instance_file.stat().st_mode & 0o777) == 0o600
    restored = runtime.Instance.load(layout)
    assert restored == instance
    assert runtime.Instance.load(paths.Layout(tmp_path / "sin-instalacion")) is None


def test_state_rejects_unknown_values_and_flags_transitions(tmp_path: Path) -> None:
    layout = paths.Layout(tmp_path)
    assert runtime.State.load(layout).state == "STOPPED"
    runtime.State(state="UPDATING", command="update").store(layout)
    assert runtime.State.load(layout).transient is True
    layout.state_file.write_text(json.dumps({"state": "INVENTADO"}), encoding="utf-8")
    assert runtime.State.load(layout).state == "FAILED"
    runtime.State(state="RUNNING", command="up").store(layout)
    assert runtime.State.load(layout).transient is False


def test_verify_tree_rejects_unsafe_copies_and_accepts_a_clean_one(tmp_path: Path) -> None:
    repository = _git_repository(tmp_path / "clon")
    revision = gitops.head(repository)
    clean = {"owner": OWNER, "check_parents": False}
    assert gitops.verify_tree(repository, revision=revision, **clean) == []

    (repository / "suelto.txt").write_text("cambio\n", encoding="utf-8")
    problems = gitops.verify_tree(repository, revision=revision, **clean)
    assert any("cambios locales" in problem for problem in problems)
    (repository / "suelto.txt").unlink()

    link = repository / "enlace"
    link.symlink_to("/etc/passwd")
    assert any("enlaces" in problem for problem in gitops.verify_tree(repository, **clean))
    link.unlink()

    other = gitops.verify_tree(repository, revision="c" * 40, **clean)
    assert any("se esperaba" in problem for problem in other)
    assert any("no es de uid 0" in problem for problem in gitops.verify_tree(repository, owner=0))
    # Sin comprobar ancestros se acepta un árbol cuyo padre es escribible: el defecto se detecta.
    assert any(
        "escribible por terceros" in problem
        for problem in gitops.verify_tree(repository, owner=OWNER)
    )


def test_validate_sources_detects_broken_scripts_without_running_them(tmp_path: Path) -> None:
    broken = tmp_path / "roto"
    (broken / "scripts").mkdir(parents=True)
    (broken / "scripts" / "malo.sh").write_text("if [ 1 ; then\n", encoding="utf-8")
    (broken / "src" / "aigate" / "admin").mkdir(parents=True)
    (broken / "src" / "aigate" / "admin" / "cli.py").write_text("def (\n", encoding="utf-8")
    problems = gitops.validate_sources(broken)
    assert any("malo.sh" in problem for problem in problems)
    assert any("cli.py" in problem for problem in problems)
    assert gitops.validate_sources(ROOT) == []


def test_component_changes_tells_what_must_be_refreshed(tmp_path: Path) -> None:
    previous = tmp_path / "anterior"
    current = tmp_path / "nueva"
    for base in (previous, current):
        (base / "src" / "aigate" / "enforcement").mkdir(parents=True)
        (base / "frontend" / "src").mkdir(parents=True)
        (base / "requirements.txt").write_text("pandas==1\n", encoding="utf-8")
        (base / "frontend" / "src" / "main.tsx").write_text("uno\n", encoding="utf-8")
        (base / "src" / "aigate" / "enforcement" / "helper.py").write_text(
            "HELPER_VERSION = 'uno'\n", encoding="utf-8"
        )
    assert gitops.component_changes(previous, current) == {
        "dependencies": False,
        "frontend": False,
        "enforcer": False,
        "admin": False,
        "scripts": False,
    }
    (current / "frontend" / "src" / "main.tsx").write_text("dos\n", encoding="utf-8")
    (current / "src" / "aigate" / "enforcement" / "helper.py").write_text(
        "HELPER_VERSION = 'dos'\n", encoding="utf-8"
    )
    changes = gitops.component_changes(previous, current)
    assert changes["frontend"] is True and changes["enforcer"] is True
    assert changes["dependencies"] is False
    assert all(gitops.component_changes(None, current).values())  # primera instalación: todo


def test_dependencies_fingerprint_matches_the_launcher() -> None:
    """``scripts/linux-launcher.sh`` y ``components`` comparten la huella de dependencias."""
    expected = subprocess.run(
        [
            "bash",
            "-c",
            'cat requirements.txt requirements-dev.txt pyproject.toml | sha256sum | cut -d" " -f1',
        ],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    assert components.dependencies_hash(ROOT) == expected


def test_process_identity_detects_reused_or_missing_pids() -> None:
    current = proc.starttime(os.getpid())
    assert current is not None
    assert proc.alive(os.getpid(), current) is True
    assert proc.alive(os.getpid(), current + 1) is False
    assert proc.alive(0, current) is False
    assert proc.starttime(2**31 - 1) is None


def test_namespace_identifiers_are_normalized_for_comparison(tmp_path: Path) -> None:
    fake = tmp_path / "netns"
    fake.write_text("", encoding="utf-8")
    info = fake.stat()
    assert proc.display_netns(f"{info.st_dev}:{info.st_ino}") == f"net:[{info.st_ino}]"
    assert proc.display_netns("net:[4026532733]") == "net:[4026532733]"
    assert proc.display_netns(None) == "net:[?]"
    assert proc.netns_identity("aigate-no-existe") is None


def test_listener_pid_finds_the_process_that_listens() -> None:
    import socket

    if shutil.which("ss") is None:  # el runner sin iproute2 no puede comprobar la sonda
        pytest.skip("sin 'ss' (iproute2) no hay nada que comprobar")
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen()
    port = server.getsockname()[1]
    try:
        assert proc.subscriber_pids(port) == [os.getpid()]
    finally:
        server.close()
    assert proc.subscriber_pids(port) == []


def test_status_table_rejects_invented_states_and_aligns(capsys) -> None:
    rows = [
        report.Row("API", "RUNNING", "pid 1"),
        report.Row("Consola", "OK", "http://127.0.0.1:8501"),
    ]
    report.table(rows)
    printed = capsys.readouterr().out.splitlines()
    assert printed[0].split() == ["Componente", "Estado", "Información"]
    assert "RUNNING" in printed[2] and "pid 1" in printed[2]
    with pytest.raises(ValueError):
        report.table([report.Row("API", "RUNNIG", "")])


def test_egress_is_classified_from_its_four_pieces() -> None:
    """`INTERNET` exige ruta, forwarding, NAT y DNS; con la ruta a medias el aviso lo dice."""
    from aigate.admin import lab

    assert lab.egress_state(True, True, True, True)[0] == "INTERNET"
    for missing in ((False, True, True), (True, False, True), (True, True, False)):
        state, detail = lab.egress_state(True, *missing)
        assert state == "WARNING", detail
        assert "no sale" in detail
    assert lab.egress_state(False, False, False, False)[0] == "LAB_ONLY"
    assert {"LAB_ONLY", "INTERNET"} <= set(report.STATUSES)


def test_egress_names_match_the_lab_script() -> None:
    """La tabla, su comentario y el estado del host se nombran igual en los dos lados."""
    script = (ROOT / "scripts" / "lab_setup.sh").read_text(encoding="utf-8")
    assert f'readonly EGRESS_TABLE="{paths.EGRESS_TABLE}"' in script
    assert paths.EGRESS_MARK in script
    assert f'readonly STATE_DIR="{paths.EGRESS_STATE}"' in script
    # El namespace del script es el mismo que comprueba el orquestador.
    assert f'readonly NS="{paths.NETNS}"' in script
    assert f'readonly HOST_IP="{paths.LAB_HOST_IP}"' in script


def _context(tmp_path: Path):
    """Contexto mínimo para probar la resolución de cuenta y de checkout sin root."""
    from aigate.admin.context import Context

    layout = paths.Layout(tmp_path / "raiz")
    return Context(
        layout=layout,
        command="up",
        journal=runtime.Journal(layout),
        reporter=report.Reporter("prueba"),
        log=tmp_path / "operacion.log",
    )


def test_root_shell_must_name_the_authorized_account(tmp_path: Path, monkeypatch) -> None:
    """Sin `sudo` no hay cuenta implícita: root no es autorizable y `--user` es obligatorio."""
    from aigate.admin.context import resolve_user

    monkeypatch.setenv("AIGATE_INVOKED_BY", "root")
    with pytest.raises(runtime.AdminError) as error:
        resolve_user(_context(tmp_path), None, create=True)
    assert "--user" in error.value.action
    assert "shell de root" in error.value.action


def test_sudo_invoker_is_the_implicit_account(tmp_path: Path, monkeypatch) -> None:
    import pwd

    from aigate.admin.context import resolve_user

    account = pwd.getpwuid(os.getuid())
    monkeypatch.setenv("AIGATE_INVOKED_BY", account.pw_name)
    assert resolve_user(_context(tmp_path), None, create=True) == (account.pw_name, account.pw_uid)


def test_registered_account_wins_over_the_invoker(tmp_path: Path, monkeypatch) -> None:
    import pwd

    from aigate.admin.context import resolve_user

    context = _context(tmp_path)
    context.instance = runtime.Instance(
        authorized_user="operador", authorized_uid=4242, workspace=Path("/tmp/x"), revision="b" * 40
    )
    monkeypatch.setenv("AIGATE_INVOKED_BY", "root")
    assert resolve_user(context, None, create=False) == ("operador", 4242)
    try:
        pwd.getpwnam("nobody")
    except KeyError:  # pragma: no cover - el sistema no tiene `nobody`
        pytest.skip("el sistema no tiene la cuenta nobody")
    with pytest.raises(runtime.AdminError):
        resolve_user(context, "nobody", create=False)


def test_workspace_resolution_accepts_this_checkout(tmp_path: Path, monkeypatch) -> None:
    import pwd

    from aigate.admin.context import resolve_workspace

    if paths.normalize_origin(gitops.origin_of(ROOT)) != paths.normalize_origin(paths.ORIGIN):
        pytest.skip("el checkout de pruebas no viene del origen aprobado")
    monkeypatch.setenv("AIGATE_INVOKED_FROM", str(ROOT))
    account = pwd.getpwuid(os.getuid())
    resolved = resolve_workspace(_context(tmp_path), account.pw_name, os.getuid())
    assert resolved == ROOT
    with pytest.raises(runtime.AdminError):  # el árbol tiene otro dueño del autorizado
        resolve_workspace(_context(tmp_path), account.pw_name, os.getuid() + 1)


def test_usage_surface_is_the_six_commands_only() -> None:
    assert parse(["up", "--user", "kali"]) == ("up", Options(user="kali", assume_yes=False))
    assert parse(["down"])[0] == "down"
    for invalid in (
        ["up", "--lab"],
        ["lab", "up"],
        ["agent", "--", "opencode"],
        ["update", "--ref", "main"],
        ["status", "--fix"],
        ["down", "--user", "kali"],
        [],
        [""],
    ):
        with pytest.raises(UsageError):
            parse(invalid)

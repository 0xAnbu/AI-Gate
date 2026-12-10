"""Revisiones, copias protegidas y frontera de confianza de las actualizaciones.

Aquí vive todo lo que toca Git: resolver la revisión publicada, clonar y verificar una copia
protegida, activarla, mover el checkout ordinario y decidir qué componentes cambian entre dos
revisiones. Nada de esto se hace «a ojo»: cada paso comprueba su resultado.

La frontera de confianza de D-047 se conserva y se automatiza: el origen es una constante del
producto, la revisión se resuelve **una sola vez** por operación, el clon se verifica antes de
ejecutarse (mismo ``HEAD``, árbol limpio, propiedad de root, sin enlaces ni permisos de escritura
para terceros) y su código se valida sintácticamente antes de activarlo. Lo que una rama remota
no puede garantizar —que el contenido sea seguro— se sigue resolviendo con la autorización
administrativa de `update`, que se pide en la misma invocación.
"""

from __future__ import annotations

import ast
import os
import shutil
import subprocess
from hashlib import sha256
from pathlib import Path
from typing import Any

from . import paths
from .runtime import AdminError

GIT_TIMEOUT = 300


def git(
    *arguments: str, cwd: Path | None = None, timeout: int = GIT_TIMEOUT, check: bool = True
) -> subprocess.CompletedProcess[str]:
    """Git sin configuración del entorno: nunca hereda ``GIT_*`` del agente."""
    environment = {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": str(cwd) if cwd else "/root",
        "LANG": "C.UTF-8",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    command = ["git"]
    if cwd is not None:
        # root opera sobre el clon del usuario: sin esto Git rechaza el árbol por «dubious
        # ownership». Se autoriza solo esta ruta, no *.
        command += ["-c", f"safe.directory={cwd}"]
        command += ["-C", str(cwd)]
    command += list(arguments)
    result = subprocess.run(
        command,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        env=environment,
        stdin=subprocess.DEVNULL,
        umask=0o022,  # Git reescribe el índice: nunca debe quedar escribible por terceros
    )
    if check and result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise AdminError(f"git {arguments[0]} falló: {detail or 'sin salida'}")
    return result


def head(repository: Path) -> str:
    revision = git("rev-parse", "HEAD", cwd=repository).stdout.strip()
    if not paths.is_revision(revision):
        raise AdminError(f"no se pudo leer la revisión de {repository}: {revision!r}")
    return revision


def branch(repository: Path) -> str:
    name = git("rev-parse", "--abbrev-ref", "HEAD", cwd=repository).stdout.strip()
    return name


def origin_of(repository: Path) -> str:
    return git("remote", "get-url", "origin", cwd=repository, check=False).stdout.strip()


def dirty_files(repository: Path) -> list[str]:
    output = git("status", "--porcelain", "--untracked-files=all", cwd=repository).stdout
    return [line for line in output.splitlines() if line.strip()]


def resolve_origin_main(origin: str = paths.ORIGIN) -> str:
    """SHA de ``origin/main``. Una sola llamada por operación: la revisión no se mezcla."""
    result = subprocess.run(
        ["git", "ls-remote", "--heads", origin, paths.MAIN_REF],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        env={
            "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "HOME": "/root",
            "LANG": "C.UTF-8",
            "GIT_TERMINAL_PROMPT": "0",
        },
        stdin=subprocess.DEVNULL,
    )
    if result.returncode != 0:
        raise AdminError(
            f"no se pudo consultar {origin}: {(result.stderr or '').strip() or 'sin detalle'}",
            action="comprueba la conectividad y que el origen siga siendo accesible",
        )
    fields = result.stdout.split()
    if not fields or not paths.is_revision(fields[0]):
        raise AdminError(f"{origin} no publica {paths.MAIN_REF} (respuesta: {result.stdout!r})")
    return fields[0]


def verify_tree(
    root: Path,
    *,
    revision: str | None = None,
    owner: int = 0,
    clean: bool = True,
    check_parents: bool = True,
) -> list[str]:
    """Problemas que impiden ejecutar código de este árbol como root (lista vacía = apto)."""
    problems: list[str] = []
    if not root.is_dir():
        return [f"{root} no es un directorio"]
    if not paths.protected(root, owner=owner, check_parents=check_parents):
        problems.append(f"{root} (o un ancestro) no es de uid {owner} o es escribible por terceros")
    if revision is not None:
        try:
            actual = head(root)
        except AdminError as error:
            problems.append(str(error))
        else:
            if actual != revision:
                problems.append(f"la copia está en {actual} y se esperaba {revision}")
    if (root / ".git").exists():
        if clean:
            dirty = dirty_files(root)
            if dirty:
                problems.append(f"la copia tiene cambios locales: {', '.join(dirty[:5])}")
    else:
        problems.append(f"{root} no es un clon Git")
    for relative in (paths.LAUNCHER, paths.ENFORCER_INSTALL, paths.LAB_SETUP):
        if not (root / relative).is_file():
            problems.append(f"falta {relative}")
    unsafe = paths.symlinks_or_foreign_ownership(root, owner=owner)
    if unsafe:
        shown = ", ".join(str(item.relative_to(root)) for item in unsafe[:5])
        problems.append(f"contiene enlaces o ficheros de otro propietario: {shown}")
    return problems


def validate_sources(root: Path) -> list[str]:
    """Sintaxis de los scripts y módulos antes de activar una revisión (sin ejecutar nada)."""
    problems: list[str] = []
    shell_scripts = sorted(root.glob("*.sh")) + sorted((root / "scripts").glob("*.sh"))
    for script in shell_scripts:
        result = subprocess.run(
            ["bash", "-n", str(script)],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
            stdin=subprocess.DEVNULL,
        )
        if result.returncode != 0:
            problems.append(f"{script.relative_to(root)}: {(result.stderr or '').strip()}")
    for module in sorted((root / "src").rglob("*.py")):
        try:
            ast.parse(module.read_text(encoding="utf-8"), filename=str(module))
        except (OSError, SyntaxError, UnicodeDecodeError) as error:
            problems.append(f"{module.relative_to(root)}: {error}")
    if not (root / "src" / "aigate" / "admin" / "cli.py").is_file():
        problems.append("la revisión no contiene el orquestador (src/aigate/admin)")
    return problems


def stage_release(layout: paths.Layout, revision: str, origin: str = paths.ORIGIN) -> Path:
    """Clona y verifica la revisión indicada; devuelve su directorio definitivo.

    El clon se hace en un directorio oculto dentro de ``releases`` y solo se renombra cuando
    todas las comprobaciones pasan: una interrupción no deja una copia a medias en uso.
    """
    target = layout.release(revision)
    if target.is_dir():
        problems = verify_tree(target, revision=revision)
        if problems:
            raise AdminError(
                f"la copia protegida de {revision[:12]} está dañada: {'; '.join(problems)}",
                action=f"bórrala con 'sudo rm -rf {target}' y repite",
            )
        return target

    layout.releases.mkdir(parents=True, exist_ok=True)
    staging = layout.releases / f".staging.{os.getpid()}"
    shutil.rmtree(staging, ignore_errors=True)
    try:
        os.umask(0o022)
        git("clone", "--quiet", "--depth", "1", "--branch", "main", origin, str(staging))
        if head(staging) != revision:
            # `main` se movió entre la resolución y el clon: no se mezclan revisiones, se reintenta
            # una vez con la revisión original recién resuelta por el llamador.
            raise AdminError(
                f"origin/main cambió durante la operación (esperado {revision[:12]}, "
                f"obtenido {head(staging)[:12]})",
                action="repite 'sudo ./linux-aigate.sh update'",
            )
        problems = verify_tree(staging, revision=revision)
        if problems:
            raise AdminError(f"la copia clonada no es apta: {'; '.join(problems)}")
        problems = validate_sources(staging)
        if problems:
            raise AdminError(
                "la revisión publicada no pasa la validación de sintaxis: "
                + "; ".join(problems[:5]),
                action="no se activa; informa del fallo y espera una revisión corregida en main",
            )
        staging.rename(target)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return target


def active_revision(layout: paths.Layout) -> str | None:
    try:
        value = layout.active_pointer.read_text(encoding="utf-8").strip()
    except OSError:
        return None
    return value if paths.is_revision(value) else None


def activate(layout: paths.Layout, revision: str) -> None:
    """Activa una revisión: un único puntero, escrito de forma atómica."""
    if not layout.release(revision).is_dir():
        raise AdminError(f"no existe la copia protegida de {revision}")
    layout.state.mkdir(parents=True, exist_ok=True)
    temporary = layout.active_pointer.with_name("active.tmp")
    temporary.write_text(f"{revision}\n", encoding="utf-8")
    temporary.chmod(0o644)
    os.replace(temporary, layout.active_pointer)


def prune(layout: paths.Layout, keep: list[str]) -> list[str]:
    """Retira copias protegidas que ya no hacen falta (conserva siempre la activa y la anterior)."""
    removed: list[str] = []
    if not layout.releases.is_dir():
        return removed
    for candidate in sorted(layout.releases.iterdir()):
        if not candidate.is_dir() or candidate.name in keep:
            continue
        shutil.rmtree(candidate, ignore_errors=True)
        removed.append(candidate.name)
    return removed


def _file_digest(path: Path) -> str:
    try:
        return sha256(path.read_bytes()).hexdigest()
    except OSError:
        return "absent"


def tree_digest(root: Path, relatives: tuple[str, ...], trees: tuple[str, ...] = ()) -> str:
    """Huella del contenido de un conjunto de ficheros y árboles (sin Git, sin red)."""
    hasher = sha256()
    for relative in relatives:
        hasher.update(relative.encode())
        hasher.update(_file_digest(root / relative).encode())
    for relative in trees:
        base = root / relative
        if not base.is_dir():
            hasher.update(f"{relative}:absent".encode())
            continue
        for item in sorted(base.rglob("*")):
            if item.is_file():
                hasher.update(str(item.relative_to(root)).encode())
                hasher.update(_file_digest(item).encode())
    return hasher.hexdigest()


def component_changes(previous: Path | None, current: Path) -> dict[str, bool]:
    """Qué hay que refrescar al pasar de ``previous`` a ``current`` (``None`` = instalación)."""

    def changed(relatives: tuple[str, ...], trees: tuple[str, ...] = ()) -> bool:
        if previous is None:
            return True
        return tree_digest(previous, relatives, trees) != tree_digest(current, relatives, trees)

    return {
        "dependencies": changed(paths.DEPENDENCY_FILES),
        "frontend": changed(paths.FRONTEND_FILES, paths.FRONTEND_TREES),
        "enforcer": changed(paths.ENFORCER_FILES),
        "admin": changed((), paths.ADMIN_TREES),
        "scripts": changed((), paths.SCRIPT_TREES),
    }


def is_ancestor(repository: Path, ancestor: str, descendant: str) -> bool:
    """¿``ancestor`` está contenido en ``descendant``? (avance posible, sin descartar nada)."""
    result = git("merge-base", "--is-ancestor", ancestor, descendant, cwd=repository, check=False)
    return result.returncode == 0


def fast_forward(repository: Path, revision: str) -> bool:
    """Mueve el checkout ordinario a ``revision`` solo si es un avance y el árbol está limpio.

    Nunca descarta trabajo: con cambios locales, en una rama desligada o si la revisión no es
    descendiente de la actual, se aborta antes de tocar nada.
    """
    current = head(repository)
    if current == revision:
        return False
    dirty = dirty_files(repository)
    if dirty:
        raise AdminError(
            "el checkout ordinario tiene cambios locales sin confirmar: "
            + ", ".join(item.strip() for item in dirty[:5]),
            action="guarda o confirma esos cambios; no se descarta nada automáticamente",
        )
    name = branch(repository)
    if name == "HEAD":
        raise AdminError(
            f"el checkout ordinario está en una HEAD desligada ({current[:12]})",
            action="ponlo en la rama 'main' del repositorio y repite",
        )
    ancestor = git("merge-base", "--is-ancestor", current, revision, cwd=repository, check=False)
    if ancestor.returncode != 0:
        raise AdminError(
            f"el checkout ordinario ({name} en {current[:12]}) no puede avanzar a "
            f"{revision[:12]}: no es un descendiente",
            action="usa un checkout de la rama publicada, o guarda tu trabajo en una rama aparte",
        )
    git("-c", "advice.detachedHead=false", "merge", "--ff-only", revision, cwd=repository)
    if head(repository) != revision:
        raise AdminError(f"el checkout ordinario no quedó en {revision[:12]}")
    return True


def restore_workspace(repository: Path, previous: str, name: str) -> None:
    """Devuelve el checkout a ``previous`` sin descartar trabajo ajeno.

    Solo se usa para deshacer un avance que esta misma operación hizo (bajo *lock*, con el árbol
    verificado limpio). El ``update-ref`` es compare-and-swap: si la rama ya no está donde la
    dejamos, aborta en vez de pisar otra cosa.
    """
    current = head(repository)
    if current == previous:
        return
    git(
        "-c",
        "advice.detachedHead=false",
        "checkout",
        "--quiet",
        "--detach",
        previous,
        cwd=repository,
    )
    git("update-ref", f"refs/heads/{name}", previous, current, cwd=repository)
    git("-c", "advice.detachedHead=false", "checkout", "--quiet", name, cwd=repository)


def describe(repository: Path) -> dict[str, Any]:
    """Resumen de un árbol Git para `status`: revisión, rama y limpieza."""
    try:
        revision = head(repository)
    except AdminError:
        return {"ok": False, "detail": "no es un repositorio Git legible"}
    return {
        "ok": True,
        "revision": revision,
        "branch": branch(repository),
        "dirty": dirty_files(repository),
        "origin": origin_of(repository),
    }

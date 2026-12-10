"""Contexto común de un comando: instalación, usuario autorizado, registro y copia activa.

Todo lo que comparten ``up``, ``down``, ``update``, ``shell``, ``status`` y ``verify`` está aquí una
sola vez: de dónde sale el usuario autorizado, cómo se resuelve el checkout ordinario la primera
vez, cómo se carga la copia protegida activa y en qué fichero se escribe el detalle de la
operación.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

from . import gitops, paths
from .report import Reporter
from .runtime import AdminError, Instance, Journal, State, now_iso


@dataclass
class Context:
    layout: paths.Layout
    command: str
    journal: Journal
    reporter: Reporter
    log: Path
    instance: Instance | None = None

    # --- estado ---------------------------------------------------------------------------

    def state(self) -> State:
        return State.load(self.layout)

    def set_state(self, state: str, detail: str = "", revision: str = "") -> None:
        State(
            state=state,
            command=self.command,
            since=now_iso(),
            revision=revision,
            detail=detail,
        ).store(self.layout)

    def note(self, message: str) -> None:
        self.journal.append(self.log, message)

    # --- instalación ----------------------------------------------------------------------

    def require_instance(self) -> Instance:
        if self.instance is None:
            raise AdminError(
                "AI-Gate no está instalado en esta máquina",
                action="la primera instalación es 'sudo ./linux-aigate.sh up --user NOMBRE'",
            )
        return self.instance

    def require_release(self) -> Path:
        """Directorio de la copia protegida activa, verificado antes de ejecutar nada de él."""
        instance = self.require_instance()
        release = self.layout.release(instance.revision)
        problems = gitops.verify_tree(release, revision=instance.revision)
        if problems:
            raise AdminError(
                "la copia protegida activa no es apta: " + "; ".join(problems),
                action="ejecuta 'sudo ./linux-aigate.sh update' desde un checkout revisado",
            )
        return release


def build_context(layout: paths.Layout, command: str) -> Context:
    if not paths.real_root():
        raise AdminError(
            "este comando necesita root del sistema (sudo), no un user namespace",
            action="ejecútalo con sudo fuera de unshare",
        )
    _require_admin_root(layout)
    journal = Journal(layout)
    log = journal.begin(command)
    context = Context(
        layout=layout,
        command=command,
        journal=journal,
        reporter=Reporter(_title(command)),
        log=log,
    )
    context.instance = Instance.load(layout)
    return context


def _title(command: str) -> str:
    return {
        "up": "Starting",
        "down": "Stopping",
        "update": "Updating",
        "shell": "Shell",
        "status": "Status",
        "verify": "Verify",
    }.get(command, command)


def _require_admin_root(layout: paths.Layout) -> None:
    """Root solo desde una raíz administrativa protegida (no desde un árbol escribible)."""
    if not layout.root.exists():
        raise AdminError(
            f"no hay ninguna instalación administrativa en {layout.root}",
            action="el punto de entrada es ./linux-aigate.sh: crea la copia protegida",
        )
    if not paths.protected(layout.root):
        raise AdminError(
            f"{layout.root} no es de root o es escribible por terceros",
            action="ejecuta el orquestador desde la copia protegida (linux-aigate.sh lo resuelve)",
        )


def resolve_user(context: Context, requested: str | None, *, create: bool) -> tuple[str, int]:
    """Usuario autorizado: el de ``--user``, el registrado o el que invocó sudo.

    Nunca root y nunca un uid distinto del registrado: la autorización se persiste de forma segura
    (0600, root) y no se puede cambiar por accidente en un comando posterior.
    """
    import pwd

    instance = context.instance
    if requested is not None:
        if not paths.is_username(requested):
            raise AdminError(
                f"nombre de usuario no admitido: {requested!r}",
                action="usa la cuenta ordinaria del operador (letras minúsculas, dígitos, - y _)",
            )
        try:
            entry = pwd.getpwnam(requested)
        except KeyError as error:
            raise AdminError(f"el usuario {requested} no existe en el sistema") from error
        if entry.pw_uid == 0:
            raise AdminError("el usuario autorizado no puede ser root")
        if instance is not None and instance.authorized_user != requested:
            raise AdminError(
                f"esta instalación está autorizada para {instance.authorized_user}, "
                f"no para {requested}",
                action="sigue usando el usuario registrado; para cambiarlo, desinstala y repite",
            )
        return entry.pw_name, entry.pw_uid

    if instance is not None:
        return instance.authorized_user, instance.authorized_uid

    invoked_by = os.environ.get("AIGATE_INVOKED_BY", "").strip()
    if create and invoked_by and invoked_by != "root" and paths.is_username(invoked_by):
        entry = pwd.getpwnam(invoked_by)
        if entry.pw_uid != 0:
            return entry.pw_name, entry.pw_uid
    raise AdminError(
        "no hay usuario autorizado registrado",
        action="indica la cuenta ordinaria: 'sudo ./linux-aigate.sh up --user NOMBRE' "
        "(también desde una shell de root: './linux-aigate.sh up --user NOMBRE')",
    )


def resolve_workspace(context: Context, user: str, uid: int) -> Path:
    """Checkout ordinario donde vive la consola: el registrado o, en la primera instalación, el
    directorio desde el que se invocó el comando."""
    instance = context.instance
    if instance is not None:
        return instance.workspace
    invoked_from = Path(os.environ.get("AIGATE_INVOKED_FROM", "") or Path.cwd()).resolve()
    candidate = invoked_from
    if not (candidate / paths.LAUNCHER).is_file():
        raise AdminError(
            f"{candidate} no contiene {paths.LAUNCHER}: no parece un checkout de AI-Gate",
            action="ejecuta 'sudo ./linux-aigate.sh up --user NOMBRE' desde tu clon del proyecto",
        )
    if not (candidate / ".git").exists():
        raise AdminError(
            f"{candidate} no es un clon Git: la revisión instalada no se podría acreditar",
            action="usa un clon del repositorio (git clone) como checkout ordinario",
        )
    try:
        owner = candidate.stat().st_uid
    except OSError as error:
        raise AdminError(f"no se puede leer {candidate}: {error}") from error
    if owner != uid:
        raise AdminError(
            f"{candidate} pertenece a uid {owner} y no a {user} (uid {uid})",
            action="ejecuta el comando desde el checkout de esa cuenta",
        )
    origin = gitops.origin_of(candidate)
    if paths.normalize_origin(origin) != paths.normalize_origin(paths.ORIGIN):
        raise AdminError(
            f"el checkout {candidate} no viene del origen aprobado "
            f"({origin or 'sin remoto'} ≠ {paths.ORIGIN})",
            action="usa un clon del repositorio oficial; el origen no es configurable",
        )
    if paths.protected(candidate, owner=0):
        raise AdminError(
            f"{candidate} es un árbol de root: el checkout ordinario debe ser del operador",
            action="usa un clon en la cuenta que ejecutará la consola",
        )
    return candidate


def register_instance(
    context: Context, user: str, uid: int, workspace: Path, revision: str, *, create: bool
) -> Instance:
    """Registra (o recupera) la instalación. Primera vez: todo; después: solo lo que falte."""
    existing = context.instance
    if existing is not None and not create:
        return existing
    instance = Instance(
        authorized_user=user,
        authorized_uid=uid,
        workspace=workspace,
        revision=revision,
        created_at=existing.created_at if existing else now_iso(),
    )
    instance.store(context.layout)
    context.instance = instance
    return instance


def system_summary() -> dict[str, object]:
    """Datos del sistema que el operador necesita ver, leídos de ``/etc/os-release``."""
    data: dict[str, object] = {"name": "sistema desconocido", "id": ""}
    try:
        for line in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition("=")
            value = value.strip().strip('"')
            if key == "PRETTY_NAME":
                data["name"] = value
            elif key == "ID":
                data["id"] = value
    except OSError:
        pass
    data["kernel"] = os.uname().release
    return data


def missing_tools() -> list[str]:
    """Herramientas de sistema de las que depende el producto (no se instalan aquí)."""
    return [
        tool for tool in ("git", "ip", "nft", "ss", "zeek", "tcpdump") if not shutil.which(tool)
    ]

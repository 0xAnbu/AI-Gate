"""``up``: prepara lo que falte y arranca AI-Gate completo, incluido el enforcement.

No duplica el trabajo de los mecanismos existentes: el entorno Python, el artefacto del frontend,
los almacenes y los datos de demostración los prepara ``linux-launcher.sh`` (como el usuario
autorizado); el helper lo instala ``scripts/enforcer_install.sh`` y el laboratorio lo crea
``scripts/lab_setup.sh``. Este módulo decide *si* hace falta cada cosa, en qué orden y qué se
verifica antes de dar el arranque por bueno.

Si algo falla, solo se deshace lo que esta misma ejecución creó: un laboratorio que ya existía, un
helper ya instalado o una consola ya arrancada se conservan.
"""

from __future__ import annotations

from .. import components, enforcer, gitops, lab, paths, proc
from .. import context as ctx
from ..console import Console
from ..runtime import AdminError

REQUIRED_TOOLS = ("git", "ip", "nft", "ss", "tcpdump")


def run(context: ctx.Context, options) -> int:
    reporter = context.reporter
    reporter.start()
    layout = context.layout

    system = ctx.system_summary()
    _require_system(reporter, system)
    user, uid = ctx.resolve_user(context, options.user, create=True)
    reporter.ok("Usuario autorizado", f"{user} (uid {uid})")

    revision = gitops.active_revision(layout)
    if revision is None:
        raise AdminError(
            "no hay una copia administrativa activa",
            action="repite el comando; linux-aigate.sh instala la copia protegida en la "
            "primera ejecución",
        )
    release = layout.release(revision)
    problems = gitops.verify_tree(release, revision=revision)
    if problems:
        raise AdminError(
            "la copia protegida no es apta: " + "; ".join(problems),
            action="ejecuta 'sudo ./linux-aigate.sh update' desde un checkout revisado",
        )
    reporter.ok("Repositorio protegido", f"{revision[:12]} ({release})")

    workspace = ctx.resolve_workspace(context, user, uid)
    instance = ctx.register_instance(context, user, uid, workspace, revision, create=True)
    _ensure_workspace_at(context, instance, revision)
    info = gitops.describe(workspace)
    reporter.ok("Repositorio ordinario", f"{info['branch']} en {info['revision'][:12]}")

    context.set_state("STARTING", detail=f"up sobre {revision}", revision=revision)
    console = Console(layout, instance)
    foreign = console.foreign_listener()
    if foreign is not None:
        raise AdminError(
            f"el puerto {console.port} lo ocupa el proceso {foreign}, "
            "que no es la consola de AI-Gate",
            action="libéralo antes de arrancar; no se detiene un proceso ajeno",
        )
    created_lab = False
    started_console = False
    try:
        # 1. Entorno Python, artefacto, almacenes y datos de demostración (mecanismo existente).
        console.prepare()
        _report_environment(reporter, instance)
        _report_frontend(reporter, instance)
        reporter.ok("Almacenes locales", "var/policy y var/console (idempotente)")

        # 2. Enforcement: huellas, versión y compatibilidad del helper.
        _ensure_enforcer(reporter, context, release, instance)

        # 3. Laboratorio: namespace, veth, testigo ajeno y fixture del agente.
        created_lab = lab.ensure(release, instance) == "creado"
        _report_lab(reporter, uid, created=created_lab)

        # 4. Consola: arranque en segundo plano y salud.
        was_running = console.running()
        console.start()
        started_console = not was_running
        health = console.health()
        if health is None:
            raise AdminError(f"la consola no responde en {console.url}")
        reporter.ok("Consola", console.url)
        reporter.ok("API", f"salud correcta (versión {(health or {}).get('version')})")
    except BaseException:
        _undo(console, context, release, instance, started_console, created_lab)
        raise

    context.set_state("RUNNING", detail=f"operativo sobre {revision}", revision=revision)
    reporter.summary(_summary(context, console, instance))
    return 0


def _require_system(reporter, system: dict[str, object]) -> None:
    if system.get("id") in ("", "unknown"):
        raise AdminError("no se pudo identificar el sistema operativo (/etc/os-release)")
    if not paths.SYSTEM_PYTHON.is_file():
        raise AdminError(
            f"falta {paths.SYSTEM_PYTHON}",
            action="instala python3 del sistema (>= 3.12), lo usan el orquestador y el helper",
        )
    missing = [tool for tool in REQUIRED_TOOLS if not _which(tool)]
    if missing:
        raise AdminError(
            "faltan herramientas de sistema: " + ", ".join(missing),
            action=_install_hint(str(system.get("id", "")), missing),
        )
    reporter.ok("Requisitos del sistema", f"{system.get('name')} ({system.get('kernel')})")


def _which(tool: str) -> bool:
    import shutil

    return shutil.which(tool) is not None


def _install_hint(identifier: str, missing: list[str]) -> str:
    packages = " ".join("zeek" if item == "zeek" else item for item in missing)
    if identifier in ("debian", "ubuntu", "kali"):
        return (
            f"instálalas como administrador: 'sudo apt install {packages}'; zeek 9.x procede del "
            "repositorio oficial de Zeek (docs/DECISIONS.md)"
        )
    return f"instala {', '.join(missing)} con el gestor de tu distribución"


def _ensure_workspace_at(context, instance, revision: str) -> None:
    """Ambos componentes en la misma revisión, sin descartar trabajo ni retroceder."""
    current = gitops.head(instance.workspace)
    if current == revision:
        return
    if gitops.is_ancestor(instance.workspace, current, revision):
        gitops.fast_forward(instance.workspace, revision)
        context.note(f"checkout ordinario avanzado {current[:12]} → {revision[:12]}")
        return
    ahead = gitops.is_ancestor(instance.workspace, revision, current)
    reason = (
        "el checkout ordinario va por delante de la instalación"
        if ahead
        else "el checkout ordinario no es un descendiente de la instalación"
    )
    raise AdminError(
        f"{reason} ({current[:12]} ≠ {revision[:12]})",
        action="ejecuta 'sudo ./linux-aigate.sh update' para alinear ambos componentes",
    )


def _report_environment(reporter, instance) -> None:
    probe = components.python_environment(instance)
    if probe.state != "OK":
        raise AdminError(
            f"el entorno Python del checkout no está utilizable: {probe.detail}",
            action="revisa la preparación del entorno ('rm -rf .venv' y repite 'up')",
        )
    reporter.ok("Entorno Python", probe.detail)
    deps = components.dependencies(instance)
    if deps.state == "ERROR":
        raise AdminError(
            f"las dependencias del producto no se pueden importar: {deps.detail}",
            action="revisa la salida de pip en el registro de esta operación",
        )
    if deps.state == "OK":
        reporter.ok("Dependencias", deps.detail)
    else:
        reporter.warn("Dependencias", deps.detail)


def _report_frontend(reporter, instance) -> None:
    probe = components.frontend(instance)
    if probe.state == "OK":
        reporter.ok("Frontend", probe.detail)
        return
    if probe.state == "WARNING":
        # Fuentes más nuevas que el artefacto: no está vigente, así que se recompila.
        reporter.warn("Frontend", probe.detail + "; recompilando el artefacto")
        components.build_bundle(instance)
        probe = components.frontend(instance)
        if probe.state != "OK":
            raise AdminError(
                f"el artefacto del frontend sigue sin ser válido después de compilarlo: "
                f"{probe.detail}"
            )
        reporter.ok("Frontend", probe.detail)
        return
    reporter.skip("Frontend", probe.detail + "; compilando el artefacto")
    components.build_bundle(instance)
    probe = components.frontend(instance)
    if probe.state != "OK":
        raise AdminError(
            f"el artefacto del frontend no se pudo producir: {probe.detail}",
            action="comprueba que Node >= 22 está instalado y que hay red hacia el registro npm",
        )
    reporter.ok("Frontend", probe.detail)


def _ensure_enforcer(reporter, context, release, instance) -> None:
    observed = enforcer.observe(release, instance)
    if observed.compatible:
        reporter.ok("Enforcer", f"helper {observed.helper_version} con huellas correctas")
        return
    reporter.skip("Enforcer", "; ".join(observed.problems) or "no instalado")
    result = enforcer.install(release, instance.authorized_user)
    context.note((result.stdout or "") + (result.stderr or ""))
    if result.returncode != 0:
        detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
        raise AdminError(
            f"el instalador del helper falló (código {result.returncode})"
            + (f": {detail[-1]}" if detail else ""),
            action="revisa el registro de la operación; el laboratorio no está activo sin helper",
        )
    observed = enforcer.observe(release, instance)
    if not observed.compatible:
        raise AdminError(
            "el helper quedó instalado pero no es compatible: " + "; ".join(observed.problems),
            action="ejecuta 'sudo ./linux-aigate.sh update' o revisa /etc/aigate",
        )
    reporter.ok("Enforcer", f"helper {observed.helper_version} instalado y verificado")


def _report_lab(reporter, uid: int, *, created: bool) -> None:
    current = lab.namespace()
    if not current.present:
        raise AdminError(f"el laboratorio {paths.NETNS} no existe")
    identity = proc.display_netns(current.identity)
    reporter.ok(
        "Namespace",
        f"{paths.NETNS} {identity} ({len(current.members)} procesos, creado ahora)"
        if created
        else f"{paths.NETNS} {identity} ({len(current.members)} procesos, reutilizado)",
    )
    egress = lab.egress()
    if egress.state == "INTERNET":
        reporter.ok("Egreso", f"{egress.state}: {egress.detail}")
    else:
        reporter.warn("Egreso", f"{egress.state}: {egress.detail}")
    info = lab.agent_info(uid)
    if lab.agent_alive(info) and lab.membership_matches(uid, info):
        reporter.ok("Laboratorio", f"fixture del agente pid {info['pid']} dentro de {identity}")
        return
    reporter.warn(
        "Laboratorio",
        "el namespace existe pero el fixture del agente no está vivo: 'down' y 'up' lo recrean",
    )


def _summary(context, console, instance) -> list[str]:
    effective = "NONE"
    try:
        response = enforcer.status(instance.authorized_user)
    except AdminError:
        response = None
    if response is not None:
        current = (response.get("current") or {}).get("effective") or {}
        if current.get("revision"):
            effective = str(current["revision"])
    return [
        f"{paths.PRODUCT} is running",
        f"Console: {console.url}",
        "Connectivity: LAB_ONLY",
        f"Effective policy: {effective}",
    ]


def _undo(console, context, release, instance, started_console: bool, created_lab: bool) -> None:
    """Revierte solo lo creado por esta ejecución; lo preexistente se conserva."""
    if started_console:
        try:
            console.stop()
        except AdminError as error:
            context.note(f"no se pudo detener la consola recién arrancada: {error.message}")
    if created_lab:
        try:
            lab.teardown(release, instance)
        except AdminError as error:
            context.note(f"no se pudo retirar el laboratorio recién creado: {error.message}")

"""``update``: actualización transaccional desde ``origin/main``.

La revisión se resuelve **una vez**: no se acepta rama, commit, tag ni URL, y `main` no puede
moverse a mitad de la operación (si se mueve, el clon no coincide y se aborta sin mezclar).

La transacción es: *staging* (clonar, verificar y validar la sintaxis) → **autorización
administrativa en la misma invocación** → activación del puntero, avance del checkout ordinario y
refresco de los componentes que hayan cambiado → verificación → y, si algo falla, vuelta atrás al
puntero, al checkout y al helper anteriores.

Antes de modificar nada se comprueba que la actualización sea segura: sin cambios locales en el
checkout ordinario, y sin una política efectiva cuya continuidad no se pueda garantizar.
"""

from __future__ import annotations

import sys
from dataclasses import replace
from pathlib import Path

from .. import components, enforcer, gitops, lab, paths
from .. import context as ctx
from ..console import Console
from ..runtime import AdminError


def run(context: ctx.Context, options) -> int:
    reporter = context.reporter
    reporter.start()
    layout = context.layout
    instance = context.require_instance()
    previous_state = context.state().state or "STOPPED"
    previous_revision = instance.revision
    previous_release = layout.release(previous_revision)

    context.set_state("UPDATING", detail=f"desde {previous_revision}", revision=previous_revision)
    revision = gitops.resolve_origin_main()
    reporter.ok("origin/main", revision[:12])

    if revision == previous_revision:
        problems = gitops.verify_tree(previous_release, revision=previous_revision)
        if problems:  # la instalación está tocada: se repara aunque no haya revisión nueva
            reporter.warn("Instalación", "copia protegida no apta: " + "; ".join(problems))
        else:
            reporter.ok("Instalación", "ya está en la revisión publicada: no hay nada que hacer")
        context.set_state(previous_state, detail="sin cambios", revision=previous_revision)
        reporter.summary([f"{paths.PRODUCT} is {previous_state.lower()}"])
        return 0

    _require_clean_workspace(instance)

    staging = gitops.stage_release(layout, revision)
    reporter.ok("Copia protegida", f"{revision[:12]} clonada, verificada y validada")
    changes = gitops.component_changes(previous_release, staging)
    reporter.ok("Componentes", _describe_changes(changes))
    effective = _require_policy_continuity(reporter, instance, changes)
    _authorize(context, instance, revision, changes, options)

    console = Console(layout, instance)
    was_running = console.running()
    workspace_head = gitops.head(instance.workspace)
    workspace_branch = gitops.branch(instance.workspace)
    moved = False
    activated = False
    helper_reinstalled = False
    try:
        if was_running:
            reporter.ok("Consola", console.stop() + " para cambiar la revisión")
        gitops.fast_forward(instance.workspace, revision)
        moved = True
        reporter.ok("Repositorio ordinario", f"{workspace_branch} en {revision[:12]}")
        instance = replace(instance, revision=revision)
        instance.store(layout)
        context.instance = instance
        gitops.activate(layout, revision)
        activated = True
        reporter.ok("Activación", f"revisión activa {revision[:12]}")

        if changes["frontend"]:
            reporter.skip("Frontend", "las fuentes cambiaron: recompilando el artefacto")
            components.build_bundle(instance)
            reporter.ok("Frontend", components.frontend(instance).detail)
        console.prepare()
        if changes["dependencies"]:
            reporter.ok("Dependencias", components.dependencies(instance).detail)
        if changes["enforcer"] or not enforcer.observe(staging, instance).compatible:
            result = enforcer.install(staging, instance.authorized_user)
            context.note((result.stdout or "") + (result.stderr or ""))
            helper_reinstalled = True
            if result.returncode != 0:
                raise AdminError(f"el instalador del helper falló (código {result.returncode})")
            reporter.ok("Helper", f"reinstalado desde {revision[:12]}")
        observed = enforcer.observe(staging, instance)
        if not observed.compatible:
            raise AdminError("el helper no quedó compatible: " + "; ".join(observed.problems))
        reporter.ok("Enforcer", f"helper {observed.helper_version} verificado")
        if effective is not None:
            _verify_policy_survived(reporter, instance, effective)

        if was_running:
            console.start()
            if console.health() is None:
                raise AdminError(f"la consola no responde después de actualizar ({console.url})")
            reporter.ok("Consola", f"de nuevo en marcha en {console.url}")
        else:
            reporter.skip("Consola", "estaba detenida: sigue detenida")
    except BaseException:
        _rollback(
            context,
            instance,
            console,
            revision,
            previous_revision,
            previous_release,
            moved,
            activated,
            helper_reinstalled,
            workspace_head,
            workspace_branch,
            was_running,
        )
        raise

    gitops.prune(layout, keep=[revision, previous_revision])
    context.set_state(
        "RUNNING" if was_running else "STOPPED",
        detail=f"actualizado a {revision}",
        revision=revision,
    )
    reporter.summary(
        [
            f"{paths.PRODUCT} updated",
            f"Previous: {previous_revision[:12]}",
            f"Current:  {revision[:12]}",
            f"State:    {'RUNNING' if was_running else 'STOPPED'}",
        ]
    )
    return 0


def _require_clean_workspace(instance) -> None:
    dirty = gitops.dirty_files(instance.workspace)
    if dirty:
        raise AdminError(
            "el checkout ordinario tiene cambios locales sin confirmar: "
            + ", ".join(item.strip() for item in dirty[:5]),
            action="no se descarta nada: guarda o confirma esos cambios y repite 'update'",
        )


def _require_policy_continuity(reporter, instance, changes: dict[str, bool]) -> str | None:
    """¿Se puede actualizar sin poner en riesgo la política que hay aplicada?

    La tabla vive en el kernel del namespace y sobrevive a reiniciar la consola: si el enforcer no
    cambia y el namespace es el mismo al que está vinculada, la política sigue aplicada y la
    actualización no la toca. Se aborta cuando la continuidad **no** se puede garantizar: enforcer
    nuevo (la semántica de las reglas puede cambiar), operación sin resolver o vínculo con otro
    namespace. Devuelve la revisión efectiva que hay que volver a comprobar al final.
    """
    try:
        response = enforcer.status(instance.authorized_user)
    except AdminError:
        reporter.skip("Política efectiva", "el helper no responde: sin política que conservar")
        return None
    current = response.get("current") or {}
    recovery = current.get("recovery")
    if recovery or current.get("pending"):
        raise AdminError(
            "hay una operación de enforcement sin resolver o con recuperación pendiente",
            action="resuélvela desde la consola (docs/POLICY.md §10.7) antes de actualizar",
        )
    effective = current.get("effective") or {}
    revision = effective.get("revision")
    if not revision:
        reporter.ok("Política efectiva", "NONE")
        return None
    if changes.get("enforcer"):
        raise AdminError(
            f"hay una política efectiva ({revision}) y esta actualización cambia el enforcer: su "
            "continuidad no se puede garantizar",
            action="retírala desde la consola (cleanup) o ejecuta 'sudo ./linux-aigate.sh down' y "
            "repite 'update'",
        )
    binding = (current.get("binding") or {}).get("netns_id")
    live = lab.namespace().identity
    if binding and live and str(binding) != live:
        raise AdminError(
            f"la política efectiva ({revision}) está vinculada a {binding} y el laboratorio actual "
            f"es {live}",
            action="recrea el laboratorio y resuelve el vínculo (rebind) antes de actualizar",
        )
    reporter.ok(
        "Política efectiva",
        f"{revision} sigue aplicada: el enforcer no cambia y el namespace es el mismo",
    )
    return str(revision)


def _verify_policy_survived(reporter, instance, expected: str) -> None:
    """La política que había aplicada tiene que seguir siendo la efectiva después de actualizar."""
    try:
        response = enforcer.status(instance.authorized_user)
    except AdminError as error:
        raise AdminError(
            f"no se puede comprobar la política efectiva después de actualizar: {error.message}"
        ) from error
    effective = (response.get("current") or {}).get("effective") or {}
    if effective.get("revision") != expected:
        raise AdminError(
            "la política efectiva cambió durante la actualización "
            f"({expected} → {effective.get('revision') or 'ninguna'})"
        )
    reporter.ok("Política efectiva", f"{expected} sigue siendo la efectiva")


def _describe_changes(changes: dict[str, bool]) -> str:
    names = {
        "dependencies": "dependencias Python",
        "frontend": "frontend",
        "enforcer": "enforcer",
        "admin": "orquestador",
        "scripts": "scripts",
    }
    changed = [label for key, label in names.items() if changes.get(key)]
    return ", ".join(changed) if changed else "sin cambios en los componentes conocidos"


def _authorize(context, instance, revision: str, changes: dict[str, bool], options) -> None:
    """Autorización administrativa dentro de la misma invocación (D-047, frontera de confianza)."""
    reporter = context.reporter
    reporter.ok("Verificación", "origen aprobado, árbol de root, HEAD exacto, sintaxis validada")
    if getattr(options, "assume_yes", False):
        return
    print(file=sys.stdout)
    print(f"Se va a actualizar {paths.PRODUCT}:", file=sys.stdout)
    print(f"  revisión instalada: {instance.revision}", file=sys.stdout)
    print(f"  revisión nueva:     {revision}", file=sys.stdout)
    print(f"  componentes:        {_describe_changes(changes)}", file=sys.stdout)
    print(
        "  política efectiva:  ninguna (comprobado antes de empezar)",
        file=sys.stdout,
    )
    if not sys.stdin.isatty():
        raise AdminError(
            "la actualización necesita una terminal para autorizarse",
            action="ejecuta 'sudo ./linux-aigate.sh update' interactivamente; no se aplica nada "
            "sin autorización administrativa",
        )
    answer = input("¿Aplicar la actualización? [s/N] ").strip().lower()
    if answer not in ("s", "si", "sí", "y", "yes"):
        raise AdminError(
            "actualización no autorizada: no se ha modificado nada",
            action="vuelve a ejecutar 'update' cuando quieras aplicarla",
        )


def _rollback(
    context,
    instance,
    console,
    revision: str,
    previous_revision: str,
    previous_release: Path,
    moved: bool,
    activated: bool,
    helper_reinstalled: bool,
    workspace_head: str,
    workspace_branch: str,
    was_running: bool,
) -> None:
    """Vuelta atrás: puntero, checkout y helper a como estaban, y el estado anterior restaurado."""
    reporter = context.reporter
    reporter.warn("Recuperación", f"revirtiendo a {previous_revision[:12]}")
    if helper_reinstalled:
        result = enforcer.install(previous_release, instance.authorized_user)
        context.note((result.stdout or "") + (result.stderr or ""))
        if result.returncode != 0:
            reporter.fail("Helper", "no se pudo reinstalar el helper anterior")
    if activated:
        gitops.activate(context.layout, previous_revision)
    if moved:
        try:
            gitops.restore_workspace(instance.workspace, workspace_head, workspace_branch)
        except AdminError as error:
            reporter.fail("Repositorio ordinario", error.message)
    instance = replace(instance, revision=previous_revision)
    instance.store(context.layout)
    context.instance = instance
    if was_running:
        try:
            console.start()
        except AdminError as error:
            reporter.fail("Consola", error.message)
    context.set_state(
        "RUNNING" if was_running else "STOPPED",
        detail=f"actualización a {revision} revertida",
        revision=previous_revision,
    )

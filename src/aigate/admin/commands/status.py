"""``status``: diagnóstico integral, en solo lectura.

La tabla responde a «¿qué hay y en qué estado real?» con evidencia observada, no con la última
intención registrada: se distinguen proceso existente de proceso operativo, helper instalado de
helper compatible, política guardada de política efectiva, namespace existente de namespace
acreditado y cgroup de frontera de enforcement.

Salvo la reconciliación que el propio contrato del helper hace al consultar su estado (documentada
en ``docs/POLICY.md`` §10.2, y anotada aquí cuando ocurre), este comando no modifica nada: no
arranca, no aplica, no repara y no borra.
"""

from __future__ import annotations

import pwd
from pathlib import Path

from .. import components, enforcer, gitops, lab, paths, proc
from .. import context as ctx
from ..console import Console
from ..report import Row, table
from ..runtime import AdminError


def run(context: ctx.Context, options) -> int:
    instance = context.instance
    if instance is None:
        table(_empty_table())
        return 0
    layout = context.layout
    release = layout.release(instance.revision)
    console = Console(layout, instance)
    observed = console.describe()
    current = lab.namespace()
    recorded = context.state()

    rows = [
        _global_row(observed, current, recorded),
        _user_row(instance),
        _protected_row(layout, instance),
        _workspace_row(instance),
        _probe_row("Dependencias", components.dependencies(instance)),
        _probe_row("Entorno Python", components.python_environment(instance)),
        _probe_row("Frontend", components.frontend(instance)),
    ]
    rows.extend(_console_rows(console, observed))
    rows.extend(_enforcement_rows(instance, release))
    rows.extend(
        [
            _namespace_row(current),
            _interfaces_row(current),
            _probe_row("Cgroups", components.cgroups(instance)),
            _processes_row(current),
            _policy_row(instance),
            _probe_row("Kernel", components.kernel_consistency()),
            _pending_row(recorded),
            _probe_row("Conectividad", components.connectivity()),
        ]
    )
    table(rows)
    return 0


def _empty_table() -> list[Row]:
    labels = (
        "AI-Gate",
        "Usuario",
        "Repositorio protegido",
        "Repositorio ordinario",
        "Dependencias",
        "Entorno Python",
        "Frontend",
        "API",
        "Consola",
        "Enforcer",
        "Sudoers",
        "Namespace",
        "Interfaces",
        "Cgroups",
        "Agentes y shells",
        "Política efectiva",
        "Kernel",
        "Operaciones pendientes",
        "Conectividad",
    )
    rows = [
        Row(label, "NOT_APPLICABLE", "no hay ninguna instalación registrada") for label in labels
    ]
    rows[15] = Row("Política efectiva", "NONE", "sin helper instalado")
    rows[16] = _probe_row("Kernel", components.kernel_consistency())
    rows[18] = _probe_row("Conectividad", components.connectivity())
    return rows


def _global_row(observed, current, recorded) -> Row:
    if observed["healthy"] and current.present:
        return Row("AI-Gate", "RUNNING", f"estado registrado {recorded.state}")
    if observed["healthy"]:
        return Row("AI-Gate", "DEGRADED", "consola en marcha sin laboratorio")
    if recorded.state == "RUNNING":
        return Row("AI-Gate", "DEGRADED", "el estado registrado dice RUNNING y no responde")
    if current.present or observed["pid"]:
        return Row("AI-Gate", "DEGRADED", "quedan recursos operativos sin servicio")
    return Row("AI-Gate", "STOPPED", f"estado registrado {recorded.state}")


def _user_row(instance) -> Row:
    try:
        entry = pwd.getpwnam(instance.authorized_user)
    except KeyError:
        return Row(
            "Usuario",
            "ERROR",
            f"{instance.authorized_user} (uid {instance.authorized_uid}) ya no existe",
        )
    if entry.pw_uid != instance.authorized_uid:
        return Row("Usuario", "ERROR", f"el uid cambió: {entry.pw_uid} ≠ {instance.authorized_uid}")
    return Row("Usuario", "OK", f"{entry.pw_name} (uid {entry.pw_uid})")


def _protected_row(layout, instance) -> Row:
    release = layout.release(instance.revision)
    problems = gitops.verify_tree(release, revision=instance.revision)
    if problems:
        return Row("Repositorio protegido", "ERROR", "; ".join(problems[:2]))
    return Row("Repositorio protegido", "OK", f"{instance.revision[:12]} en {release}")


def _workspace_row(instance) -> Row:
    info = gitops.describe(instance.workspace)
    if not info["ok"]:
        return Row(
            "Repositorio ordinario", "ERROR", f"{instance.workspace} no es un repositorio Git"
        )
    if info["dirty"]:
        return Row(
            "Repositorio ordinario",
            "WARNING",
            f"{info['branch']} en {info['revision'][:12]} con {len(info['dirty'])} cambios locales",
        )
    if info["revision"] != instance.revision:
        return Row(
            "Repositorio ordinario",
            "DEGRADED",
            f"{info['branch']} en {info['revision'][:12]} ≠ instalación {instance.revision[:12]}",
        )
    return Row("Repositorio ordinario", "OK", f"{info['branch']} en {info['revision'][:12]}")


def _probe_row(label: str, probe: components.Probe) -> Row:
    return Row(label, probe.state, probe.detail)


def _console_rows(console, observed) -> list[Row]:
    if observed["healthy"] and observed["pid"]:
        return [
            Row("API", "RUNNING", f"pid {observed['pid']} · salud correcta"),
            Row("Consola", "OK", observed["url"]),
        ]
    if observed["foreign"]:
        return [
            Row("API", "ERROR", f"el puerto lo ocupa el proceso {observed['foreign']} (ajeno)"),
            Row("Consola", "ERROR", observed["url"]),
        ]
    if observed["pid"]:
        return [
            Row("API", "WARNING", f"pid {observed['pid']} sin respuesta de salud"),
            Row("Consola", "WARNING", observed["url"]),
        ]
    return [Row("API", "STOPPED", "sin proceso"), Row("Consola", "STOPPED", observed["url"])]


def _enforcement_rows(instance, release: Path) -> list[Row]:
    observed = enforcer.observe(release, instance)
    sudoers = components.sudoers_integrity()
    if not observed.installed:
        return [
            Row("Enforcer", "STOPPED", "helper no instalado"),
            Row("Sudoers", sudoers.state, sudoers.detail),
        ]
    if observed.compatible:
        detail = f"helper {observed.helper_version} con huellas correctas"
        state = "OK"
    else:
        detail = "; ".join(observed.problems[:2])
        state = "ERROR"
    return [Row("Enforcer", state, detail), Row("Sudoers", sudoers.state, sudoers.detail)]


def _namespace_row(current) -> Row:
    if not current.present:
        return Row("Namespace", "STOPPED", f"{paths.NETNS} no existe")
    identity = proc.display_netns(current.identity)
    if not current.checked:
        return Row(
            "Namespace", "WARNING", f"{identity} con propiedad no verificable sin privilegios"
        )
    if not current.witness:
        return Row("Namespace", "WARNING", f"{identity} sin la tabla testigo del laboratorio")
    return Row("Namespace", "ACTIVE", f"{paths.NETNS} {identity} ({len(current.members)} procesos)")


def _interfaces_row(current) -> Row:
    if not current.present:
        return Row("Interfaces", "NOT_APPLICABLE", "sin laboratorio")
    host = current.veth_host is not None
    inside = lab.veth_counterpart()
    if host and inside == "namespace":
        return Row("Interfaces", "OK", f"{paths.VETH_HOST} ↔ {paths.VETH_NS} ({paths.LAB_SUBNET})")
    if host:
        return Row("Interfaces", "WARNING", f"{paths.VETH_HOST} sin pareja dentro del namespace")
    return Row("Interfaces", "ERROR", f"falta {paths.VETH_HOST} en el host")


def _processes_row(current) -> Row:
    if not current.present:
        return Row("Agentes y shells", "NONE", "sin procesos en el perímetro")
    members = lab.members_detail()
    if not members:
        return Row("Agentes y shells", "NONE", "namespace sin procesos")
    described = ", ".join(f"{item['pid']}(uid {item['uid']})" for item in members[:4])
    extra = "" if len(members) <= 4 else f" y {len(members) - 4} más"
    return Row("Agentes y shells", "ACTIVE", f"{described}{extra}")


def _policy_row(instance) -> Row:
    try:
        response = enforcer.status(instance.authorized_user)
    except AdminError as error:
        return Row("Política efectiva", "NONE", f"helper no disponible ({error.message})")
    effective = (response.get("current") or {}).get("effective") or {}
    revision = effective.get("revision")
    if response.get("reconciled"):
        return Row(
            "Política efectiva",
            "WARNING",
            f"{revision or 'sin revisión'}: el helper reconcilió una operación pendiente",
        )
    if not revision:
        return Row("Política efectiva", "NONE", "sin revisión efectiva")
    binding = ((response.get("current") or {}).get("binding") or {}).get("netns_id")
    return Row("Política efectiva", "ACTIVE", f"{revision} (vinculada a {binding})")


def _pending_row(recorded) -> Row:
    if recorded.transient:
        return Row(
            "Operaciones pendientes",
            "WARNING",
            f"{recorded.command or recorded.state} interrumpida desde {recorded.since}",
        )
    return Row("Operaciones pendientes", "NONE", f"último estado {recorded.state}")

"""``down``: parada ordenada y desmontaje de los recursos operativos, sin borrar el producto.

Orden deliberado, para no dejar el sistema en un estado peor que el inicial:

1. se corta la fuente de operaciones nuevas (la consola);
2. se pregunta al helper por su estado real y, si hay recuperación pendiente o una operación sin
   resolver, **se aborta** el desmontaje: destruir el namespace o retirar el helper haría
   irrecuperable una evidencia que aún sirve para resolverlo;
3. se retira la tabla propia del helper (``cleanup``, con el token vigente);
4. se desmonta el laboratorio (procesos del namespace, veth, namespace y directorio de ejecución);
5. se retira el mecanismo de acceso privilegiado con el instalador existente (``uninstall``);
6. se limpia lo volátil y se verifica que no queda nada operativo.

Nada de esto borra código, dependencias, bundles, configuraciones, revisiones, historiales,
evidencias, datos ni modelos: desmontar no es desinstalar.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from .. import context as ctx
from .. import enforcer, lab, paths, proc
from ..console import Console
from ..runtime import AdminError


def run(context: ctx.Context, options) -> int:
    reporter = context.reporter
    reporter.start()
    layout = context.layout
    instance = context.instance
    context.set_state("STOPPING", detail="down")

    if instance is None:
        reporter.ok("Instalación", "no hay ninguna instalación registrada")
        _verify_absent(reporter)
        context.set_state("STOPPED", detail="sin instalación")
        reporter.summary(_summary())
        return 0

    release = layout.release(instance.revision)
    host_before = _host_ruleset()
    console = Console(layout, instance)

    # 1. Ninguna operación nueva de enforcement desde la consola.
    try:
        reporter.ok("Consola", console.stop())
    except AdminError as error:
        reporter.fail("Consola", error.message)

    # 2. ¿Se puede desmontar con garantías?
    response = _enforcement_status(reporter, instance)
    if response is not None:
        recovery = enforcer.recovery_of(response)
        pending = (response.get("current") or {}).get("pending")
        if recovery or pending:
            context.set_state(
                "DEGRADED",
                detail="desmontaje detenido: estado de enforcement indeterminado",
                revision=instance.revision,
            )
            raise AdminError(
                "no se desmonta: hay "
                + (
                    "una recuperación de enforcement sin resolver"
                    if recovery
                    else "una operación pendiente"
                )
                + f" ({recovery or pending})",
                action="resuelve la operación desde la consola o guarda la evidencia y consulta "
                "docs/POLICY.md §10.7; no se destruye nada para no perderla",
            )
        if enforcer.counts_as_blocked(response):
            token = enforcer.effective_token(response)
            if token is None:
                raise AdminError(
                    "el helper no publica el token vigente: no se puede retirar la tabla"
                )
            try:
                result = enforcer.cleanup(instance.authorized_user, token)
            except AdminError as error:
                reporter.fail("Reglas", error.message)
            else:
                outcome = result.get("result")
                if outcome in ("cleaned", "already_clean"):
                    reporter.ok("Reglas", f"tabla propia retirada ({outcome})")
                else:
                    reporter.fail(
                        "Reglas",
                        f"el helper respondió {outcome or 'sin resultado'}: "
                        f"{(result.get('error') or {}).get('code', 'sin código')}",
                    )
        else:
            reporter.skip("Reglas", "no había ninguna tabla propia instalada")

    # 3. Laboratorio: procesos del namespace, veth, namespace y fixture.
    try:
        reporter.ok("Laboratorio", lab.teardown(release, instance))
    except AdminError as error:
        reporter.fail("Laboratorio", error.message)

    # 4. Identidad de ejecución propia (solo su unidad transitoria).
    if (instance.workspace / "var" / "console" / "execution.json").exists():
        code, detail = lab.execution_stop(instance)
        if code in (0, 2):
            reporter.ok("Cgroups", "unidad de ejecución propia retirada")
        elif code == 3:
            reporter.skip("Cgroups", "entorno sin soporte de unidades de usuario")
        else:
            reporter.warn("Cgroups", f"no se pudo retirar la unidad ({code}): {detail}")
    else:
        reporter.skip("Cgroups", "sin registro de ejecución")

    # 5. Acceso privilegiado exclusivo de AI-Gate (instalador existente, nunca a mano).
    try:
        if paths.HELPER_WRAPPER.exists() or paths.SUDOERS.exists():
            result = enforcer.uninstall(release)
            context.note((result.stdout or "") + (result.stderr or ""))
            if result.returncode != 0:
                detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
                raise AdminError(
                    f"el instalador no pudo retirar el helper (código {result.returncode})"
                    + (f": {detail[-1]}" if detail else "")
                )
            reporter.ok("Helper", "retirado (el estado de auditoría se conserva)")
        else:
            reporter.skip("Helper", "no estaba instalado")
    except AdminError as error:
        reporter.fail("Helper", error.message)

    # 6. Volátil de la ejecución: nada de datos, revisiones ni evidencias.
    context.layout.runtime_file.unlink(missing_ok=True)
    reporter.ok("Registro volátil", "estado de ejecución limpiado")

    _verify_absent(reporter)
    host_after = _host_ruleset()
    if host_before is not None and host_after is not None:
        if host_before == host_after:
            reporter.ok("Host", "ruleset del host intacto")
        else:
            reporter.warn(
                "Host", "el ruleset del host cambió durante el cierre (no lo modifica AI-Gate)"
            )

    if reporter.failures:
        context.set_state(
            "DEGRADED",
            detail="desmontaje incompleto: " + ", ".join(reporter.failures),
            revision=instance.revision,
        )
        reporter.summary(_summary(incomplete=reporter.failures))
        return 1

    context.set_state("STOPPED", detail="desmontado", revision=instance.revision)
    reporter.summary(_summary())
    return 0


def _enforcement_status(reporter, instance) -> dict | None:
    try:
        return enforcer.status(instance.authorized_user)
    except enforcer.HelperUnavailable:
        reporter.skip("Enforcer", "helper no instalado: no hay estado de enforcement que leer")
        return None


def _host_ruleset() -> str | None:
    result = subprocess.run(
        ["nft", "-s", "list", "ruleset"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    return result.stdout if result.returncode == 0 else None


def _verify_absent(reporter) -> None:
    """Comprobación final: no queda ningún recurso operativo atribuible a AI-Gate."""
    current = lab.namespace()
    if current.present:
        reporter.fail("Namespace", f"{paths.NETNS} sigue existiendo")
    else:
        reporter.ok("Namespace", "sin namespace de laboratorio")
    host_veth = Path(f"/sys/class/net/{paths.VETH_HOST}").exists()
    if host_veth:
        reporter.fail("Interfaces", f"{paths.VETH_HOST} sigue en el host")
    else:
        reporter.ok("Interfaces", "sin interfaces propias")
    table = subprocess.run(
        ["nft", "list", "table", "inet", paths.EGRESS_TABLE],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    if table.returncode == 0:
        reporter.fail("Egreso", f"la tabla inet {paths.EGRESS_TABLE} sigue en el host")
    else:
        reporter.ok("Egreso", "sin tabla de NAT propia en el host")
    if (paths.NETNS_CONF / paths.NETNS).exists():
        reporter.fail("DNS", f"{paths.NETNS_CONF / paths.NETNS} sigue existiendo")
    else:
        reporter.ok("DNS", "sin configuración de resolv.conf del namespace")
    listeners = proc.subscriber_pids(paths.CONSOLE_PORT)
    if listeners:
        reporter.warn(
            "Puerto",
            f"el puerto {paths.CONSOLE_PORT} sigue ocupado por {listeners[0]} "
            "(puede ser otro programa: no se toca)",
        )
    else:
        reporter.ok("Puerto", f"{paths.CONSOLE_PORT} libre")
    if paths.HELPER_WRAPPER.exists() or paths.SUDOERS.exists():
        reporter.fail("Helper", "el helper o su regla de sudoers siguen instalados")
    else:
        reporter.ok("Helper", "sin helper ni regla de sudoers")


def _summary(*, incomplete: list[str] | None = None) -> list[str]:
    lines = [f"{paths.PRODUCT} is stopped"]
    if incomplete:
        lines.append("Desmontaje incompleto: " + ", ".join(incomplete))
    lines.append("Code, data, revisions, evidence: preserved (down does not uninstall)")
    return lines

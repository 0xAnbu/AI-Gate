"""``shell``: terminal interactiva dentro del perímetro, con la identidad del usuario autorizado.

El orquestador entra en el namespace **antes** de abandonar los privilegios (``ip netns exec``
primero, ``setpriv`` después): así ningún proceso de la shell —ni de sus hijos— conserva
capacidades de root. Dentro se ejecuta la shell configurada del usuario como shell de inicio
interactiva, con su ``HOME``, su ``PATH`` y su directorio de trabajo habituales, de modo que
aliases, funciones y herramientas propias funcionan sin que AI-Gate sepa nada de ellas.

Lo que este comando **no** hace: no lanza agentes concretos (no hay integraciones por programa), no
añade ejecución genérica al helper ni a sudoers, y no pretende aislar al agente del operador
(P-41 sigue fuera de alcance): comparten identidad y autoridad.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from .. import context as ctx
from .. import enforcer, lab, paths, proc
from ..console import Console
from ..runtime import AdminError

#: Shells que aceptan ``-l -i`` como shell de inicio interactiva.
LOGIN_SHELLS = ("bash", "zsh", "sh", "dash", "ksh", "fish")
INDICATOR = "(aigate-e7)"

#: Fichero de arranque de bash: carga tu ``~/.bashrc`` y antepone el marcador en cada prompt.
BASH_RC = """# AI-Gate: cargado por 'linux-aigate.sh shell'. No modifica tu configuración: la lee.
[[ -r "${HOME}/.bashrc" ]] && source "${HOME}/.bashrc"
aigate_perimeter_mark() {
    case "${PS1}" in
        "(aigate-e7)"*) ;;
        *) PS1="(aigate-e7) ${PS1}" ;;
    esac
}
PROMPT_COMMAND="aigate_perimeter_mark${PROMPT_COMMAND:+; ${PROMPT_COMMAND}}"
aigate_perimeter_mark
"""

#: Fichero de arranque de zsh (``$ZDOTDIR/.zshrc``): el mismo contrato, con su hook nativo.
ZSH_RC = """# AI-Gate: cargado por 'linux-aigate.sh shell'. No modifica tu configuración: la lee.
[[ -r "${HOME}/.zshrc" ]] && source "${HOME}/.zshrc"
aigate_perimeter_mark() {
    [[ ${PROMPT} == "(aigate-e7)"* ]] || PROMPT="(aigate-e7) ${PROMPT}"
}
typeset -ga precmd_functions
precmd_functions+=(aigate_perimeter_mark)
aigate_perimeter_mark
"""


def run(context: ctx.Context, options) -> int:
    reporter = context.reporter
    reporter.start()
    instance = context.require_instance()
    context.require_release()
    console = Console(context.layout, instance)
    if not console.running():
        raise AdminError(
            f"AI-Gate no está operativo: la consola no responde en {console.url}",
            action="arráncalo con 'sudo ./linux-aigate.sh up'",
        )
    current = lab.namespace()
    if not current.present or not current.owned:
        raise AdminError(
            f"el laboratorio {paths.NETNS} no está disponible",
            action="arráncalo con 'sudo ./linux-aigate.sh up' (o revisa 'status')",
        )
    identity = current.identity
    _verify_entry(identity)
    _check_binding(reporter, instance, identity)
    reporter.ok("Perímetro", f"{paths.NETNS} {proc.display_netns(identity)}")
    reporter.ok("Usuario", f"{instance.authorized_user} (sin privilegios administrativos)")
    egress = lab.egress()
    reporter.ok("Conectividad", f"{egress.state}: {egress.detail}")
    works, icmp = lab.icmp_probe(instance)
    if works:
        reporter.ok("ICMP", icmp)
    else:
        reporter.warn("ICMP", icmp)
    reporter.ok(
        "Privilegios",
        "sin root ni capacidades; los sockets raw (tcpdump, nmap -sS) siguen sin estar disponibles",
    )
    reporter.ok("Consola", console.url)

    uid, user = instance.authorized_uid, instance.authorized_user
    shell = proc.pwd_shell(uid)
    name = os.path.basename(shell)
    wrapper = _wrapper(instance, name)
    if wrapper is not None:
        reporter.ok("Marcador", f"el prompt lleva {INDICATOR}; tu configuración no se modifica")
    else:
        reporter.warn(
            "Marcador",
            f"'{name}' no admite el prompt de AI-Gate: busca {INDICATOR} en las líneas de arriba",
        )
    argv = ["ip", "netns", "exec", paths.NETNS]
    argv += proc.drop_privileges(uid, _gid(user))
    argv += _environment(user, uid, wrapper)
    argv.append(shell)
    argv += _shell_arguments(name, wrapper)
    context.journal.record(
        "shell", "open", revision=instance.revision, detail=f"{user} en {paths.NETNS}"
    )
    os.chdir(instance.workspace)
    os.execvp(argv[0], argv)
    raise AssertionError("os.execvp no retorna")  # pragma: no cover


def _gid(user: str) -> int:
    import pwd

    return pwd.getpwnam(user).pw_gid


def _verify_entry(identity: str | None) -> None:
    """Comprobación real: el camino de entrada lleva al namespace con esa identidad."""
    result = subprocess.run(
        ["ip", "netns", "exec", paths.NETNS, "readlink", "/proc/self/ns/net"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    text = (result.stdout or "").strip()
    if result.returncode != 0 or not text.startswith("net:["):
        raise AdminError(
            f"no se puede entrar en {paths.NETNS}: "
            f"{(result.stderr or text).strip() or 'sin salida'}"
        )
    inode = text[len("net:[") :].rstrip("]")
    if identity is None or identity.partition(":")[2] != inode:
        raise AdminError(
            f"la entrada en {paths.NETNS} no llega al namespace esperado ({text})",
            action="revisa 'sudo ./linux-aigate.sh status' antes de usar la shell",
        )


def _check_binding(reporter, instance, identity: str | None) -> None:
    """Si la revisión efectiva está vinculada a otro namespace, las reglas no cubren esta shell."""
    try:
        response = enforcer.status(instance.authorized_user)
    except AdminError:
        reporter.warn(
            "Política efectiva", "el helper no responde: la shell no tiene reglas aplicadas"
        )
        return
    binding = ((response.get("current") or {}).get("binding") or {}).get("netns_id")
    effective = (response.get("current") or {}).get("effective")
    if not effective:
        reporter.ok("Política efectiva", "NONE (sin reglas instaladas)")
        return
    if binding and identity and str(binding) != identity:
        reporter.warn(
            "Política efectiva",
            f"la revisión efectiva está vinculada a {binding} y este namespace es {identity}",
        )
        return
    revision = (effective or {}).get("revision")
    reporter.ok("Política efectiva", f"{revision} en este mismo namespace")


def _environment(user: str, uid: int, wrapper: Path | None) -> list[str]:
    values = proc.environment_for(uid, user) | {
        "TERM": os.environ.get("TERM", "xterm-256color"),
        "AIGATE_PERIMETER": paths.NETNS,
        # Indicador identificativo sin tocar la configuración personal: cada shell lo recibe por
        # su propio mecanismo (fichero de arranque, o estas variables si no lo admite), y se
        # reevalúa en cada prompt para sobrevivir a los rc que redefinan PS1/PROMPT.
        "PS1": f"{INDICATOR} \\u@\\h:\\w\\$ ",
        "PROMPT_COMMAND": f'aigate_perimeter_mark 2>/dev/null || PS1="{INDICATOR} $PS1"',
    }
    if wrapper is not None:
        values["ZDOTDIR"] = str(wrapper.parent)
    return [f"{key}={value}" for key, value in sorted(values.items())]


def _wrapper(instance, shell_name: str) -> Path | None:
    """Escribe (como el usuario) el fichero de arranque que añade el marcador al prompt.

    No se toca la configuración del usuario: el fichero vive en ``var/console/shell`` del checkout
    y solo se usa en esta terminal.
    """
    template = {"bash": BASH_RC, "zsh": ZSH_RC}.get(shell_name)
    if template is None:
        return None
    directory = instance.workspace / "var" / "console" / "shell"
    target = directory / (".zshrc" if shell_name == "zsh" else "aigate-bashrc")
    result = proc.run_as_user(
        instance.authorized_uid,
        _gid(instance.authorized_user),
        instance.authorized_user,
        [
            "sh",
            "-c",
            'umask 077; mkdir -p -- "$1" && printf "%s" "$AIGATE_SHELL_RC" > "$2"',
            "sh",
            str(directory),
            str(target),
        ],
        extra_env={"AIGATE_SHELL_RC": template},
        timeout=60,
    )
    if result.returncode != 0 or not target.is_file():
        return None
    return target


def _shell_arguments(name: str, wrapper: Path | None) -> list[str]:
    """Argumentos de la shell: interactiva, con su configuración y con el marcador si se puede."""
    if wrapper is not None and name == "bash":
        return ["--init-file", str(wrapper), "-i"]
    if wrapper is not None and name == "zsh":
        return ["-i"]
    return ["-l", "-i"] if name in LOGIN_SHELLS else ["-i"]

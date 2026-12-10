#!/usr/bin/env bash
# Instalación única del helper privilegiado del laboratorio de red (requiere sudo; la ejecuta el operador).
#
#   sudo scripts/enforcer_install.sh install [--user NOMBRE]   # copia de root + configuración + regla sudoers
#   sudo scripts/enforcer_install.sh check [--user NOMBRE]     # huellas y prueba de la regla sudo como el usuario
#   sudo scripts/enforcer_install.sh uninstall                 # retira helper, configuración y regla (no el estado)
#
# D-047: el administrador ejecuta este script solo desde una copia revisada, protegida frente
# al usuario ordinario (docs/HANDOFF.md). --user identifica la cuenta autorizada, no al dueño de
# la copia. sudoers permite solo el helper sin argumentos; JSON por stdin. El helper instalado
# es una copia de root con biblioteca estándar, sin importar código del entorno del operador.
# Para actualizar, reinstalar desde la nueva copia revisada y comprobar versión y huellas.
#
# La regla de AIGate es mínima, pero no limita otros permisos sudo que el usuario ya tenga
# (p. ej. pertenecer al grupo sudo): esos son independientes y no los gestiona este script.
set -euo pipefail

readonly REPO="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly LIB_ROOT="/usr/local/lib/aigate-enforcer"
readonly LIB="$LIB_ROOT/aigate_enforcer"
readonly PLATFORM_ROOT="$LIB_ROOT/aigate"
readonly PLATFORM_LIB="$PLATFORM_ROOT/platform"
readonly WRAPPER="/usr/local/libexec/aigate-enforcer"
readonly CONF_DIR="/etc/aigate"
readonly CONF="$CONF_DIR/enforcer.json"
readonly SUMS="$CONF_DIR/enforcer.sha256"
readonly VERSION_FILE="$CONF_DIR/enforcer.version"
readonly SUDOERS="/etc/sudoers.d/aigate-enforcer"
readonly STATE="/var/lib/aigate-enforcer"
readonly MODULES=(__init__ nft scope engine engine_nft helper)
# ``aigate.platform`` es importado por el helper, el motor y el ámbito: se instala como paquete
# propio para que el wrapper aislado (``python3 -IB``) no dependa de nada del sistema.
readonly PLATFORM_MODULES=(__init__ locks winjob winproc)

die() { printf 'enforcer_install: %s\n' "$*" >&2; exit 1; }
log() { printf 'enforcer_install: %s\n' "$*"; }

[[ $EUID -eq 0 ]] || die "ejecutar como root (sudo o shell de root)"
# Invocador: el usuario que ejecutó sudo; desde una shell de root (sin SUDO_UID, o sudo dentro
# de ella con SUDO_UID=0) no hay usuario implícito y --user es obligatorio.
INVOKER="root"
[[ -n ${SUDO_UID:-} && ${SUDO_UID} != 0 && -n ${SUDO_USER:-} ]] && INVOKER="$SUDO_USER"

COMMAND="${1:-}"
[[ $# -gt 0 ]] && shift
TARGET_USER=""
[[ $INVOKER != root ]] && TARGET_USER="$INVOKER"
TARGET_UID=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --user) [[ $# -ge 2 ]] || die "--user necesita un nombre"; TARGET_USER="$2"; shift 2 ;;
        *) die "argumento no admitido: $1" ;;
    esac
done

validate_target() {
    [[ -n $TARGET_USER ]] || die "desde una shell de root indica el usuario autorizado: install --user NOMBRE"
    [[ $TARGET_USER =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "nombre de usuario no admitido: $TARGET_USER"
    TARGET_UID="$(id -u -- "$TARGET_USER" 2>/dev/null)" || die "el usuario $TARGET_USER no existe"
    [[ $TARGET_UID != 0 ]] || die "el usuario autorizado no puede ser root"
    readonly TARGET_USER TARGET_UID
}

reviewed_source() {
    local dir="$REPO" unsafe
    while :; do
        [[ $(stat -c %u -- "$dir") == 0 && -z $(find "$dir" -maxdepth 0 -perm /022 -print) ]] \
            || die "origen no protegido: $dir"
        [[ $dir != / ]] || break
        dir="$(dirname -- "$dir")"
    done
    unsafe="$(find "$REPO" -xdev \( ! -uid 0 -o -perm /022 -o -type l \) -print -quit)"
    [[ -z $unsafe ]] || die "origen no protegido: $unsafe"
    [[ -d $REPO/.git ]] || die "se requiere un clon Git independiente bajo custodia de root"
}

cmd_install() {
    local nft sha dirty code
    sha="$(git -C "$REPO" rev-parse --verify HEAD)" || die "no se puede acreditar HEAD"
    dirty="$(git -C "$REPO" status --porcelain --untracked-files=all)" || die "no se puede comprobar el árbol"
    [[ -z $dirty ]] || die "la copia revisada contiene cambios locales"
    nft="$(command -v nft)" || die "nft no está instalado"
    nft="$(readlink -f "$nft")"
    [[ $(stat -c %u "$nft") == 0 ]] || die "$nft no pertenece a root"
    [[ -x /usr/bin/python3 ]] || die "falta /usr/bin/python3"
    /usr/bin/python3 -I -c 'import os, sys; sys.exit(0 if sys.version_info >= (3, 12) and hasattr(os, "setns") and hasattr(os, "pidfd_open") else 1)' \
        || die "/usr/bin/python3 necesita >= 3.12 con os.setns y os.pidfd_open"

    install -d -o root -g root -m 0755 "$LIB_ROOT" "$LIB" "$PLATFORM_LIB" /usr/local/libexec "$CONF_DIR"
    install -d -o root -g root -m 0700 "$STATE"
    # El helper importa ``aigate.platform`` y el motor nft: se copian como paquete para que
    # ``python3 -IB`` (modo aislado) los encuentre sin depender de nada instalado en el sistema.
    install -o root -g root -m 0644 "$REPO/src/aigate/__init__.py" "$PLATFORM_ROOT/__init__.py"
    for module in "${PLATFORM_MODULES[@]}"; do
        install -o root -g root -m 0644 "$REPO/src/aigate/platform/$module.py" "$PLATFORM_LIB/$module.py"
    done
    for module in "${MODULES[@]}"; do
        install -o root -g root -m 0644 "$REPO/src/aigate/enforcement/$module.py" "$LIB/$module.py"
    done
    install -o root -g root -m 0755 /dev/stdin "$WRAPPER" <<EOF
#!/usr/bin/python3 -IB
# AIGate: helper privilegiado. Instalado por scripts/enforcer_install.sh; no editar.
import sys

sys.path.insert(0, "$LIB_ROOT")
from aigate_enforcer.helper import main  # noqa: E402

raise SystemExit(main(sys.argv[1:]))
EOF
    install -o root -g root -m 0644 /dev/stdin "$CONF" <<EOF
{
  "format": 1,
  "authorized_uid": $TARGET_UID,
  "state_dir": "$STATE",
  "host_netns_path": "/proc/1/ns/net",
  "nft_path": "$nft",
  "agents": {
    "lab-agent": {
      "netns_path": "/run/netns/aigate-e7",
      "perimeter_iface": "veth-n-e7",
      "perimeter_resolver": "10.203.7.1",
      "uid": $TARGET_UID
    }
  }
}
EOF
    local tmp
    tmp="$(mktemp)"
    printf '%s ALL=(root) NOPASSWD: %s ""\n' "$TARGET_USER" "$WRAPPER" >"$tmp"
    visudo -cqf "$tmp" || { rm -f "$tmp"; die "regla sudoers inválida"; }
    install -o root -g root -m 0440 "$tmp" "$SUDOERS"
    rm -f "$tmp"
    # La huella se obtiene de la copia instalada; el commit de la copia revisada de root.
    code="$(installed_version)"
    install -o root -g root -m 0644 /dev/stdin "$VERSION_FILE" <<EOF
{"git_head": "$sha", "enforcement_dirty_files": 0, "helper_version": "$code", "authorized_user": "$TARGET_USER", "installed_by": "$INVOKER"}
EOF
    (cd / && sha256sum "$WRAPPER" "$LIB"/*.py "$PLATFORM_ROOT/__init__.py" "$PLATFORM_LIB"/*.py \
        "$CONF" "$SUDOERS" "$VERSION_FILE") >"$SUMS"
    chmod 0644 "$SUMS"
    log "instalado: $WRAPPER (usuario autorizado $TARGET_USER, uid $TARGET_UID; instalado por $INVOKER)"
    cmd_check
}

installed_version() {
    /usr/bin/python3 -IB -c "import sys; sys.path.insert(0, '$LIB_ROOT'); from aigate_enforcer.helper import HELPER_VERSION; print(HELPER_VERSION)"
}

cmd_check() {
    sha256sum --quiet -c "$SUMS" || die "las huellas de la instalación no coinciden"
    # El usuario que se prueba es el autorizado en la configuración instalada, no quien invoca.
    local uid user
    uid="$(/usr/bin/python3 -I -c "import json; print(int(json.load(open('$CONF'))['authorized_uid']))")" \
        || die "configuración ilegible: $CONF"
    user="$(id -nu -- "$uid" 2>/dev/null)" || die "el uid autorizado $uid no existe"
    log "huellas de la instalación correctas"
    log "versión instalada: $(cat "$VERSION_FILE" 2>/dev/null || echo 'sin enforcer.version (instalación anterior: reinstalar)') (helper_version calculada ahora: $(installed_version))"
    local module differs=0
    for module in "${MODULES[@]}"; do
        cmp -s "$REPO/src/aigate/enforcement/$module.py" "$LIB/$module.py" || { differs=1; log "difiere del checkout: $module.py"; }
    done
    cmp -s "$REPO/src/aigate/__init__.py" "$PLATFORM_ROOT/__init__.py" || { differs=1; log "difiere del checkout: aigate/__init__.py"; }
    for module in "${PLATFORM_MODULES[@]}"; do
        cmp -s "$REPO/src/aigate/platform/$module.py" "$PLATFORM_LIB/$module.py" || { differs=1; log "difiere del checkout: platform/$module.py"; }
    done
    if [[ $differs == 0 ]]; then
        log "copia instalada idéntica al checkout ($REPO)"
    else
        log "AVISO: la copia instalada no es la del checkout; reinstalar antes de validar"
    fi
    local out
    out="$(printf '{"op":"status","agent":"lab-agent","request_id":"install-check"}' \
        | sudo -u "$user" sudo -n "$WRAPPER")" || [[ -n $out ]] || die "la regla sudo no funciona para $user"
    log "respuesta del helper como $user (uid $uid): $out"
    # Con argumentos, sudo debe denegar ANTES de ejecutar el helper: stdout vacío. Un fallo
    # con JSON en stdout significaría que el helper llegó a ejecutarse (regla demasiado amplia).
    local denied
    if denied="$(printf '{}' | sudo -u "$user" sudo -n "$WRAPPER" extra-arg 2>/dev/null)"; then
        die "sudo aceptó argumentos: la regla debe prohibirlos"
    fi
    [[ -z $denied ]] || die "el helper llegó a ejecutarse con argumentos (regla demasiado amplia u otro permiso sudo NOPASSWD del usuario): $denied"
    log "sudo rechaza argumentos sin ejecutar el helper: correcto"
}

cmd_uninstall() {
    rm -f "$SUDOERS" "$WRAPPER" "$CONF" "$SUMS" "$VERSION_FILE"
    rm -rf "$LIB_ROOT"
    log "helper retirado; estado conservado en $STATE (bórralo a mano si no lo necesitas)"
    log "si quedaba una tabla inet aigate_policy, ejecuta antes cleanup desde el cliente; a mano, solo si su comentario empieza por «aigate-enforcer agent=lab-agent»"
}

case "$COMMAND" in
    install) reviewed_source; validate_target; cmd_install ;;
    check) reviewed_source; cmd_check ;;
    uninstall) reviewed_source; cmd_uninstall ;;
    *) die "uso: sudo $0 install [--user NOMBRE] | check | uninstall" ;;
esac

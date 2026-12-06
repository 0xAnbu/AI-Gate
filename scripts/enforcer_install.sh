#!/usr/bin/env bash
# Instalación única del helper privilegiado de E7 (requiere sudo; la ejecuta el operador).
#
#   sudo scripts/enforcer_install.sh install     # copia de root + configuración + regla sudoers
#   sudo scripts/enforcer_install.sh check       # huellas y prueba de la regla sudo como el usuario
#   sudo scripts/enforcer_install.sh uninstall   # retira helper, configuración y regla (no el estado)
#
# Mecanismo (D-047, propuesta): el usuario que invoca sudo queda autorizado a ejecutar
# exactamente /usr/local/libexec/aigate-enforcer SIN argumentos (sudoers ""), con la petición
# JSON por stdin. El helper es una copia propiedad de root de src/aigate/enforcement/
# {__init__,nft,scope,helper}.py (solo biblioteca estándar) ejecutada con /usr/bin/python3 -I,
# de modo que root nunca importa código del checkout ni del .venv del usuario. Tras cambiar el
# código hay que reinstalar: la copia instalada es la que manda. «check» compara la copia
# instalada con el checkout y muestra la versión (enforcer.version, helper_version).
#
# La regla de AIGate es mínima, pero no limita otros permisos sudo que el usuario ya tenga
# (p. ej. pertenecer al grupo sudo): esos son independientes y no los gestiona este script.
set -euo pipefail

readonly REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly LIB_ROOT="/usr/local/lib/aigate-enforcer"
readonly LIB="$LIB_ROOT/aigate_enforcer"
readonly WRAPPER="/usr/local/libexec/aigate-enforcer"
readonly CONF_DIR="/etc/aigate"
readonly CONF="$CONF_DIR/enforcer.json"
readonly SUMS="$CONF_DIR/enforcer.sha256"
readonly VERSION_FILE="$CONF_DIR/enforcer.version"
readonly SUDOERS="/etc/sudoers.d/aigate-enforcer"
readonly STATE="/var/lib/aigate-enforcer"
readonly MODULES=(__init__ nft scope helper)

die() { printf 'enforcer_install: %s\n' "$*" >&2; exit 1; }
log() { printf 'enforcer_install: %s\n' "$*"; }

[[ $EUID -eq 0 ]] || die "ejecutar con sudo"
[[ -n ${SUDO_UID:-} && ${SUDO_UID} != 0 && -n ${SUDO_USER:-} ]] || die "invocar con sudo desde el usuario ordinario"
[[ $SUDO_USER =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "nombre de usuario no admitido: $SUDO_USER"

cmd_install() {
    local nft
    nft="$(command -v nft)" || die "nft no está instalado"
    nft="$(readlink -f "$nft")"
    [[ $(stat -c %u "$nft") == 0 ]] || die "$nft no pertenece a root"
    [[ -x /usr/bin/python3 ]] || die "falta /usr/bin/python3"
    /usr/bin/python3 -I -c 'import os, sys; sys.exit(0 if sys.version_info >= (3, 12) and hasattr(os, "setns") and hasattr(os, "pidfd_open") else 1)' \
        || die "/usr/bin/python3 necesita >= 3.12 con os.setns y os.pidfd_open"

    install -d -o root -g root -m 0755 "$LIB_ROOT" "$LIB" /usr/local/libexec "$CONF_DIR"
    install -d -o root -g root -m 0700 "$STATE"
    for module in "${MODULES[@]}"; do
        install -o root -g root -m 0644 "$REPO/src/aigate/enforcement/$module.py" "$LIB/$module.py"
    done
    install -o root -g root -m 0755 /dev/stdin "$WRAPPER" <<EOF
#!/usr/bin/python3 -IB
# AIGate E7: helper privilegiado. Instalado por scripts/enforcer_install.sh; no editar.
import sys

sys.path.insert(0, "$LIB_ROOT")
from aigate_enforcer.helper import main  # noqa: E402

raise SystemExit(main(sys.argv[1:]))
EOF
    install -o root -g root -m 0644 /dev/stdin "$CONF" <<EOF
{
  "format": 1,
  "authorized_uid": $SUDO_UID,
  "state_dir": "$STATE",
  "host_netns_path": "/proc/1/ns/net",
  "nft_path": "$nft",
  "agents": {
    "lab-agent": {
      "netns_path": "/run/netns/aigate-e7",
      "perimeter_iface": "veth-n-e7",
      "uid": $SUDO_UID
    }
  }
}
EOF
    local tmp
    tmp="$(mktemp)"
    printf '%s ALL=(root) NOPASSWD: %s ""\n' "$SUDO_USER" "$WRAPPER" >"$tmp"
    visudo -cqf "$tmp" || { rm -f "$tmp"; die "regla sudoers inválida"; }
    install -o root -g root -m 0440 "$tmp" "$SUDOERS"
    rm -f "$tmp"
    # Versión: git se consulta como el usuario (repo suyo); la huella del código la calcula la
    # copia de root ya instalada, no el checkout.
    local sha dirty code
    sha="$(sudo -u "$SUDO_USER" git -C "$REPO" rev-parse HEAD 2>/dev/null || echo desconocido)"
    dirty="$( { sudo -u "$SUDO_USER" git -C "$REPO" status --porcelain -- src/aigate/enforcement 2>/dev/null || true; } | wc -l)"
    code="$(installed_version)"
    install -o root -g root -m 0644 /dev/stdin "$VERSION_FILE" <<EOF
{"git_head": "$sha", "enforcement_dirty_files": $dirty, "helper_version": "$code"}
EOF
    (cd / && sha256sum "$WRAPPER" "$LIB"/*.py "$CONF" "$SUDOERS" "$VERSION_FILE") >"$SUMS"
    chmod 0644 "$SUMS"
    log "instalado: $WRAPPER (usuario autorizado $SUDO_USER, uid $SUDO_UID)"
    cmd_check
}

installed_version() {
    /usr/bin/python3 -IB -c "import sys; sys.path.insert(0, '$LIB_ROOT'); from aigate_enforcer.helper import HELPER_VERSION; print(HELPER_VERSION)"
}

cmd_check() {
    sha256sum --quiet -c "$SUMS" || die "las huellas de la instalación no coinciden"
    log "huellas de la instalación correctas"
    log "versión instalada: $(cat "$VERSION_FILE" 2>/dev/null || echo 'sin enforcer.version (instalación anterior a E7.1: reinstalar)') (helper_version calculada ahora: $(installed_version))"
    local module differs=0
    for module in "${MODULES[@]}"; do
        cmp -s "$REPO/src/aigate/enforcement/$module.py" "$LIB/$module.py" || { differs=1; log "difiere del checkout: $module.py"; }
    done
    if [[ $differs == 0 ]]; then
        log "copia instalada idéntica al checkout ($REPO)"
    else
        log "AVISO: la copia instalada no es la del checkout; reinstalar antes de validar"
    fi
    local out
    out="$(printf '{"op":"status","agent":"lab-agent","request_id":"install-check"}' \
        | sudo -u "$SUDO_USER" sudo -n "$WRAPPER")" || [[ -n $out ]] || die "la regla sudo no funciona para $SUDO_USER"
    log "respuesta del helper como $SUDO_USER: $out"
    # Con argumentos, sudo debe denegar ANTES de ejecutar el helper: stdout vacío. Un fallo
    # con JSON en stdout significaría que el helper llegó a ejecutarse (regla demasiado amplia).
    local denied
    if denied="$(printf '{}' | sudo -u "$SUDO_USER" sudo -n "$WRAPPER" extra-arg 2>/dev/null)"; then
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

case "${1:-}" in
    install) cmd_install ;;
    check) cmd_check ;;
    uninstall) cmd_uninstall ;;
    *) die "uso: sudo $0 install|check|uninstall" ;;
esac

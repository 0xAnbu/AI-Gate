#!/usr/bin/env bash
# Laboratorio E7 (requiere sudo; lo ejecuta el operador, nunca la web).
#   sudo scripts/e7_lab.sh up [--user NOMBRE]      # namespace del agente, veth local, regla ajena y FIXTURE del agente
#   sudo scripts/e7_lab.sh status [--user NOMBRE]  # qué existe y qué procesos comparten el namespace
#   sudo scripts/e7_lab.sh down [--user NOMBRE]    # solo si el namespace es de este laboratorio: mata sus procesos y lo borra
#
# --user: el usuario sin privilegios que ejecuta el agente y la consola (por defecto, quien invoca
# sudo). Debe existir, no ser root y ser el propietario del checkout; su sesión debe tener
# /run/user/<uid>. Permite que un administrador con sudo prepare el laboratorio para otro usuario.
#
# Topología: host veth-h-e7 10.203.7.1/30 <-> veth-n-e7 10.203.7.2/30 en el namespace
# aigate-e7. Sin NAT ni ip_forward: solo un enlace local para llegar al fixture del host.
# Dentro del namespace se crea la tabla ajena «inet lab_foreign» (AIGate no debe tocarla) y
# se lanza fixtures/agent_probe.py (FIXTURE que representa al agente, con un hijo) como el
# usuario que invocó sudo, sin privilegios. Su información queda en
# /run/user/<uid>/aigate-e7/agent.json (pid y starttime que acredita el helper).
#
# A diferencia de lab_session.sh, no modifica ip_forward, NAT, /etc/netns ni el firewall del
# host, y no ofrece ejecución libre: no forma parte de la interfaz que recibe E8.
#
# Seguridad (E7.1): root nunca crea, escribe ni borra dentro de /run/user/<uid> (controlado por
# el usuario; un enlace simbólico podría redirigir la escritura). Directorio, log y borrado se
# hacen con la identidad del usuario. «down» solo actúa si el namespace contiene la tabla
# testigo de este laboratorio y nunca borra una interfaz del host por nombre.
set -euo pipefail

readonly NS="aigate-e7" VH="veth-h-e7" VN="veth-n-e7"
readonly HOST_IP="10.203.7.1" NS_IP="10.203.7.2"
readonly REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf 'e7_lab: %s\n' "$*" >&2; exit 1; }
log() { printf 'e7_lab: %s\n' "$*"; }

[[ $EUID -eq 0 ]] || die "ejecutar como root (sudo o shell de root)"
COMMAND="${1:-}"
[[ $# -gt 0 ]] && shift
# Desde sudo, por defecto el usuario que lo invocó; desde una shell de root, --user obligatorio.
LAB_USER=""
[[ -n ${SUDO_UID:-} && ${SUDO_UID} != 0 && -n ${SUDO_USER:-} ]] && LAB_USER="$SUDO_USER"
while [[ $# -gt 0 ]]; do
    case "$1" in
        --user) [[ $# -ge 2 ]] || die "--user necesita un nombre"; LAB_USER="$2"; shift 2 ;;
        *) die "argumento no admitido: $1" ;;
    esac
done
[[ -n $LAB_USER ]] || die "desde una shell de root indica el usuario del agente: --user NOMBRE"
[[ $LAB_USER =~ ^[a-z_][a-z0-9_.-]{0,31}$ ]] || die "nombre de usuario no admitido: $LAB_USER"
USER_UID="$(id -u -- "$LAB_USER" 2>/dev/null)" || die "el usuario $LAB_USER no existe"
USER_GID="$(id -g -- "$LAB_USER")"
[[ $USER_UID != 0 ]] || die "el agente no puede ejecutarse como root"
[[ $(stat -c %u "$REPO") == "$USER_UID" ]] \
    || die "el checkout $REPO no pertenece a $LAB_USER: indica el propietario con --user"
readonly COMMAND LAB_USER USER_UID USER_GID
readonly RUN_DIR="/run/user/$USER_UID/aigate-e7"

ns_exists() { ip netns list | awk '{print $1}' | grep -qx "$NS"; }
as_user() { setpriv --reuid="$USER_UID" --regid="$USER_GID" --init-groups --reset-env "$@"; }
readonly MARK="regla ajena de laboratorio: AIGate no debe tocarla"
lab_owned() { ip netns exec "$NS" nft list table inet lab_foreign 2>/dev/null | grep -qF "$MARK"; }

cmd_down() {
    if ns_exists; then
        [[ ${UP_CREATED:-0} == 1 ]] || lab_owned \
            || die "el namespace $NS no contiene la tabla testigo del laboratorio E7; no se borra"
        local pids
        pids="$(ip netns pids "$NS" || true)"
        if [[ -n $pids ]]; then
            kill $pids 2>/dev/null || true
            sleep 1
            pids="$(ip netns pids "$NS" || true)"
            [[ -z $pids ]] || kill -9 $pids 2>/dev/null || true
        fi
        ip netns del "$NS"  # destruye también el par veth (veth-n-e7 vive dentro)
    fi
    as_user rm -rf -- "$RUN_DIR"
    ns_exists && die "el namespace $NS sigue existiendo"
    if ip link show "$VH" >/dev/null 2>&1; then
        die "la interfaz $VH sigue en el host y no se borra automáticamente; si es del laboratorio: sudo ip link del $VH"
    fi
    log "laboratorio E7 eliminado (namespace, veth y fixture)"
}

cmd_up() {
    ns_exists && die "el namespace $NS ya existe; ejecuta 'down' primero"
    ip link show "$VH" >/dev/null 2>&1 && die "la interfaz $VH ya existe"
    ip link show "$VN" >/dev/null 2>&1 && die "la interfaz $VN ya existe en el host"
    [[ -d /run/user/$USER_UID ]] || die "/run/user/$USER_UID no existe (inicia sesión con ese usuario)"
    [[ -e $RUN_DIR || -L $RUN_DIR ]] && die "$RUN_DIR ya existe; ejecuta 'down' o retíralo como el usuario"
    as_user mkdir -m 0700 -- "$RUN_DIR"
    trap 'log "fallo: deshaciendo"; cmd_down' ERR

    ip netns add "$NS"
    UP_CREATED=1  # este «up» lo creó: su propio deshacer puede borrarlo
    ip link add "$VH" type veth peer name "$VN"
    ip link set "$VN" netns "$NS"
    ip addr add "$HOST_IP/30" dev "$VH"
    ip link set "$VH" up
    ip netns exec "$NS" ip addr add "$NS_IP/30" dev "$VN"
    ip netns exec "$NS" ip link set "$VN" up
    ip netns exec "$NS" ip link set lo up
    ip netns exec "$NS" sysctl -qw net.ipv6.conf.all.disable_ipv6=1
    ip netns exec "$NS" nft -f - <<'EOF'
table inet lab_foreign {
  comment "regla ajena de laboratorio: AIGate no debe tocarla"
  chain out {
    type filter hook output priority 10; policy accept;
    counter comment "ajena"
  }
}
EOF

    # El fixture es código del usuario y se ejecuta como el usuario, sin capacidades; la
    # redirección al log la abre ese mismo proceso, no root.
    ip netns exec "$NS" setpriv --reuid="$USER_UID" --regid="$USER_GID" --init-groups --reset-env \
        /bin/sh -c 'umask 077; exec setsid /usr/bin/python3 -I "$1" --socket "$2/agent.sock" --info "$2/agent.json" >>"$2/agent.log" 2>&1 </dev/null' \
        sh "$REPO/fixtures/agent_probe.py" "$RUN_DIR" &
    for _ in $(seq 50); do [[ -s $RUN_DIR/agent.json ]] && break; sleep 0.1; done
    if [[ ! -s $RUN_DIR/agent.json ]]; then
        as_user cat -- "$RUN_DIR/agent.log" >&2 || true
        trap - ERR
        log "fallo: deshaciendo"
        cmd_down
        die "el fixture del agente no arrancó"
    fi
    trap - ERR
    log "listo: $NS ($NS_IP -> $HOST_IP), agente $(as_user cat -- "$RUN_DIR/agent.json")"
}

cmd_status() {
    if ! ns_exists; then log "sin laboratorio"; return 0; fi
    log "namespace $NS: $(stat -L -c 'dev=%d ino=%i' "/run/netns/$NS")"
    log "procesos en el namespace (comparten el filtro):"
    for pid in $(ip netns pids "$NS"); do
        printf '  pid=%s uid=%s %s\n' "$pid" "$(stat -c %u "/proc/$pid")" "$(tr '\0' ' ' <"/proc/$pid/cmdline")"
    done
    ip netns exec "$NS" nft list ruleset
}

case "$COMMAND" in
    up) cmd_up ;;
    down) cmd_down ;;
    status) cmd_status ;;
    *) die "uso: sudo $0 up|status|down [--user NOMBRE]" ;;
esac

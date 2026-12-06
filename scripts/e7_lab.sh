#!/usr/bin/env bash
# Laboratorio E7 (requiere sudo; lo ejecuta el operador, nunca la web).
#
#   sudo scripts/e7_lab.sh up       # namespace del agente, veth local, regla ajena y FIXTURE del agente
#   sudo scripts/e7_lab.sh status   # qué existe y qué procesos comparten el namespace
#   sudo scripts/e7_lab.sh down     # mata los procesos del namespace y lo borra (idempotente)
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
set -euo pipefail

readonly NS="aigate-e7" VH="veth-h-e7" VN="veth-n-e7"
readonly HOST_IP="10.203.7.1" NS_IP="10.203.7.2"
readonly REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf 'e7_lab: %s\n' "$*" >&2; exit 1; }
log() { printf 'e7_lab: %s\n' "$*"; }

[[ $EUID -eq 0 ]] || die "ejecutar con sudo"
[[ -n ${SUDO_UID:-} && ${SUDO_UID} != 0 ]] || die "invocar con sudo desde el usuario ordinario"
readonly USER_UID="$SUDO_UID" USER_GID="$SUDO_GID"
readonly RUN_DIR="/run/user/$USER_UID/aigate-e7"

ns_exists() { ip netns list | awk '{print $1}' | grep -qx "$NS"; }

cmd_down() {
    if ns_exists; then
        local pids
        pids="$(ip netns pids "$NS" || true)"
        if [[ -n $pids ]]; then
            kill $pids 2>/dev/null || true
            sleep 1
            pids="$(ip netns pids "$NS" || true)"
            [[ -z $pids ]] || kill -9 $pids 2>/dev/null || true
        fi
        ip netns del "$NS"
    fi
    ip link show "$VH" >/dev/null 2>&1 && ip link del "$VH"
    rm -rf "$RUN_DIR"
    ns_exists && die "el namespace $NS sigue existiendo"
    ip link show "$VH" >/dev/null 2>&1 && die "la interfaz $VH sigue existiendo"
    log "laboratorio E7 eliminado (namespace, veth y fixture)"
}

cmd_up() {
    ns_exists && die "el namespace $NS ya existe; ejecuta 'down' primero"
    ip link show "$VH" >/dev/null 2>&1 && die "la interfaz $VH ya existe"
    [[ -d /run/user/$USER_UID ]] || die "/run/user/$USER_UID no existe (inicia sesión con ese usuario)"
    trap 'log "fallo: deshaciendo"; cmd_down' ERR

    ip netns add "$NS"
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

    install -d -o "$USER_UID" -g "$USER_GID" -m 0700 "$RUN_DIR"
    install -o "$USER_UID" -g "$USER_GID" -m 0600 /dev/null "$RUN_DIR/agent.log"
    # El fixture es código del usuario y se ejecuta como el usuario, sin capacidades.
    ip netns exec "$NS" setpriv --reuid="$USER_UID" --regid="$USER_GID" --init-groups --reset-env \
        setsid /usr/bin/python3 -I "$REPO/fixtures/agent_probe.py" \
        --socket "$RUN_DIR/agent.sock" --info "$RUN_DIR/agent.json" \
        >>"$RUN_DIR/agent.log" 2>&1 </dev/null &
    for _ in $(seq 50); do [[ -s $RUN_DIR/agent.json ]] && break; sleep 0.1; done
    [[ -s $RUN_DIR/agent.json ]] || { cat "$RUN_DIR/agent.log" >&2; die "el fixture del agente no arrancó"; }
    trap - ERR
    log "listo: $NS ($NS_IP -> $HOST_IP), agente $(cat "$RUN_DIR/agent.json")"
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

case "${1:-}" in
    up) cmd_up ;;
    down) cmd_down ;;
    status) cmd_status ;;
    *) die "uso: sudo $0 up|status|down" ;;
esac

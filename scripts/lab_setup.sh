#!/usr/bin/env bash
# Laboratorio de red (requiere sudo; lo ejecuta el operador, nunca la web).
#   sudo scripts/lab_setup.sh up [--user NOMBRE]      # namespace, veth, egreso (NAT+DNS), regla ajena y FIXTURE
#   sudo scripts/lab_setup.sh status [--user NOMBRE]  # qué existe, qué procesos comparten el namespace y egreso
#   sudo scripts/lab_setup.sh down [--user NOMBRE]    # solo si el namespace es de este laboratorio: revierte todo
#
# --user: cuenta ordinaria del agente y la consola (por defecto, quien invoca sudo).
# Su sesión debe tener /run/user/<uid>. Ejecutar desde la misma copia protegida que el instalador.
#
# Topología: host veth-h-e7 10.203.7.1/30 <-> veth-n-e7 10.203.7.2/30 en el namespace
# aigate-e7, con **egreso a Internet** (decisión D-085): ruta por defecto, resolutor del perímetro
# en 10.203.7.1:53 (donde se aplican los nombres bloqueados por la revisión efectiva), ICMP sin
# privilegios para el usuario del agente y NAT acotado en el host mediante una tabla propia
# `inet aigate_e7`. No se reenvía tráfico hacia direcciones privadas (10/8, 172.16/12,
# 192.168/16, 127/8, 169.254/16): el agente sale a Internet, no a la LAN del host.
#
# Dentro del namespace se crea la tabla ajena «inet lab_foreign» (AIGate no debe tocarla) y
# se lanza fixtures/agent_probe.py (FIXTURE que representa al agente, con un hijo) como el
# usuario que invocó sudo, sin privilegios. Su información queda en
# /run/user/<uid>/aigate-e7/agent.json (pid y starttime que acredita el helper).
#
# A diferencia de lab_session.sh, no toca DOCKER-USER ni el ruleset del host más allá de su propia
# tabla, no modifica las reglas del firewall del host y no ofrece ejecución libre: no forma parte de
# la interfaz que recibe la consola web.
#
# Seguridad (root nunca escribe en /run/user): root nunca crea, escribe ni borra dentro de /run/user/<uid> (controlado por
# el usuario; un enlace simbólico podría redirigir la escritura). Directorio, log y borrado se
# hacen con la identidad del usuario. «down» solo actúa si el namespace contiene la tabla
# testigo de este laboratorio, restaura el valor previo de ip_forward y nunca borra una interfaz
# del host por nombre ni una tabla nft que no lleve su comentario de propiedad.
set -euo pipefail

readonly NS="aigate-e7" VH="veth-h-e7" VN="veth-n-e7"
readonly HOST_IP="10.203.7.1" NS_IP="10.203.7.2"
readonly SUBNET="10.203.7.0/30"
#: Tabla propia del egreso en el host (distinta de `inet aigate_policy`, que vive en el namespace)
#: y testigo de propiedad: `down` no borra una tabla con este nombre sin este comentario.
readonly EGRESS_TABLE="aigate_e7"
readonly EGRESS_MARK="tabla de egreso del laboratorio: AI-Gate no debe tocarla"
#: Estado host-side del laboratorio (valor previo de ip_forward). De root, no del usuario.
readonly STATE_DIR="/run/aigate-e7"
#: Destinos que no se reenvían: el agente sale a Internet, no a la LAN ni al propio host.
readonly PRIVATE_NETS="10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16"
#: Estado e identidad del helper privilegiado: espejo de `aigate.admin.paths.HELPER_STATE` y del
#: agente que instala `scripts/enforcer_install.sh` (un test de consistencia impide que se separen).
#: El resolutor del perímetro lee de aquí los nombres bloqueados que publica el helper.
readonly HELPER_STATE="/var/lib/aigate-enforcer"
readonly AGENT="lab-agent"
readonly REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf 'lab_setup: %s\n' "$*" >&2; exit 1; }
log() { printf 'lab_setup: %s\n' "$*"; }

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
[[ $(stat -c %u "$REPO") == 0 ]] || die "usa la copia revisada bajo custodia de root (docs/HANDOFF.md)"
readonly COMMAND LAB_USER USER_UID USER_GID
readonly RUN_DIR="/run/user/$USER_UID/aigate-e7"

ns_exists() { ip netns list | awk '{print $1}' | grep -qx "$NS"; }
as_user() { setpriv --reuid="$USER_UID" --regid="$USER_GID" --init-groups --reset-env "$@"; }
readonly MARK="regla ajena de laboratorio: AIGate no debe tocarla"
lab_owned() { ip netns exec "$NS" nft list table inet lab_foreign 2>/dev/null | grep -qF "$MARK"; }

# --- egreso -----------------------------------------------------------------------------------
#
# Sin egreso el producto no sirve para su propósito: un agente encerrado no puede hablar con su
# proveedor. Con egreso, el perímetro sigue siendo el namespace y nftables sigue siendo el
# mecanismo, pero el tráfico nuevo que sale por veth-n-e7 (incluido el de Internet) queda sujeto a
# las reglas de `inet aigate_policy`: lo que se bloquea es lo que la política dice, no «todo».

egress_owned() { nft list table inet "$EGRESS_TABLE" 2>/dev/null | grep -qF "$EGRESS_MARK"; }

egress_up() {
    local previous
    ip netns exec "$NS" ip route add default via "$HOST_IP"

    # El namespace no resuelve por su cuenta: apunta al resolutor del perímetro, que escucha en el
    # lado host del veth y aplica la lista de nombres bloqueados de la revisión efectiva. Sin
    # resolutores de reserva: si el resolutor del perímetro no está, no hay DNS (fallo cerrado) y
    # una consulta no puede saltarse la lista usando otro servidor, porque `aigate_policy`
    # descarta el resto de DNS y DoT.
    install -d -o root -g root -m 0755 "/etc/netns/$NS"
    printf 'nameserver %s\n' "$HOST_IP" >"/etc/netns/$NS/resolv.conf"
    chmod 0644 "/etc/netns/$NS/resolv.conf"

    # ICMP sin privilegios: el agente corre como usuario ordinario, sin capacidades. El rango es
    # por namespace y desaparece con él.
    ip netns exec "$NS" sysctl -qw "net.ipv4.ping_group_range=$USER_GID $USER_GID"

    install -d -o root -g root -m 0700 "$STATE_DIR"
    previous="$(cat /proc/sys/net/ipv4/ip_forward)"
    [[ $previous =~ ^[01]$ ]] || die "valor inesperado de ip_forward: $previous"
    printf '%s\n' "$previous" >"$STATE_DIR/ip_forward.prev"
    chmod 0600 "$STATE_DIR/ip_forward.prev"
    sysctl -qw net.ipv4.ip_forward=1

    nft -f - <<EOF
table inet $EGRESS_TABLE {
  comment "$EGRESS_MARK"
  chain forward {
    type filter hook forward priority filter; policy accept;
    iifname "$VH" ip daddr { $PRIVATE_NETS } counter reject
    iifname "$VH" counter accept
    oifname "$VH" ct state established,related counter accept
  }
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    ip saddr $NS_IP oifname != "$VH" masquerade
  }
}
EOF
    log "egreso listo: ruta por defecto, DNS por el resolutor del perímetro ($HOST_IP:53), ICMP sin privilegios y NAT en $EGRESS_TABLE"
}

#: Resolutor del perímetro: reenvía las consultas y responde NXDOMAIN a los nombres bloqueados por
#: la revisión efectiva (`$HELPER_STATE/$AGENT.dns`, que publica el helper). Corre como root en el
#: lado host del veth, así que su reenvío no depende del filtro del namespace.
resolver_up() {
    local pid_file="$STATE_DIR/dns.pid" log_file="$STATE_DIR/dns.log"
    /usr/bin/python3 -IB -c '
import sys
sys.path.insert(0, sys.argv[1])
from aigate.enforcement.dnsguard import main

raise SystemExit(main(sys.argv[2:]))
' "$REPO/src" --listen "$HOST_IP:53" --state "$HELPER_STATE/$AGENT.dns" \
        >>"$log_file" 2>&1 &
    printf '%s\n' "$!" >"$pid_file"
    chmod 0600 "$pid_file" "$log_file"
    local _
    for _ in $(seq 50); do
        ss -Hunl 2>/dev/null | grep -qF "$HOST_IP:53" && return 0
        kill -0 "$(cat "$pid_file")" 2>/dev/null || break
        sleep 0.1
    done
    tail -n 5 -- "$log_file" >&2 || true
    die "el resolutor del perímetro no escucha en $HOST_IP:53 (sin él el namespace no resuelve)"
}

resolver_down() {
    local pid_file="$STATE_DIR/dns.pid"
    [[ -r $pid_file ]] || return 0
    local pid
    pid="$(cat -- "$pid_file")"
    [[ $pid =~ ^[0-9]+$ ]] || return 0
    kill "$pid" 2>/dev/null || true
    local _
    for _ in $(seq 20); do
        kill -0 "$pid" 2>/dev/null || return 0
        sleep 0.1
    done
    kill -9 "$pid" 2>/dev/null || true
}

egress_down() {
    local previous
    if nft list table inet "$EGRESS_TABLE" >/dev/null 2>&1; then
        if egress_owned; then
            nft delete table inet "$EGRESS_TABLE"
            log "tabla de egreso $EGRESS_TABLE retirada"
        else
            log "AVISO: la tabla inet $EGRESS_TABLE no es de este laboratorio; no se toca"
        fi
    fi
    if [[ -r $STATE_DIR/ip_forward.prev ]]; then
        previous="$(cat "$STATE_DIR/ip_forward.prev")"
        if [[ $previous =~ ^[01]$ ]]; then
            sysctl -qw "net.ipv4.ip_forward=$previous"
            log "ip_forward restaurado a $previous"
        fi
    fi
    rm -rf -- "/etc/netns/$NS" "$STATE_DIR"
}

# --- comandos ---------------------------------------------------------------------------------

cmd_down() {
    if ns_exists; then
        [[ ${UP_CREATED:-0} == 1 ]] || lab_owned \
            || die "el namespace $NS no contiene la tabla testigo del laboratorio de red; no se borra"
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
    resolver_down
    ns_exists && die "el namespace $NS sigue existiendo"
    egress_down
    if ip link show "$VH" >/dev/null 2>&1; then
        die "la interfaz $VH sigue en el host y no se borra automáticamente; si es del laboratorio: sudo ip link del $VH"
    fi
    log "laboratorio de red eliminado (namespace, veth, egreso y fixture)"
}

cmd_up() {
    ns_exists && die "el namespace $NS ya existe; ejecuta 'down' primero"
    ip link show "$VH" >/dev/null 2>&1 && die "la interfaz $VH ya existe"
    ip link show "$VN" >/dev/null 2>&1 && die "la interfaz $VN ya existe en el host"
    nft list table inet "$EGRESS_TABLE" >/dev/null 2>&1 &&
        die "la tabla inet $EGRESS_TABLE ya existe; ejecuta 'down' primero"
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
    egress_up
    resolver_up

    # El fixture de la copia revisada se ejecuta como usuario ordinario, sin capacidades;
    # la redirección al log la abre ese mismo proceso, no root.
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
    log "rutas del namespace: $(ip netns exec "$NS" ip route | paste -sd'|' -)"
    log "DNS del namespace: $(tr '\n' ' ' <"/etc/netns/$NS/resolv.conf" 2>/dev/null || echo 'sin resolv.conf')"
    local resolver_pid=""
    [[ -r $STATE_DIR/dns.pid ]] && resolver_pid="$(cat -- "$STATE_DIR/dns.pid")"
    if [[ -n $resolver_pid ]] && kill -0 "$resolver_pid" 2>/dev/null; then
        local blocked=0
        if [[ -r $HELPER_STATE/$AGENT.dns ]]; then
            blocked="$(/usr/bin/python3 -I -c 'import json,sys; print(len(json.load(open(sys.argv[1])).get("domains") or []))' "$HELPER_STATE/$AGENT.dns" 2>/dev/null || printf '?')"
        fi
        log "resolutor del perímetro: activo (pid $resolver_pid, $blocked nombres bloqueados en $HELPER_STATE/$AGENT.dns)"
    else
        log "resolutor del perímetro: SIN PROCESO (el namespace no resuelve nombres)"
    fi
    log "ip_forward: $(cat /proc/sys/net/ipv4/ip_forward) · ICMP sin privilegios: $(ip netns exec "$NS" sysctl -n net.ipv4.ping_group_range)"
    if nft list table inet "$EGRESS_TABLE" >/dev/null 2>&1; then
        if egress_owned; then log "egreso: tabla inet $EGRESS_TABLE propia"; else log "AVISO: inet $EGRESS_TABLE no es de este laboratorio"; fi
    else
        log "egreso: SIN tabla de NAT (sin salida a Internet)"
    fi
    ip netns exec "$NS" nft list ruleset
}

case "$COMMAND" in
    up) cmd_up ;;
    down) cmd_down ;;
    status) cmd_status ;;
    *) die "uso: sudo $0 up|status|down [--user NOMBRE]" ;;
esac

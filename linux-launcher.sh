#!/usr/bin/env bash
# Instalación y arranque en un comando (E9.1): demo pública de AIGate, como usuario ordinario.
#
#   bash linux-launcher.sh [--port N] [--no-demo] [--force-demo]
#
# Hace solo lo que falta, en este orden:
#   1. detecta distribución y kernel, y busca un Python >= 3.14 (pyproject.toml);
#   2. comprueba el puerto de la consola (si ya responde la de este checkout, no duplica);
#   3. crea `.venv` si no existe y reutiliza el existente: instala `requirements-dev.txt`
#      y el paquete en modo editable únicamente si cambian o el entorno está incompleto;
#   4. comprueba las herramientas de sistema `zeek`, `tcpdump` e `ip` (y avisa de `nft`),
#      con instrucciones para instalarlas — no instala nada ni pide sudo;
#   5. inicializa los almacenes locales `var/policy` y `var/console` con el código de E6/E8;
#   6. prepara los datos públicos de demo: `scripts/e9_demo.py prepare` → `var/demo/`;
#   7. arranca la consola Streamlit en 127.0.0.1:<puerto> y anuncia la URL.
#
# Privilegios: este comando NO usa sudo, NO pide contraseña y NO aplica ninguna regla de
# red (ni nftables, ni sysctl, ni interfaces, ni /sys/fs/cgroup). La preparación
# privilegiada del laboratorio con enforcement es un paso administrativo SEPARADO: helper
# E7 con `scripts/enforcer_install.sh` y namespace con `scripts/e7_lab.sh`, siempre desde un
# clon revisado propiedad de root (docs/HANDOFF.md, «Instalación y actualización bajo
# custodia del administrador (D-047)»). Este launcher no duplica, no ejecuta y no sustituye
# ese procedimiento, y nunca descarga e interpreta un script remoto.
#
# Idempotente y sin sobrescrituras: reutiliza `.venv`, `var/policy`, `var/console` y
# `var/demo/`; no toca revisiones, journals, configuraciones ni datos privados; si la consola
# de este checkout ya responde en el puerto, no arranca una segunda instancia.
set -euo pipefail

REPO="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly REPO
readonly VENV="$REPO/.venv"
readonly PY="$VENV/bin/python"
readonly STAMP="$VENV/.aigate-requirements.sha256"
readonly DEMO_SCRIPT="$REPO/scripts/e9_demo.py"
readonly HEALTH_PATH="/api/v1/system/health"
readonly MIN_PYTHON="3.14"

PORT=8501
NO_DEMO=0
FORCE_DEMO=0

die() { printf 'linux-launcher: %s\n' "$*" >&2; exit 1; }
log() { printf 'linux-launcher: %s\n' "$*"; }
warn() { printf 'linux-launcher: AVISO: %s\n' "$*" >&2; }

usage() {
    cat <<'EOF'
Instalación y arranque en un comando (E9.1): .venv, datos públicos de demo y consola, como
usuario ordinario y sin reglas de red.

Uso:
  bash linux-launcher.sh [--port N] [--no-demo] [--force-demo]

Opciones:
  --port N        puerto de la consola en 127.0.0.1 (1024-65535, por defecto 8501)
  --no-demo       solo consola: no prepara los datos públicos de demo
  --force-demo    regenera la captura pública de demo (pasa --force a e9_demo.py)
  -h, --help      esta ayuda

Ejemplos:
  bash linux-launcher.sh                  # instalación + demo + consola
  bash linux-launcher.sh --port 8502      # si 8501 está ocupado
EOF
}

# --- detección del sistema --------------------------------------------------------------------

read_os_release() {
    OS_NAME="sistema desconocido"
    OS_ID=""
    OS_LIKE=""
    if [[ -r /etc/os-release ]]; then
        local key value
        while IFS='=' read -r key value; do
            value="${value%\"}"
            value="${value#\"}"
            case "$key" in
                PRETTY_NAME) [[ -n $value ]] && OS_NAME="$value" ;;
                ID) OS_ID="$value" ;;
                ID_LIKE) OS_LIKE="$value" ;;
            esac
        done < /etc/os-release
    fi
}

# Paquetes de sistema por familia; solo se imprimen, nunca se instalan aquí.
system_hint() {
    case " $OS_ID $OS_LIKE " in
        *" debian "* | *" ubuntu "*)
            printf '%s' "Debian/Ubuntu/Kali: sudo apt install tcpdump iproute2 nftables"
            ;;
        *" fedora "* | *" rhel "* | *" centos "*)
            printf '%s' "Fedora/RHEL: sudo dnf install tcpdump iproute nftables"
            ;;
        *" arch "*)
            printf '%s' "Arch: sudo pacman -S tcpdump iproute2 nftables"
            ;;
        *)
            printf '%s' "instala tcpdump, iproute2 y nftables con el gestor de tu distribución"
            ;;
    esac
}

is_real_root() {
    ((EUID == 0)) || return 1
    local inner outer size
    read -r inner outer size < /proc/self/uid_map 2>/dev/null || return 0
    [[ "$inner $outer $size" == "0 0 4294967295" ]]
}

find_python() {
    local candidate
    for candidate in "python$MIN_PYTHON" python3 python; do
        command -v "$candidate" >/dev/null 2>&1 || continue
        if "$candidate" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 14) else 1)' \
            2>/dev/null; then
            printf '%s' "$candidate"
            return 0
        fi
    done
    return 1
}

# --- entorno Python ---------------------------------------------------------------------------

deps_hash() {
    cat "$REPO/requirements.txt" "$REPO/requirements-dev.txt" "$REPO/pyproject.toml" |
        sha256sum | cut -d' ' -f1
}

env_is_complete() {
    "$PY" -c 'import joblib, numpy, pandas, sklearn, streamlit, yaml, aigate' 2>/dev/null
}

install_python_deps() {
    log "instalando dependencias fijadas de requirements-dev.txt y el paquete en modo editable"
    "$PY" -m pip install --disable-pip-version-check --quiet -r "$REPO/requirements-dev.txt" ||
        die "pip no pudo instalar requirements-dev.txt (¿sin red hacia PyPI o versión de Python
       incompatible?). Repite cuando haya red; si el entorno quedó a medias, bórralo con
       'rm -rf .venv' y vuelve a ejecutar. Este comando no usa sudo."
    "$PY" -m pip install --disable-pip-version-check --quiet -e "$REPO" ||
        die "pip no pudo instalar el paquete en modo editable desde $REPO"
    "$PY" -m pip check ||
        die "el entorno virtual tiene dependencias rotas: rm -rf .venv y vuelve a ejecutar"
    printf '%s\n' "$(deps_hash)" > "$STAMP"
}

ensure_env() {
    [[ -w $REPO ]] || die "el checkout $REPO no es escribible por $(id -un): clónalo en un
       directorio propio y vuelve a ejecutar este comando (aquí no crea .venv ni datos de demo)"
    if [[ ! -e $VENV ]]; then
        local candidate
        candidate="$(find_python)" || die "no hay ningún Python >= $MIN_PYTHON en PATH
       (pyproject.toml exige >= $MIN_PYTHON). Instálalo como administrador, p. ej.
       'sudo apt install python${MIN_PYTHON} python${MIN_PYTHON}-venv', y repite."
        log "creando .venv con $candidate ($("$candidate" -V 2>&1))"
        "$candidate" -m venv "$VENV" || die "no se pudo crear .venv
       (¿falta el módulo venv? 'sudo apt install python${MIN_PYTHON}-venv')"
    elif [[ ! -x $PY ]]; then
        die ".venv existe pero no contiene un entorno válido ($PY).
       No lo borro automáticamente porque podría contener datos. Recuperación:
       rm -rf .venv y vuelve a ejecutar este comando."
    else
        log "reutilizo .venv ($("$PY" -V 2>&1))"
        "$PY" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 14) else 1)' ||
            die ".venv usa $("$PY" -V 2>&1) y el proyecto exige >= $MIN_PYTHON.
       Recuperación: rm -rf .venv y vuelve a ejecutar este comando."
    fi

    local current
    current="$(deps_hash)"
    if [[ -f $STAMP && "$(cat "$STAMP")" == "$current" ]] && env_is_complete; then
        log "dependencias ya instaladas y verificadas (requirements-dev.txt/pyproject.toml sin cambios)"
        return 0
    fi
    install_python_deps
    env_is_complete || die "tras instalar, el entorno no importa joblib/numpy/pandas/
       scikit-learn/streamlit/PyYAML/aigate. Revisa el error de pip anterior; si persiste:
       rm -rf .venv y vuelve a ejecutar."
    log "entorno Python listo"
}

check_system_tools() {
    local missing_demo=() missing_lab=()
    local tool
    for tool in zeek tcpdump ip; do
        command -v "$tool" >/dev/null 2>&1 || missing_demo+=("$tool")
    done
    command -v nft >/dev/null 2>&1 || missing_lab+=(nft)

    if ((${#missing_lab[@]})); then
        warn "falta 'nft' (nftables): la consola, el motor de políticas y el demo funcionan
       igual, pero aplicar un plan en el laboratorio E7 requiere nftables. $(system_hint)"
    fi
    if ((${#missing_demo[@]})); then
        if ((NO_DEMO)); then
            warn "faltan herramientas para preparar el demo: ${missing_demo[*]}"
            return 0
        fi
        die "faltan herramientas de sistema para preparar los datos públicos de demo:
       ${missing_demo[*]}.
       Instálalas como administrador (paso aparte; este comando no usa sudo):
       $(system_hint)
       Zeek 9.x procede del repositorio oficial de Zeek, no del paquete de Kali
       (docs/DECISIONS.md). Si solo quieres abrir la consola sin demo:
       bash linux-launcher.sh --no-demo"
    fi
}

# --- almacenes locales (código existente de E6 y E8) -------------------------------------------

init_stores() {
    log "inicializando almacenes locales (idempotente): var/policy, var/console"
    "$PY" -m aigate.policy init ||
        die "no se pudo inicializar el almacén de revisiones var/policy
       (¿directorio no escribible? revisa permisos de $REPO/var)"
    "$PY" - <<'PY' || die "no se pudo inicializar el registro de la consola var/console
(¿directorio no escribible? revisa permisos de $REPO/var)"
from aigate.application.services.operations import Journal
from aigate.application.config import ConsoleConfig

print(f"  consola: {Journal(ConsoleConfig.from_env().console_dir).root}")
PY
}

# --- datos públicos de demo --------------------------------------------------------------------

prepare_demo() {
    if ((NO_DEMO)); then
        log "demo omitido (--no-demo): la consola arranca sin datos públicos preparados"
        return 0
    fi
    [[ -f $DEMO_SCRIPT ]] || die "no encuentro scripts/e9_demo.py en esta revisión: el demo
       público (E9.3) aún no está disponible aquí. Para abrir solo la consola:
       bash linux-launcher.sh --no-demo"
    local args=(prepare)
    if ((FORCE_DEMO)); then args+=(--force); fi
    log "preparando datos públicos de demo en var/demo/ (scripts/e9_demo.py ${args[*]})"
    "$PY" "$DEMO_SCRIPT" "${args[@]}" ||
        die "la preparación del demo falló (ver el error anterior). No se publica nada a medias:
       corrige la causa y repite el comando; para abrir solo la consola: --no-demo"
    log "datos de demo listos en var/demo/"
}

# --- puerto y consola --------------------------------------------------------------------------

listener_pid() {
    command -v ss >/dev/null 2>&1 || return 0
    ss -H -ltnp "sport = :$1" 2>/dev/null |
        awk 'match($0, /pid=[0-9]+/) { print substr($0, RSTART + 4, RLENGTH - 4); exit }' || true
}

is_our_console() {
    local pid="${1:-}" cmdline
    [[ -n $pid && -r /proc/$pid/cmdline ]] || return 1
    cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null)" || return 1
    [[ $cmdline == *"aigate.api"* && $cmdline == *"$REPO"* ]]
}

# La salud es el contrato de identidad: la instancia dice quién es y qué frontend sirve.
console_health() {
    command -v curl >/dev/null 2>&1 || return 1
    curl -sS -m 2 "http://127.0.0.1:$PORT$HEALTH_PATH" 2>/dev/null
}

check_port() {
    local pid name
    pid="$(listener_pid "$PORT")"
    if [[ -z $pid ]]; then
        if ! command -v ss >/dev/null 2>&1; then
            warn "no encuentro 'ss' (iproute2): no puedo comprobar si el puerto $PORT está libre"
        fi
        if command -v curl >/dev/null 2>&1 &&
            curl -sS -m 2 -o /dev/null "http://127.0.0.1:$PORT$HEALTH_PATH" 2>/dev/null; then
            die "el puerto $PORT responde por HTTP pero no puedo identificar el proceso que
       escucha. Elige otro puerto: bash linux-launcher.sh --port 8502"
        fi
        return 0
    fi
    if is_our_console "$pid"; then
        log "la consola de este checkout ya está en marcha (pid $pid):"
        log "  http://127.0.0.1:$PORT   (salud: http://127.0.0.1:$PORT$HEALTH_PATH)"
        log "no arranco una segunda instancia. Para pararla: kill $pid (o Ctrl-C en su terminal)."
        log "para regenerar la captura de demo con la consola parada: --force-demo"
        exit 0
    fi
    name="$(cat "/proc/$pid/comm" 2>/dev/null || printf 'desconocido')"
    die "el puerto $PORT ya está ocupado por el proceso $pid ($name).
       Opciones:
         · otro puerto:  bash linux-launcher.sh --port 8502
         · ver quién escucha:  ss -ltnp 'sport = :$PORT'"
}

require_frontend() {
    local manifest="$REPO/frontend/dist/aigate-build.json"
    [[ -f $manifest ]] && return 0
    die "faltan los recursos compilados del frontend ($manifest).
       Este checkout no puede servir la consola. Opciones:
         · usa un clon de la rama distribuida (incluye frontend/dist versionado);
         · o compílalos:  cd frontend && npm ci && npm run build  (requiere Node.js 24)"
}

start_console() {
    log "consola: http://127.0.0.1:$PORT   (salud: http://127.0.0.1:$PORT$HEALTH_PATH)"
    log "sin reglas de red: la consola lee, simula y registra; aplicar en un laboratorio con
       enforcement es un paso administrativo separado (docs/HANDOFF.md, D-047)"
    log "Ctrl-C para parar"
    exec "$PY" -m aigate.api --port "$PORT"
}

# --- principal ---------------------------------------------------------------------------------

while (($#)); do
    case "$1" in
        --port)
            (($# >= 2)) || die "--port necesita un número"
            PORT="$2"
            shift 2
            ;;
        --port=*)
            PORT="${1#*=}"
            shift
            ;;
        --no-demo)
            NO_DEMO=1
            shift
            ;;
        --force-demo)
            FORCE_DEMO=1
            shift
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        *)
            die "opción no admitida: $1 (usa --help)"
            ;;
    esac
done

[[ $PORT =~ ^[0-9]+$ ]] || die "--port debe ser un número entre 1024 y 65535"
((PORT >= 1024 && PORT <= 65535)) ||
    die "--port debe estar entre 1024 y 65535 (por debajo haría falta ser root, y la consola se
       ejecuta siempre como usuario ordinario)"
if is_real_root; then
    die "este comando se ejecuta como usuario ordinario, nunca con sudo/root: crea .venv y
       arranca la consola en tu cuenta. La preparación privilegiada del laboratorio es un paso
       administrativo aparte (docs/HANDOFF.md, D-047)."
fi

read_os_release
log "sistema: $OS_NAME ($(uname -sr))"
log "checkout: $REPO"

check_port
ensure_env
require_frontend
check_system_tools
init_stores
prepare_demo
start_console

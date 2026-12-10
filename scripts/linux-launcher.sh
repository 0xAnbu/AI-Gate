#!/usr/bin/env bash
# Instalación y arranque en un comando: consola única de AIGate, como usuario ordinario.
#
#   bash scripts/linux-launcher.sh [--port N] [--no-demo] [--force-demo] [--prepare]
#
# `--prepare` es el modo interno que usa `linux-aigate.sh` (el punto de entrada administrativo):
# hace todo lo anterior y termina sin arrancar el servidor, para que el orquestador instale el
# helper, prepare el laboratorio y solo entonces levante la consola en segundo plano.
#
# Hace solo lo que falta, en este orden:
#   1. detecta distribución y kernel, y busca un Python >= 3.14 (pyproject.toml);
#   2. comprueba el puerto de la consola (si ya responde la de este checkout, no duplica);
#   3. crea `.venv` si no existe y reutiliza el existente: instala `requirements-dev.txt`
#      y el paquete en modo editable únicamente si cambian o el entorno está incompleto;
#   4. asegura el artefacto de la consola (manifiesto, hashes y vigencia): si falta, no
#      coincide con su manifiesto o las fuentes son más nuevas, lo construye con Node >= 22
#      (sólo para construir) y lo vuelve a verificar; el servidor nunca compila;
#   5. comprueba las herramientas de sistema `zeek`, `tcpdump` e `ip` (y avisa de `nft`),
#      con instrucciones para instalarlas — no instala nada ni pide sudo;
#   6. inicializa los almacenes locales `var/policy` y `var/console` con el código del motor
#      de políticas y de la consola web;
#   7. prepara los datos públicos de demo: `scripts/demo_walkthrough.py prepare` → `var/demo/`;
#   8. arranca el servidor único (API `/api/v1` + consola compilada, mismo origen y puerto)
#      en 127.0.0.1:<puerto> y anuncia la URL.
#
# Node no participa en el arranque: el artefacto se sirve ya compilado. Node sólo hace falta
# para construir el artefacto, y eso es lo que hace este comando cuando falta o no está vigente
# — la misma tarea que `make bundle`, sin un segundo procedimiento.
#
# Privilegios: este comando NO usa sudo, NO pide contraseña y NO aplica ninguna regla de
# red (ni nftables, ni sysctl, ni interfaces, ni /sys/fs/cgroup). La preparación
# privilegiada del laboratorio con enforcement es un paso administrativo SEPARADO: helper
# del laboratorio de red con `scripts/enforcer_install.sh` y namespace con
# `scripts/lab_setup.sh`, siempre desde un clon revisado propiedad de root
# (docs/HANDOFF.md, «Instalación y actualización bajo
# custodia del administrador (D-047)»). Este launcher no duplica, no ejecuta y no sustituye
# ese procedimiento, y nunca descarga e interpreta un script remoto.
#
# Idempotente y sin sobrescrituras: reutiliza `.venv`, `var/policy`, `var/console` y
# `var/demo/`; no toca revisiones, journals, configuraciones ni datos privados; si la consola
# de este checkout ya responde en el puerto, no arranca una segunda instancia.
set -euo pipefail

# El script vive en scripts/: la raíz del checkout es su directorio padre.
REPO="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly REPO
readonly VENV="$REPO/.venv"
readonly PY="$VENV/bin/python"
readonly STAMP="$VENV/.aigate-requirements.sha256"
readonly DEMO_SCRIPT="$REPO/scripts/demo_walkthrough.py"
#: Salud del servidor único (API versionada). La identidad y la versión viajan en el cuerpo.
readonly HEALTH_PATH="/api/v1/system/health"
readonly MIN_PYTHON="3.14"
#: Versión mínima de Node para construir el artefacto de la consola (frontend/package.json).
readonly MIN_NODE=22
#: Códigos de `python -m aigate.api --check-bundle` (invocado con el intérprete del `.venv`).
readonly BUNDLE_MISSING=3
readonly BUNDLE_INCOMPATIBLE=4
readonly BUNDLE_STALE=5

PORT=8501
NO_DEMO=0
FORCE_DEMO=0
PREPARE_ONLY=0

die() { printf 'linux-launcher: %s\n' "$*" >&2; exit 1; }
log() { printf 'linux-launcher: %s\n' "$*"; }
warn() { printf 'linux-launcher: AVISO: %s\n' "$*" >&2; }

usage() {
    cat <<'EOF'
Instalación y arranque en un comando: .venv, datos públicos de demo y consola única, como
usuario ordinario y sin reglas de red.

Uso:
  bash scripts/linux-launcher.sh [--port N] [--no-demo] [--force-demo]

Opciones:
  --port N        puerto de la consola en 127.0.0.1 (1024-65535, por defecto 8501)
  --no-demo       solo consola: no prepara los datos públicos de demo
  --force-demo    regenera la captura pública de demo (pasa --force a demo_walkthrough.py)
  --prepare       prepara y termina sin arrancar la consola (uso interno de linux-aigate.sh)
  -h, --help      esta ayuda

Ejemplos:
  bash scripts/linux-launcher.sh                  # instalación + demo + consola
  bash scripts/linux-launcher.sh --port 8502      # si 8501 está ocupado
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
    "$PY" -c 'import joblib, numpy, pandas, sklearn, yaml, aigate' 2>/dev/null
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
       scikit-learn/PyYAML/aigate. Revisa el error de pip anterior; si persiste:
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
       igual, pero aplicar un plan en el laboratorio de red requiere nftables. $(system_hint)"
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
       bash scripts/linux-launcher.sh --no-demo"
    fi
}

# --- almacenes locales (código existente del motor de políticas y la consola web) --------------

init_stores() {
    log "inicializando almacenes locales (idempotente): var/policy, var/console"
    "$PY" -m aigate.policy init ||
        die "no se pudo inicializar el almacén de revisiones var/policy
       (¿directorio no escribible? revisa permisos de $REPO/var)"
    "$PY" - <<'PY' || die "no se pudo inicializar el registro de la consola var/console
(¿directorio no escribible? revisa permisos de $REPO/var)"
from aigate.application.services.operations import Journal
from aigate.application.services import ConsoleConfig

print(f"  consola: {Journal(ConsoleConfig.from_env().console_dir).root}")
PY
}

# --- datos públicos de demo --------------------------------------------------------------------

prepare_demo() {
    if ((NO_DEMO)); then
        log "demo omitido (--no-demo): la consola arranca sin datos públicos preparados"
        return 0
    fi
    [[ -f $DEMO_SCRIPT ]] || die "no encuentro scripts/demo_walkthrough.py en esta revisión: la
       demo de extremo a extremo aún no está disponible aquí. Para abrir solo la consola:
       bash scripts/linux-launcher.sh --no-demo"
    local args=(prepare)
    if ((FORCE_DEMO)); then args+=(--force); fi
    log "preparando datos públicos de demo en var/demo/ (scripts/demo_walkthrough.py ${args[*]})"
    "$PY" "$DEMO_SCRIPT" "${args[@]}" ||
        die "la preparación del demo falló (ver el error anterior). No se publica nada a medias:
       corrige la causa y repite el comando; para abrir solo la consola: --no-demo"
    log "datos de demo listos en var/demo/"
}

# --- artefacto de la consola -------------------------------------------------------------------

# Integridad (manifiesto ↔ ficheros) y vigencia (fuentes ↔ built_at) del artefacto compilado.
# Si falta, no cuadra con su manifiesto o quedó obsoleto, se construye aquí con el usuario
# ordinario (Node ≥ 22, sólo para construir) y se vuelve a verificar: el servidor nunca compila.
BUNDLE_OUTPUT=""
BUNDLE_STATUS=0
#: ¿Se reconstruyó el artefacto en esta ejecución? Sirve para avisar de que una consola ya en
#: marcha sigue sirviendo el anterior.
BUNDLE_REBUILT=0

probe_bundle() {
    set +e
    BUNDLE_OUTPUT="$("$PY" -m aigate.api --check-bundle 2>&1)"
    BUNDLE_STATUS=$?
    set -e
}

build_bundle() {
    command -v npm >/dev/null 2>&1 ||
        die "no encuentro npm: el artefacto de la consola hay que construirlo y eso exige
       Node >= $MIN_NODE con npm (docs/OPERATIONS.md §2). Instálalo como administrador,
       p. ej. 'sudo apt install nodejs npm', y repite este comando."
    local major
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || printf '0')"
    [[ $major =~ ^[0-9]+$ ]] && ((major >= MIN_NODE)) ||
        die "Node $(node -v 2>&1) no puede construir el artefacto: hace falta >= $MIN_NODE
       (frontend/package.json, engines). Instálalo como administrador y repite este comando."
    log "construyendo el artefacto de la consola con Node $(node -v): npm ci + npm run build"
    (
        cd "$REPO/frontend" || exit 1
        npm ci --silent && npm run build
    ) ||
        die "la construcción del artefacto del frontend falló (ver el error anterior).
       Recuperación: comprueba la red hacia el registro npm y repite; si el árbol quedó a medias,
       bórralo con 'rm -rf frontend/node_modules frontend/dist' y vuelve a ejecutar este comando."
    log "artefacto de la consola construido en frontend/dist"
}

ensure_bundle() {
    probe_bundle
    case "$BUNDLE_STATUS" in
        0) ;;
        "$BUNDLE_MISSING" | "$BUNDLE_INCOMPATIBLE" | "$BUNDLE_STALE")
            printf '%s\n' "$BUNDLE_OUTPUT" | sed 's/^/       /' >&2
            log "artefacto de la consola no válido (código $BUNDLE_STATUS): lo construyo antes de arrancar"
            build_bundle
            BUNDLE_REBUILT=1
            probe_bundle
            ;;
        *)
            die "la comprobación del artefacto de la consola falló (código $BUNDLE_STATUS):
$(printf '%s\n' "$BUNDLE_OUTPUT" | sed 's/^/       /')"
            ;;
    esac
    case "$BUNDLE_STATUS" in
        0)
            log "artefacto de la consola: íntegro y vigente ($(printf '%s\n' "$BUNDLE_OUTPUT" | grep '^files:' | cut -d' ' -f2) ficheros verificados)"
            ;;
        "$BUNDLE_STALE")
            warn "artefacto de la consola OBSOLETO incluso tras construirlo: las fuentes del frontend cambiaron durante la construcción."
            printf '%s\n' "$BUNDLE_OUTPUT" | sed -n 's/^stale: /       fuente más nueva: /p' >&2
            warn "arranco con el artefacto compilado que hay. Para publicar los cambios: make bundle"
            ;;
        *)
            printf '%s\n' "$BUNDLE_OUTPUT" | sed 's/^/       /' >&2
            die "no arranco sin la consola compilada (motivo arriba).
       Recuperación: instala la versión empaquetada de AIGate, o reconstruye el artefacto de
       este checkout con 'make bundle' (Node sólo para construir; el arranque no usa Node)."
            ;;
    esac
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
    # Servidor único (`python -m aigate.api`) de este checkout, servido desde su venv.
    [[ $cmdline == *"$PY"* && $cmdline == *"aigate.api"* ]]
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
       escucha. Elige otro puerto: bash scripts/linux-launcher.sh --port 8502"
        fi
        return 0
    fi
    if is_our_console "$pid"; then
        log "la consola de este checkout ya está en marcha (pid $pid):"
        log "  http://127.0.0.1:$PORT   (salud: http://127.0.0.1:$PORT$HEALTH_PATH)"
        log "no arranco una segunda instancia. Para pararla: kill $pid (o Ctrl-C en su terminal)."
        if ((BUNDLE_REBUILT)); then
            warn "acabo de reconstruir el artefacto: la consola en marcha sigue sirviendo el
       anterior. Reiníciala para servirlo ('kill $pid' y vuelve a ejecutar)."
        fi
        log "para regenerar la captura de demo con la consola parada: --force-demo"
        exit 0
    fi
    name="$(cat "/proc/$pid/comm" 2>/dev/null || printf 'desconocido')"
    die "el puerto $PORT ya está ocupado por el proceso $pid ($name).
       Opciones:
         · otro puerto:  bash scripts/linux-launcher.sh --port 8502
         · ver quién escucha:  ss -ltnp 'sport = :$PORT'"
}

start_console() {
    log "consola: http://127.0.0.1:$PORT   (salud: http://127.0.0.1:$PORT$HEALTH_PATH)"
    log "API y consola compilada en el mismo origen y puerto; Node no participa en el arranque"
    log "sin reglas de red: la consola lee, simula y registra; aplicar en un laboratorio con
       enforcement es un paso administrativo separado (docs/HANDOFF.md, D-047)"
    log "Ctrl-C para parar"
    # `exec`: este proceso ES el servidor, así que Ctrl-C (o un TERM al pid) no deja huérfanos.
    exec "$PY" -m aigate.api --address 127.0.0.1 --port "$PORT"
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
        --prepare)
            PREPARE_ONLY=1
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

ensure_env
ensure_bundle
check_port
check_system_tools
init_stores
prepare_demo
if ((PREPARE_ONLY)); then
    log "preparación completa: no arranco la consola (--prepare)"
    exit 0
fi
start_console

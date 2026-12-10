#!/usr/bin/env bash
# AI-Gate · punto de entrada administrativo único (Linux).
#
#   sudo ./linux-aigate.sh up --user NOMBRE     instala lo que falte y arranca AI-Gate
#   sudo ./linux-aigate.sh down                 detiene y desmonta los recursos operativos
#   sudo ./linux-aigate.sh update               actualiza desde origin/main
#   sudo ./linux-aigate.sh shell                terminal interactiva dentro del perímetro
#   sudo ./linux-aigate.sh status               diagnóstico integral
#   sudo ./linux-aigate.sh verify               verificación funcional del laboratorio
#
# Sirve igual desde una terminal con `sudo ./linux-aigate.sh …` (operador con sudo) y desde una
# shell de root: en el primer caso la cuenta autorizada es la que invoca sudo; en el segundo hay
# que indicarla con `up --user NOMBRE`, porque no hay cuenta implícita que autorizar. El resto de
# órdenes usan la cuenta ya registrada.
#
# Este fichero es solo la PUERTA: no contiene la lógica del ciclo de vida. Su trabajo es
# (1) exigir root real, (2) resolver la copia administrativa protegida y (3) ejecutar el
# orquestador que vive en ella. Ningún fichero modificable por el operador o por el agente se
# ejecuta con privilegios: cuando este script se invoca desde el checkout ordinario delega en
# `/opt/aigate/releases/<revisión>/linux-aigate.sh`, que es de root y no es escribible por
# terceros. La primera vez esa copia no existe y hay que crearla (bootstrap, abajo): es el único
# momento en que root ejecuta código que acaba de llegar de la red, y por eso el origen es una
# constante del producto y la revisión se resuelve, se clona y se verifica aquí antes de nada.
#
# Ver `docs/OPERATIONS.md` (arquitectura, estados, privilegios y recuperación).
set -euo pipefail

#: Raíz administrativa. Constante del producto: no se acepta ninguna variable de entorno que la
#: redirija, porque redirigirla sería ejecutar como root código de una ruta escribible por el
#: operador (o por el agente). Los tests unitarios no la necesitan: la lógica recibe la ruta.
readonly ADMIN_ROOT="/opt/aigate"
#: Origen aprobado de las actualizaciones (frontera de confianza, D-047). No se lee del checkout
#: invocador: un `origin` repuntado no puede cambiar de dónde se instala el producto.
readonly ORIGIN="https://github.com/0xAnbu/AI-Gate.git"
readonly MAIN_REF="refs/heads/main"
readonly SYSTEM_PYTHON="/usr/bin/python3"

readonly SELF="$(readlink -f -- "${BASH_SOURCE[0]}")"

say() { printf 'AI-Gate · %s\n' "$*" >&2; }

usage() {
    cat <<'EOF'
AI-Gate · punto de entrada administrativo único

Uso:
  sudo ./linux-aigate.sh up --user NOMBRE   Prepara y arranca AI-Gate (instalación, laboratorio
                                            con enforcement, API y consola). Solo hace lo que falta.
  sudo ./linux-aigate.sh down               Detiene AI-Gate y retira sus recursos operativos.
                                            Conserva código, datos, revisiones y evidencias.
  sudo ./linux-aigate.sh update             Actualiza desde origin/main (transaccional).
  sudo ./linux-aigate.sh shell              Abre una terminal interactiva dentro del perímetro.
  sudo ./linux-aigate.sh status             Diagnóstico integral del producto.
  sudo ./linux-aigate.sh verify             Verificación funcional de los flujos del laboratorio.
  ./linux-aigate.sh --help                  Esta ayuda (no requiere privilegios).

`up`, `down`, `update`, `shell`, `status` y `verify` se ejecutan como root: con
`sudo ./linux-aigate.sh …` desde la cuenta del operador o con `./linux-aigate.sh …` desde una
shell de root. `up --user` es obligatorio la primera vez —también desde una shell de root, porque
root no es una cuenta autorizable—; después el usuario autorizado queda registrado de forma
persistente y no hace falta repetirlo.

La consola, los agentes y las herramientas de desarrollo se ejecutan siempre como el usuario
ordinario autorizado, nunca como root. El laboratorio E7 no tiene NAT ni forwarding: su
conectividad es local (LAB_ONLY).
EOF
}

die() {
    printf 'AI-Gate · error: %s\n' "$*" >&2
    exit 1
}

# Root de verdad: un usuario namespace (por ejemplo `unshare -r`) mapea uid 0 sin ser root del
# sistema, y no puede instalar el helper, crear namespaces de red reales ni escribir en /opt.
require_real_root() {
    ((EUID == 0)) || die "este comando necesita sudo (root). Para la ayuda: ./linux-aigate.sh --help"
    local inner outer size
    if read -r inner outer size < /proc/self/uid_map 2>/dev/null; then
        [[ $inner == 0 && $outer == 0 && $size == 4294967295 ]] ||
            die "esto es un user namespace, no root del sistema: ejecútalo fuera de unshare"
    fi
}

# ¿La ruta (y todos sus ancestros) es de root y no escribible por grupo u otros?
protected_path() {
    local path="$1"
    while :; do
        # shellcheck disable=SC2174 # se compara el modo, no se crea nada
        [[ -e $path ]] || return 1
        [[ $(stat -c %u -- "$path") == 0 ]] || return 1
        [[ -z $(find "$path" -maxdepth 0 -perm /022 -print 2>/dev/null) ]] || return 1
        [[ $path != / ]] || return 0
        path="$(dirname -- "$path")"
    done
}

#: Revisión activa según el puntero de la instalación (`<sha>` a secas, sin parser alguno).
active_revision() {
    local pointer="$ADMIN_ROOT/state/active"
    [[ -r $pointer ]] || return 1
    local revision
    read -r revision <"$pointer" || return 1
    [[ $revision =~ ^[0-9a-f]{40}$ ]] || return 1
    printf '%s' "$revision"
}

installed_entry() {
    local revision
    revision="$(active_revision)" || return 1
    local entry="$ADMIN_ROOT/releases/$revision/linux-aigate.sh"
    [[ -x $entry ]] || return 1
    printf '%s' "$(readlink -f -- "$entry")"
}

# --- bootstrap: primera instalación de la copia administrativa --------------------------------
#
# Automatiza el procedimiento manual de D-047 (clon independiente de root bajo /opt) para la
# revisión que publica `origin/main`. Verifica, antes de ejecutar nada de ese clon: que el padre
# protegido es de root, que la revisión resuelta es un SHA completo, que el árbol clonado
# coincide con él, que no tiene cambios ni ficheros ajenos a root y que no es escribible por
# grupo u otros. El detalle de lo que ese clon introduce se revisa, además, en `update`
# (`src/aigate/admin/gitops.py`), que valida sintaxis y calcula qué componentes cambian.

#: ¿Creó este proceso la raíz administrativa? Solo entonces se retira al fallar, y solo si quedó
#: vacía: una copia ya clonada se conserva (el siguiente intento la reutiliza verificándola).
BOOTSTRAP_CREATED=0

bootstrap_cleanup() {
    ((BOOTSTRAP_CREATED)) || return 0
    rmdir -- "$ADMIN_ROOT/releases" "$ADMIN_ROOT/state" "$ADMIN_ROOT/logs" "$ADMIN_ROOT" \
        2>/dev/null || true
    return 0
}

die_bootstrap() {
    bootstrap_cleanup
    die "$@"
}

#: Git sobre la copia que se va a ejecutar como root. El umask se fija aquí porque Git reescribe
#: `.git/index` al refrescar el estado y el índice no puede quedar escribible por grupo u otros: el
#: umask del puesto puede ser 002 y el clon, hecho con umask 022, acabaría con un índice 0664 que
#: esta misma verificación rechaza. Sin bloqueos opcionales, para que comprobar no modifique el
#: árbol que se está verificando.
git_verified() { (umask 022; GIT_OPTIONAL_LOCKS=0 git "$@"); }

# ¿La copia es la revisión esperada, está limpia y es de root sin permisos para terceros?
verify_release() {
    local dir="$1" expected="$2" head dirty unsafe
    head="$(git_verified -C "$dir" rev-parse HEAD 2>/dev/null)" || {
        say "no se puede leer la revisión de $dir"
        return 1
    }
    [[ $head == "$expected" ]] || {
        say "$dir está en $head y se esperaba $expected"
        return 1
    }
    dirty="$(git_verified -C "$dir" status --porcelain --untracked-files=all 2>/dev/null)" || {
        say "no se puede comprobar el estado de $dir"
        return 1
    }
    [[ -z $dirty ]] || {
        say "$dir contiene cambios locales: $dirty"
        return 1
    }
    unsafe="$(find "$dir" -xdev \( ! -uid 0 -o -perm /022 -o -type l \) -print -quit)"
    [[ -z $unsafe ]] || {
        say "$dir no es de root o contiene enlaces/permisos no admitidos: $unsafe"
        return 1
    }
    [[ -x "$dir/linux-aigate.sh" ]] || {
        say "$dir no publica linux-aigate.sh: la revisión resuelta no contiene el orquestador"
        return 1
    }
    [[ -d "$dir/src/aigate/admin" ]] || {
        say "$dir no contiene src/aigate/admin"
        return 1
    }
    return 0
}

bootstrap() {
    ((EUID == 0)) || die_bootstrap "el bootstrap necesita root"
    command -v git >/dev/null 2>&1 || die_bootstrap "falta git: 'sudo apt install git'"
    protected_path "$(dirname -- "$ADMIN_ROOT")" ||
        die_bootstrap "el padre de $ADMIN_ROOT no es de root o es escribible por terceros"

    say "primera instalación: resolviendo origin/main"
    local resolved
    resolved="$(git ls-remote --heads -- "$ORIGIN" "$MAIN_REF" 2>/dev/null | cut -f1)" ||
        die_bootstrap "no se pudo consultar $ORIGIN (¿sin red?)"
    local revision
    revision="$(printf '%s\n' "$resolved" | head -n 1)"
    [[ $revision =~ ^[0-9a-f]{40}$ ]] ||
        die_bootstrap "no se pudo resolver $MAIN_REF en $ORIGIN (respuesta: '$resolved')"

    [[ -e $ADMIN_ROOT ]] || BOOTSTRAP_CREATED=1
    install -d -o root -g root -m 0755 "$ADMIN_ROOT" "$ADMIN_ROOT/releases" "$ADMIN_ROOT/logs"
    install -d -o root -g root -m 0755 "$ADMIN_ROOT/state"

    local target="$ADMIN_ROOT/releases/$revision"
    if [[ -d $target ]]; then
        # Instalación parcial o copia manipulada: se comprueba igual que una recién clonada.
        verify_release "$target" "$revision" ||
            die_bootstrap "la copia existente de $revision no es apta; retírala con
       'rm -rf $target' y repite el comando"
        say "reutilizo la copia protegida de $revision (verificada)"
    else
        local staging="$ADMIN_ROOT/releases/.staging.$$"
        rm -rf -- "$staging"
        say "clonando $revision en $staging"
        (
            set -eu
            umask 022
            git -c advice.detachedHead=false clone --quiet --depth 1 --branch main \
                -- "$ORIGIN" "$staging"
        ) || {
            rm -rf -- "$staging"
            die_bootstrap "no se pudo clonar $ORIGIN en $revision (revisa la red y el espacio en /opt)"
        }
        verify_release "$staging" "$revision" || {
            rm -rf -- "$staging"
            die_bootstrap "la copia clonada de $revision no es apta (motivo arriba); no se activa nada.
       Si es la primera instalación, comprueba que origin/main ya publica linux-aigate.sh:
       una rama publicada no se instala, el origen de las instalaciones es main"
        }
        mv -- "$staging" "$target"
    fi

    # Activación: un único puntero, escrito de forma atómica. Es la primera instalación, así que
    # no hay revisión anterior que conservar.
    printf '%s\n' "$revision" >"$ADMIN_ROOT/state/active.tmp"
    chmod 0644 "$ADMIN_ROOT/state/active.tmp"
    mv -f -- "$ADMIN_ROOT/state/active.tmp" "$ADMIN_ROOT/state/active"
    say "copia administrativa protegida lista en $target"
}

execute_admin() {
    local revision="$1"
    shift
    local release="$ADMIN_ROOT/releases/$revision"
    protected_path "$release" ||
        die "la copia administrativa $release no es de root o es escribible por terceros;
       ejecuta 'sudo ./linux-aigate.sh update' desde un checkout revisado"
    [[ -x $SYSTEM_PYTHON ]] || die "falta $SYSTEM_PYTHON"
    "$SYSTEM_PYTHON" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 14) else 1)' \
        2>/dev/null ||
        die "el orquestador necesita $SYSTEM_PYTHON >= 3.14 (hay $("$SYSTEM_PYTHON" -V 2>&1));
       es la misma versión que exige el producto (pyproject.toml)"
    # El orquestador es biblioteca estándar y se ejecuta aislado (-I) y sin escribir .pyc (-B),
    # igual que el helper de enforcement: no importa nada del entorno del operador.
    exec "$SYSTEM_PYTHON" -IB -c '
import sys
sys.path.insert(0, sys.argv[1] + "/src")
from aigate.admin.cli import main

raise SystemExit(main(sys.argv[2:]))
' "$release" "$@"
}

main() {
    case "${1:-}" in
        -h | --help)
            usage
            exit 0
            ;;
        "") die "falta el comando (up, down, update, shell, status, verify). Ayuda: ./linux-aigate.sh --help" ;;
    esac
    require_real_root

    # Contexto de la invocación: de dónde y con qué cuenta se ejecutó. Se fija aquí (no se hereda)
    # para que `up` pueda registrar el checkout ordinario en la primera instalación y para el
    # registro de auditoría. Desde una shell de root no hay cuenta que sudo pueda aportar: el
    # propietario es `root` y la cuenta ordinaria se indica con `up --user NOMBRE`.
    export AIGATE_INVOKED_FROM="$PWD"
    export AIGATE_INVOKED_BY="${SUDO_USER:-root}"

    local entry
    if entry="$(installed_entry)"; then
        if [[ $SELF != "$entry" ]]; then
            # Delegación: root ejecuta solo la copia protegida, nunca este fichero del checkout.
            exec "$entry" "$@"
        fi
        execute_admin "$(active_revision)" "$@"
    fi

    bootstrap
    entry="$(installed_entry)" || die "el bootstrap no dejó una entrada protegida utilizable"
    exec "$entry" "$@"
}

main "$@"

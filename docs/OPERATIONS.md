# Operación de AI-Gate

Guía de operación del producto. Todo el ciclo de vida —instalación, arranque, laboratorio con
enforcement, terminal bajo el perímetro, diagnóstico, verificación, actualización y parada— se
gobierna con **un único punto de entrada administrativo**: `linux-aigate.sh`. Los scripts internos
(`scripts/linux-launcher.sh`, `scripts/enforcer_install.sh`, `scripts/lab_setup.sh`, `scripts/lab_demo.py`)
siguen existiendo y se reutilizan, pero el operador no necesita conocerlos ni ejecutarlos.

## 1. Interfaz

```bash
sudo ./linux-aigate.sh up --user kali   # prepara lo que falte y arranca AI-Gate completo
sudo ./linux-aigate.sh shell            # terminal interactiva dentro del perímetro
sudo ./linux-aigate.sh status           # diagnóstico integral (solo lectura)
sudo ./linux-aigate.sh verify           # verificación funcional de los seis flujos
sudo ./linux-aigate.sh update           # actualización transaccional desde origin/main
sudo ./linux-aigate.sh down             # parada ordenada y desmontaje de recursos operativos
./linux-aigate.sh --help                # ayuda; no requiere privilegios
```

`kali` es un ejemplo: la cuenta la elige el operador. **La primera vez** `up` exige `--user`; a
partir de ahí el usuario autorizado queda registrado en la raíz administrativa (`0600`, de root) y
no hay que repetirlo. Todos los comandos salvo `--help` se ejecutan como root.

### Dos formas de invocarlo (las dos soportadas)

| Modo | Comando | Cuenta autorizada |
|---|---|---|
| Operador con sudo | `sudo ./linux-aigate.sh up --user kali` | la que invoca sudo (o `--user`, que debe coincidir) |
| Shell de root (`sudo -i`, consola de administración, Ansible con `become`) | `./linux-aigate.sh up --user kali` | **`--user` es obligatorio** la primera vez: root no es una cuenta autorizable y no hay invocador de sudo del que deducirla |

Después de la primera instalación las dos formas son indistinguibles para el resto de órdenes
(`down`, `update`, `shell`, `status`, `verify`): usan la cuenta registrada, sea quien sea root.
La consola, los agentes y las herramientas de desarrollo se ejecutan siempre como esa cuenta
ordinaria; el modo de invocación no cambia los privilegios de ningún proceso del producto.

La nomenclatura multiplataforma se mantiene: `linux-aigate.sh` es el punto de entrada en Linux y
`windows-aigate.ps1` será su equivalente cuando exista. Esta entrega no añade funcionalidad Windows ni
modifica la que hay (`windows-launcher.ps1` y `scripts/windows/` siguen como estaban, ver
`docs/WINDOWS_HANDOFF.md`).

No hay variantes operativas: ni `up --lab`, ni `lab up`, ni `agent -- opencode`, ni
`update --ref`. El laboratorio, el enforcement y la consola forman parte del mismo producto y se
preparan juntos; lo que el operador hace dentro del perímetro lo decide él (no hay integraciones
por programa).

### La terminal del perímetro (`shell`)

`shell` abre la shell configurada de la cuenta autorizada dentro de `aigate-e7`, con su entorno
interactivo (aliases, funciones, herramientas propias). El prompt se marca con `(aigate-e7)` mediante
un fichero de arranque propio del producto —`var/console/shell/aigate-bashrc` con `--init-file` en
bash y `var/console/shell/.zshrc` con `ZDOTDIR` en zsh— que **lee** la configuración del usuario y le
antepone el marcador: no se modifica ni se copia su configuración, y la marca se recoloca en cada
prompt aunque el tema la redefina. En shells sin ese mecanismo el marcador queda en las líneas de
cabecera y se avisa.

Dentro no hay privilegios ni capacidades, y no hacen falta: `ping` funciona porque el namespace
habilita ICMP para el gid del agente (`net.ipv4.ping_group_range`) y hay DNS y egreso (D-085). Los
sockets raw (`tcpdump`, `nmap -sS`) siguen sin estar disponibles — ver §9.

### Códigos de salida

| Código | Significado |
|---|---|
| `0` | La operación terminó y sus comprobaciones obligatorias pasaron |
| `1` | Fallo operativo: causa, consecuencia y acción de recuperación en stderr |
| `2` | Uso incorrecto (comando u opción no admitidos) |
| `130` | Interrumpido por el operador; el estado real queda registrado |

## 2. Requisitos y establecimiento inicial de confianza

| Requisito | Detalle |
|---|---|
| Linux con `systemd` | El laboratorio usa network namespaces y nftables; la identidad de ejecución (opcional) usa unidades del gestor de usuario |
| `git`, `ip` (iproute2), `nft`, `ss`, `tcpdump`, `zeek` 9.x | Se comprueban antes de arrancar; el comando **no** los instala |
| `/usr/bin/python3` ≥ 3.14 | Ejecuta el orquestador (misma versión que exige el producto) y el helper, con la biblioteca estándar y en modo aislado (`-IB`); el helper instalado admite 3.12 o superior |
| Python ≥ 3.14 con `venv` | Entorno del producto; lo crea `scripts/linux-launcher.sh` como el usuario autorizado |
| Node ≥ 22 y `npm` | Solo para **construir** el artefacto del frontend cuando falta o no está vigente |
| `/opt` de root y no escribible por terceros | Raíz administrativa protegida |
| Cuenta ordinaria con `/run/user/<uid>` | Ejecuta la consola, el fixture del agente y los agentes reales |

El artefacto de la consola (`frontend/dist`, con su manifiesto `aigate-build.json`) es un producto
**derivado**: `dist/` está en `.gitignore`, así que no viaja en ningún clon —ni el ordinario ni la
copia protegida de `/opt`. La preparación (`scripts/linux-launcher.sh --prepare`) lo construye como
el usuario autorizado (`npm ci` + `npm run build`) cuando falta, no cuadra con su manifiesto o quedó
obsoleto, y solo entonces usa Node; el servidor nunca compila ni necesita Node. `make bundle` fuerza
la misma construcción a mano.

### Primera ejecución: qué confía en qué

`sudo ./linux-aigate.sh up --user kali` desde un checkout del operador es el **único** momento en
que root ejecuta código que acaba de llegar de la red, y la frontera es explícita:

1. El origen no se lee del checkout invocador: es una constante del producto
   (`https://github.com/0xAnbu/AI-Gate.git`). Un `origin` repuntado no cambia de dónde se instala.
2. Se resuelve **una vez** el SHA de `refs/heads/main` y se clona exactamente esa revisión.
3. Antes de ejecutar nada de la copia se comprueba: `HEAD` = revisión resuelta, árbol limpio, todo
   de root, sin enlaces simbólicos y sin permisos de escritura para grupo u otros.
4. La copia se activa escribiendo un puntero (`/opt/aigate/state/active`) y el punto de entrada
   pasa a ejecutar **solo** `/opt/aigate/releases/<revisión>/linux-aigate.sh`.

La revisión de `main` tiene que **publicar el orquestador** (`linux-aigate.sh` y
`src/aigate/admin/`). Si no lo hace, el bootstrap se niega con ese motivo: una rama publicada no es
origen de instalación, y la primera instalación se hace desde `main`. Fusionado el cambio, `up`
funciona; mientras tanto, la consola de desarrollo sigue disponible con
`bash scripts/linux-launcher.sh`.

Desde la segunda invocación, `sudo ./linux-aigate.sh <orden>` desde el checkout del operador
**delega** en la copia protegida: root nunca ejecuta el fichero del checkout, aunque sea el que se
teclea. Si ese fichero y la copia protegida difieren, `status` y `update` lo muestran.

La confianza en el contenido la sostiene el proyecto al publicar `main` y el administrador al
autorizar cada actualización (ver §7). Ninguna rama remota es, por sí sola, una garantía de
revisión.

## 3. Arquitectura interna del orquestador

```mermaid
flowchart TB
    O[Operador<br/>sudo ./linux-aigate.sh] --> G[linux-aigate.sh<br/>root real + copia protegida]
    G -->|delega si la copia existe| P[/opt/aigate/releases/SHA/linux-aigate.sh]
    G -->|primera vez| B[Bootstrap<br/>clonar origin/main + verificar]
    B --> P
    P --> CLI[aigate.admin.cli<br/>órdenes, lock, estado]
    CLI --> CMD[commands/up down update shell status verify]
    CMD --> RT[runtime: estado, lock, registro]
    CMD --> GO[gitops: revisiones y confianza]
    CMD --> CO[console: launcher y salud]
    CMD --> EN[enforcer: helper y huellas]
    CMD --> LA[lab: namespace, veth, cgroups, flujos]
    CMD --> CM[components: sondas de solo lectura]
    CO --> L[scripts/linux-launcher.sh]
    EN --> I[scripts/enforcer_install.sh]
    LA --> S[scripts/lab_setup.sh]
    LA --> D[scripts/lab_demo.py]
    CO --> API[python -m aigate.api]
```

El orquestador es deliberadamente **fino en el punto de entrada y explícito en las piezas**: el
`linux-aigate.sh` del checkout solo decide *quién* puede ejecutar y *qué* copia se ejecuta; toda la
lógica vive en `src/aigate/admin/` (biblioteca estándar, sin dependencias del `.venv`), que se copia
a `/opt` con la revisión y por eso se puede actualizar y revertir como una unidad.

## 4. Responsabilidades

| Componente | Responsabilidad | No hace |
|---|---|---|
| `linux-aigate.sh` | Puerta: exigir root real, resolver la copia protegida, bootstrap de la primera instalación, delegar | Ciclo de vida, estado, diagnósticos |
| `aigate.admin.cli` | Analizar la orden, tomar el *lock*, reconciliar una interrupción, despachar y registrar | Reglas de negocio del producto |
| `aigate.admin.runtime` | Estados, exclusión mutua, configuración de la instalación, registro de operaciones | Arrancar o borrar recursos |
| `aigate.admin.gitops` | Resolver `origin/main`, clonar/verificar/activar revisiones, avance del checkout, comparación por componente | Aplicar políticas |
| `aigate.admin.console` | Arrancar/detener la consola como el usuario, salud, identidad del PID | Servir la API por su cuenta |
| `aigate.admin.enforcer` | Instalar/comprobar/retirar el helper; consultar estado y borrar la tabla propia | Escribir reglas propias: eso es del helper |
| `aigate.admin.lab` | Crear/reutilizar/desmontar el laboratorio, identidad del namespace, cgroups, seis flujos | Aplicar o restaurar políticas |
| `aigate.admin.components` | Sondas de solo lectura (dependencias, artefacto, sudoers, kernel, conectividad) y compilación del frontend | Cambiar configuración |
| `aigate.admin.report` | Tablas y pasos con el vocabulario de estados cerrado | Decidir estados |
| `scripts/linux-launcher.sh` | Preparar entorno Python, artefacto, almacenes y demo; servir la consola (también `--prepare`, uso interno) | Nada privilegiado |
| `scripts/enforcer_install.sh` | Helper de root, configuración, sudoers sin argumentos, huellas, versión | Ejecución genérica |
| `scripts/lab_setup.sh` | Namespace `aigate-e7`, veth, tabla testigo ajena, fixture del agente | Tocar el ruleset del host |
| `scripts/lab_demo.py` | `preflight`/`verify`/`run`/`extract` como usuario contra el helper | Privilegios; `verify` no muta |
| `src/aigate/enforcement/helper.py` | Único escritor del kernel en el namespace fijado | Conexiones ni procesos |

## 5. Gestión de privilegios

El modo de invocación (operador con sudo o shell de root) no cambia estos límites: solo cambia de
dónde sale la cuenta autorizada la primera vez.

| Identidad | Qué ejecuta |
|---|---|
| **root** (orquestador) | Clonar y verificar revisiones, instalar/retirar el helper, crear/destruir el laboratorio, escribir el estado y los registros en `/opt`, snapshot de `nft -s list ruleset` para comprobar preservación |
| **usuario autorizado** | Consola y API, `.venv`, `pip`, `npm`, `npm run build`, fixture del agente, `aigate.execution`, sondeos de verificación, su shell |
| **helper (root, stdlib)** | Leer y escribir `inet aigate_policy` **solo** en el namespace fijado; nunca importa código del checkout ni del `.venv` |

Reglas invariables:

- El producto nunca se sirve como root: `python -m aigate.api` rechaza la elevación y el
  orquestador arranca la consola con `setpriv` (uid/gid del usuario, grupos suplementarios
  inicializados, capacidades heredadas y ambientales vacías).
- La regla de sudoers sigue siendo una sola, para el wrapper sin argumentos; el orquestador **no**
  amplía sudoers ni introduce ejecución genérica.
- Las órdenes se envían al helper **como el usuario autorizado** (`sudo -u <usuario> sudo -n
  /usr/local/libexec/aigate-enforcer`), así que la comprobación de `authorized_uid` del helper sigue
  siendo efectiva también cuando el que orquesta es root.
- `root` escribe en `/opt` (de root) y **nunca** en `/run/user/<uid>` ni en el checkout del usuario,
  que pueden contener enlaces manipulables.

## 6. Ciclo de vida y estados

```mermaid
stateDiagram-v2
    [*] --> STOPPED
    STOPPED --> STARTING: up
    STARTING --> RUNNING: verificaciones OK
    STARTING --> FAILED: fallo (se revierte lo creado)
    RUNNING --> STOPPING: down
    STOPPING --> STOPPED: sin recursos operativos
    RUNNING --> UPDATING: update
    STOPPED --> UPDATING: update
    UPDATING --> RUNNING: actualizado (estaba arrancado)
    UPDATING --> STOPPED: actualizado (estaba detenido)
    UPDATING --> FAILED: fallo (vuelta atrás)
    RUNNING --> DEGRADED: se observa algo caído o interrumpido
    DEGRADED --> RUNNING: up
    DEGRADED --> STOPPED: down
    FAILED --> STARTING: up
    FAILED --> STOPPED: down
```

| Estado | Significado | Quién lo escribe |
|---|---|---|
| `STOPPED` | Sin recursos operativos | `down`, `update` (si estaba detenido) |
| `STARTING` | Preparando y arrancando | `up` |
| `RUNNING` | Consola sana y laboratorio presente | `up`, `update` |
| `STOPPING` | Desmontando | `down` |
| `UPDATING` | Transacción de actualización | `update` |
| `DEGRADED` | Instalado pero no operativo, o desmontaje incompleto | `status`, `down`, `cli.reconcile` |
| `FAILED` | La operación no pudo completarse | `cli` |

Mecanismos que hacen que el estado no mienta:

- **Exclusión mutua**: `flock` sobre `/opt/aigate/state/admin.lock` durante toda la operación. Una
  segunda operación incompatible falla indicando quién la tiene (`pid=…, command=…`).
- **Recuperación tras interrupción**: los estados transitorios solo existen mientras el proceso vive.
  Al morir el proceso el *lock* se libera solo; el siguiente comando detecta el estado transitorio,
  lo marca `DEGRADED` y reconcilia con lo observado (no con lo pretendido).
- **PIDs que no se confunden**: se guarda `pid` **y** `starttime` de `/proc` (igual que el helper).
  Un PID reutilizado no se mata ni se da por vivo.
- **Identificación inequívoca de recursos**: la consola se reconoce por intérprete del checkout +
  `-m aigate.api` + puerto; el namespace por `dev:ino` del inodo; el laboratorio por la tabla
  testigo `inet lab_foreign` dentro del namespace; los cgroups por su unidad transitoria.
- **Recuperación tras reiniciar el equipo**: no hace falta nada especial: al no haber procesos,
  `status` informa `STOPPED`/`DEGRADED` según lo que quede, y `up` recrea lo que falte (el
  laboratorio se crea de nuevo; los datos y las revisiones están en disco).

### Después de reiniciar

| Recurso | Tras reiniciar |
|---|---|
| Console (proceso) | No sobrevive: `up` la arranca; no hay servicio del sistema instalado |
| Namespace y veth del laboratorio | No sobreviven: `up` los recrea; `status` lo distingue |
| Helper, sudoers y su estado | Persisten (`/etc/aigate`, `/var/lib/aigate-enforcer`) |
| Revisiones protegidas, estado y registros | Persisten en `/opt/aigate` |
| Políticas, journals, evidencias, demo | Persisten en el checkout (`var/`) |

## 7. Actualizaciones y recuperación

`sudo ./linux-aigate.sh update` actualiza **exclusivamente** desde `origin/main`. No acepta ramas,
commits, tags ni URLs.

1. Resuelve `origin/main` **una vez** (un solo `git ls-remote`).
2. Si ya está en esa revisión: informa y no hace nada más.
3. Comprueba que la actualización sea segura: checkout ordinario **sin cambios locales**, sin
   operación de enforcement sin resolver y, si hay una política aplicada, que su continuidad esté
   garantizada: se permite cuando el enforcer **no cambia** y la tabla está vinculada al namespace
   vivo (la tabla vive en el kernel y reiniciar la consola no la toca), y se verifica al final que
   la revisión efectiva sigue siendo la misma; se **aborta** si el enforcer cambia, si hay
   recuperación pendiente o si el vínculo apunta a otro namespace.
4. *Staging*: clona la revisión en `/opt/aigate/releases/.staging.<pid>`, verifica `HEAD`, árbol
   limpio, propiedad y permisos, y valida la sintaxis de todos los `*.sh` y `*.py` antes de activarla.
5. Calcula qué componentes cambian (dependencias, frontend, enforcer, orquestador, scripts) por
   huella de contenido, sin depender del historial de Git.
6. **Autorización administrativa en la misma invocación**: muestra revisión anterior, revisión nueva y
   componentes afectados, y pide confirmación. Sin terminal, no se aplica nada.
7. Activación en orden seguro: detener la consola si estaba arrancada → avanzar el checkout
   ordinario (`--ff-only`; nunca `reset --hard`) → apuntar el puntero de revisión → recompilar el
   frontend si cambió → preparar el entorno → reinstalar el helper si cambió → verificar → arrancar
   la consola si estaba arrancada.
8. Si algo falla: vuelta atrás del puntero, del checkout (compare-and-swap sobre la rama, sin
   descartar nada) y del helper (reinstalación desde la revisión anterior), y el estado vuelve a
   `RUNNING`/`STOPPED` según estaba.

Se conservan siempre las dos últimas revisiones en `/opt/aigate/releases`; las anteriores se retiran.

### Recuperación ante fallos

| Situación | Qué hace el orquestador | Qué hace el operador |
|---|---|---|
| `up` falla a mitad | Detiene la consola si la arrancó él, retira el laboratorio si lo creó él, deja `FAILED` y conserva lo preexistente | Corrige la causa que indica el error y repite `up` |
| `update` falla a mitad | Revierte revisión, checkout y helper; estado anterior restaurado | Revisa el registro y repite cuando proceda |
| `down` con estado indeterminado | Aborta el desmontaje, deja `DEGRADED` y explica cómo resolverlo | Resuelve la operación pendiente desde la consola o con `scripts/lab_demo.py preflight` |
| Operación interrumpida (Ctrl-C, corte) | El siguiente comando lo detecta y reconcilia | `sudo ./linux-aigate.sh status` |
| Puerto 8501 ocupado por otro programa | No lo toca: informa del PID y aborta el arranque | Libera el puerto o cambia el de la consola |
| Copia protegida manipulada | Rechaza ejecutarla y avisa en `status`/`update` | `sudo ./linux-aigate.sh update` desde un checkout revisado |

## 8. Diagnóstico avanzado

`status` solo lee (salvo la reconciliación que el propio helper hace al consultar su estado, que se
anota como `WARNING` cuando ocurre). Cada fila lleva el dato que la justifica:

| Fila | Cómo se comprueba |
|---|---|
| `AI-Gate` | Estado registrado + observación real (consola sana **y** laboratorio presente) |
| `Usuario` | `pwd` del usuario registrado y su uid frente al registrado |
| `Repositorio protegido` | Revisión, propiedad, permisos, enlaces y limpieza del árbol de `/opt` |
| `Repositorio ordinario` | Rama, revisión, cambios locales y comparación con la instalación |
| `Dependencias` | Huella de `requirements*.txt` + `pyproject.toml` y prueba de importación |
| `Entorno Python` | Versión del intérprete de `.venv` |
| `Frontend` | `python -m aigate.api --check-bundle` (0/3/4/5) |
| `API` / `Consola` | `GET /api/v1/system/health`, PID que escucha y su identidad |
| `Enforcer` | Huellas (`enforcer.sha256`), `HELPER_VERSION` de la copia activa frente a la instalada y revisión de procedencia |
| `Sudoers` | Propiedad, permisos y que la regla sea la del wrapper sin argumentos |
| `Namespace` | `dev:ino` del inodo de `/run/netns/aigate-e7` y procesos que lo comparten |
| `Interfaces` | `veth-h-e7` en el host y su pareja dentro del namespace |
| `Cgroups` | `aigate.execution verify` (0 acreditado, 1 no, 2 sin registro, 3 sin soporte) |
| `Agentes y shells` | Procesos del namespace con su uid y línea de órdenes |
| `Política efectiva` | Revisión efectiva y namespace de vinculación según el helper |
| `Kernel` | `nft`, network namespaces y cgroups v2 disponibles |
| `Operaciones pendientes` | Estado transitorio en disco |
| `Conectividad` | Rutas del namespace: `LAB_ONLY` si no hay ruta por defecto |

Vocabulario de estados: `RUNNING`, `STOPPED`, `ACTIVE`, `OK`, `WARNING`, `DEGRADED`, `ERROR`,
`UNSUPPORTED`, `NOT_APPLICABLE`, `NONE`, `CONSISTENT`, `LAB_ONLY`.

### Registros

| Ruta | Contenido |
|---|---|
| `/opt/aigate/logs/operations.jsonl` | Una línea JSON por operación: instante, orden, resultado, revisión, quién la invocó y registro asociado |
| `/opt/aigate/logs/<orden>-<instante>.log` | Detalle técnico de esa operación (salida de `git`, `pip`, `npm`, instalador del helper…) |
| `<checkout>/var/console/console.log` | Salida del servidor de la consola (lo escribe el usuario) |
| `<checkout>/var/console/lab-verify.json` | Evidencia de la última verificación funcional |
| `/var/lib/aigate-enforcer/` | Estado y diario del helper (0700, de root; sobrevive a `down`) |

### Evidencias y simulación

`fixtures/policy/events-lab-e7.json` es una **fuente de eventos sintéticos** (seis eventos que
reproducen la topología `10.203.7.2 → 10.203.7.1`) para el motor de políticas y la consola: sirve
para simular y para los tutoriales. No es evidencia de enforcement real y no demuestra que una regla
esté aplicada. Para eso están `verify` (regla instalada, bloqueo y contadores sobre kernel real) y
`scripts/lab_demo.py run` (aplicación, bloqueo y rollback completos).

## 9. Conectividad del namespace

El laboratorio tiene **salida a Internet** (D-085). Dentro del namespace hay `lo`, `veth-n-e7`
(10.203.7.2/30), ruta por defecto por `10.203.7.1`, `resolv.conf` propio e ICMP sin privilegios para
el gid del agente; en el host, `veth-h-e7` (10.203.7.1/30), `ip_forward=1` y la tabla propia
`inet aigate_e7` (NAT en `postrouting` para `10.203.7.2`, y `forward` que rechaza destinos privados).

| Qué | Cómo queda |
|---|---|
| DNS | Resolutor del perímetro en `10.203.7.1:53` (`aigate.enforcement.dnsguard`, raíz, lado host del veth): reenvía y responde `NXDOMAIN` a los nombres bloqueados por la revisión efectiva. El namespace no usa resolutores externos y `aigate_policy` descarta `53`/`853` hacia cualquier otro destino (D-087) |
| `ping` | Funciona como el usuario del agente, sin privilegios: `net.ipv4.ping_group_range` del namespace cubre su gid |
| `curl`/`pip`/clientes de IA | Salen a Internet con NAT; un cliente real **ya puede** intentar hablar con su proveedor |
| LAN del host y servicios internos | **No** se reenvían: 10/8, 172.16/12, 192.168/16, 127/8 y 169.254/16 se rechazan en `forward` |
| Sockets raw (`tcpdump`, `nmap -sS`) | No: el agente no recibe capacidades. Se usan desde el host, no dentro del perímetro |
| Filtrado | El tráfico nuevo que sale por `veth-n-e7` (Internet incluido) cruza `inet aigate_policy`: se bloquea lo que dice la política, no «todo» |

`status`, `shell` y `verify` informan el estado real del egreso (`INTERNET`, o `WARNING` con la
pieza que falta: ruta, forwarding, NAT o DNS). `down` revierte tabla, `ip_forward`,
`/etc/netns/aigate-e7` y el estado host-side; el valor previo de `ip_forward` se guarda en
`/run/aigate-e7/ip_forward.prev` y se restaura. `scripts/lab_setup.sh status` informa además del
resolutor del perímetro (pid y número de nombres bloqueados); su diario es `/run/aigate-e7/dns.log`.

## 10. Limitaciones reales

- **No hay aislamiento frente a un agente con la autoridad del operador** (P-41 sigue fuera de
  alcance). La shell comparte identidad con el operador: un agente lanzado ahí puede hacer lo mismo
  que él.
- El perímetro es del **namespace**, no del proceso: cualquier proceso del namespace (agente,
  descendientes, o un `bash` de mantenimiento) queda sujeto al mismo filtro.
- Con egreso (D-085), el agente **puede** alcanzar Internet: la única barrera es la política. Si no
  hay regla que bloquee un destino, ese destino es alcanzable. La LAN del host queda fuera de
  alcance por la regla de `forward`, no por aislamiento del namespace.
- cgroups v2 da **identidad** del grupo de procesos; no atribuye conexiones ni permite reglas por
  proceso (D-063).
- **El bloqueo por nombre es de resolución, no de conexión** (D-087): se corta el nombre en el
  resolutor del perímetro, así que una IP literal, `curl --resolve`, DoH contra una IP fija o un DNS
  ya cacheado antes de aplicar siguen funcionando. Lo que se bloquea no genera flujo en el kernel:
  queda en `/run/aigate-e7/dns.log`. Cerrar esos caminos exige inspección SNI (eBPF/NFQUEUE, v2 por
  D-066) o egreso por lista blanca de nombres resueltos; ver `docs/POLICY.md` §5.1.
- El helper verifica **reglas**, no conexiones (`connection_verified` siempre `false`): «bloqueo
  verificado» exige sondas con timeout, contador creciente y control externo conectado.
- `down` retira el helper. Mientras está detenido, el laboratorio puede recrearse, pero las reglas y
  la consola no existen hasta el siguiente `up`.
- `update` requiere terminal para la autorización administrativa y un checkout ordinario limpio.
- Los procesos no sobreviven a un reinicio: no hay unidad de servicio, y no se introduce una.
- El modo `MONITOR`/`SIMULATE` de la consola no aplica nada; lo que se aplique, se aplica desde la
  consola o con `scripts/lab_demo.py run`, nunca desde el orquestador.

## 11. Operaciones internas (desarrollo y depuración)

No forman parte de la operativa habitual; el operador no las necesita.

```bash
bash scripts/linux-launcher.sh                 # consola de desarrollo como usuario, sin privilegios
bash scripts/linux-launcher.sh --prepare       # todo lo anterior sin arrancar (lo usa el orquestador)
make check                             # ruff + formato + pytest
make bundle                            # compila el artefacto del frontend (Node, solo construir)
make bundle-check                      # integridad y vigencia del artefacto: 0/3/4/5
sudo scripts/enforcer_install.sh check --user kali     # huellas y regla de sudoers
sudo scripts/lab_setup.sh status --user kali           # namespace, procesos y tabla ajena
.venv/bin/python scripts/lab_demo.py preflight         # el helper responde y es la versión del checkout
.venv/bin/python scripts/lab_demo.py verify --out /tmp/v.json
.venv/bin/python scripts/lab_demo.py run --out /tmp/e7.json   # aplicación, bloqueo y rollback
unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough --out /tmp/u.json
```

## 12. Modificaciones de decisiones arquitectónicas anteriores

Esta entrega cambia la interfaz operativa del producto; lo que sigue queda registrado en
`docs/DECISIONS.md` (D-081…D-084) y sustituye a lo que resulte incompatible:

| Decisión anterior | Lo que decía | Cómo queda |
|---|---|---|
| **D-065** (instalador de un comando, sin privilegios) | El instalador público era uno solo, como usuario ordinario, y la preparación privilegiada del laboratorio era un paso administrativo **separado** | Se mantiene la separación **interna** de responsabilidades y la prohibición de ejecutar la consola como root, pero el ciclo de vida lo coordina un único punto de entrada **administrativo**: `linux-aigate.sh`. `scripts/linux-launcher.sh` pasa a ser su mecanismo interno y la vía de desarrollo |
| **Contrato de E10** («un comando publicado: `bash scripts/linux-launcher.sh`; no crear otro instalador») | Un único comando público, sin sudo | `linux-aigate.sh` es ahora la interfaz pública de operación (con sudo); `scripts/linux-launcher.sh` sigue existiendo, sin duplicar lógica, como su paso interno de preparación y como consola de desarrollo |
| **D-047** (instalar y actualizar solo desde un clon revisado de root bajo `/opt`, procedimiento manual) | Procedimiento manual documentado en `docs/HANDOFF.md` | La frontera de confianza se **conserva y se automatiza**: origen constante, revisión resuelta una vez, verificación de propiedad/permisos/`HEAD`/sintaxis, staging, activación por puntero, autorización administrativa en la misma invocación y vuelta atrás. El procedimiento manual sigue siendo válido como recuperación |
| **D-051** (laboratorio sin NAT ni forwarding) | Sin egreso | Se mantiene y se **documenta y comprueba** en `shell`/`status`/`verify`: ejecutar un cliente de IA no demuestra conectividad con su proveedor |
| **P-41** (separar la autoridad del operador y la del agente) | Pendiente y fuera de alcance | Sin cambios: no se afirma aislamiento frente a un agente que comparte la identidad del operador, y esta entrega no lo resuelve |

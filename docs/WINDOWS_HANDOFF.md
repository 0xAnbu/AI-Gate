# AIGate — Portabilidad a Windows: handoff

Estado: **primera implementación completa, sin validar en Windows real**. Todo el desarrollo se
hizo desde Linux; no hay ninguna VM, WSL, Docker ni máquina Windows disponible. Este documento es
el punto de reanudación: arquitectura, decisiones, comandos, qué está implementado y qué falta por
acreditar.

- Rama: `feature/windows-portability` (base `e14ac1b`, `entrega-9-validacion-demo`).
- Commits: `5821ce0` (código y pruebas), `96b7143` (documentación).
- Pull request: [#10](https://github.com/0xAnbu/AI-Gate/pull/10) (abierto, sin merge).
- Objetivo de la plataforma: **Windows 11 x86-64**, Python ≥ 3.14, solo biblioteca estándar para
  las capas del sistema (sin dependencias nuevas).

Estados usados en todo el documento:

| Estado | Significado |
|---|---|
| `IMPLEMENTED` | Código escrito e integrado con el núcleo compartido. |
| `TESTED` | Comportamiento probado **en el entorno indicado** (Linux con dobles, o kernel real Linux). |
| `UNVERIFIED` | Implementado pero pendiente de la primera prueba en Windows real. |
| `BLOCKED` | No se pudo completar; se explica por qué. |

## 1. Arquitectura implementada

El núcleo (política, ML, captura procesada, consola, persistencia) es **el mismo** en las dos
plataformas. Solo se sustituyen los componentes que dependen del sistema operativo, a través de dos
contratos:

1. `aigate.platform` — primitivas del sistema (plataforma, capacidades, bloqueos de fichero,
   `fsync` de directorio, instante de creación de un proceso, elevación, confianza en un fichero).
2. `aigate.enforcement.engine` — contrato del motor de enforcement (`Engine`), con dos
   implementaciones: `NftEngine` (nftables) y `WfpEngine` (Windows Filtering Platform).

| Responsabilidad | Linux | Windows | Selección |
|---|---|---|---|
| Agrupación de procesos | cgroup v2 (`systemd-run --user --scope`) | Job Objects | `aigate.execution` |
| Identificación de procesos | `/proc` (pid + `starttime`) | pid + `FILETIME` de creación + job + SID | `aigate.execution` |
| Ámbito de filtrado | network namespace | identidad de seguridad dedicada (SID) | `aigate.enforcement.engine` |
| Observación de conexiones | `/proc` | tabla de conexiones (`GetExtendedTcpTable`) + ETW | `aigate.capture.winobs` |
| Captura | tcpdump/tshark | Pktmon → PCAP → Zeek | `aigate.capture.wincapture` |
| Procesamiento | Zeek | Zeek offline; alternativa PCAP→`conn.log` | `aigate.capture.pcap2conn` |
| Enforcement | nftables | WFP (Fwpuclnt) | `WfpEngine` / `NftEngine` |
| Operaciones privilegiadas | helper con `sudo` (stdin/stdout JSON) | helper por Named Pipe | `helper.Enforcer` común |
| Instalación | `scripts/linux-launcher.sh` | `windows-launcher.ps1` (+ `scripts/windows/*.ps1`) |
| Consola | motor heredado | servidor único (API + SPA) | misma |

Criterio de diseño: **un solo núcleo de estado** (`aigate.enforcement.helper.Enforcer`: token
`{epoch, generation, revision, digest}`, idempotencia por `request_id`, reconciliación tras fallo,
propiedad del estado en el kernel) y motores intercambiables que solo saben leer/aplicar/verificar
el plan. Así, aplicar, revertir y verificar en Windows reutilizan la misma lógica que ya valida
Linux contra nftables real.

### Mapa de módulos nuevos

| Módulo | Contenido |
|---|---|
| `src/aigate/platform/__init__.py` | Selección por plataforma, `capabilities()`, `run_dir()`, `sandboxed()`, `elevated()`, `process_start_time()`, `process_image()`, `fsync_dir()`, `trust_problem()`. |
| `src/aigate/platform/locks.py` | Bloqueo exclusivo de ficheros (`fcntl.flock` / `msvcrt.locking`) con `lock`/`try_lock`/`unlock`/`exclusive`. |
| `src/aigate/platform/winproc.py` | Procesos, tokens, SID y ACL por `ctypes` (solo Windows). |
| `src/aigate/platform/winjob.py` | Job Objects, lanzamiento suspendido y lanzamiento bajo identidad dedicada. |
| `src/aigate/enforcement/engine.py` | Contrato `Engine`, `Pin`, `Scope`, `BackendError`, `select(config)`; formas neutras reutilizadas de `nft.py`. |
| `src/aigate/enforcement/engine_nft.py` | `NftEngine`: el motor de Linux, extraído del helper. |
| `src/aigate/enforcement/wfp.py` | `WfpEngine`: provider/sublayer/filtros WFP, transacciones, verificación, huella del estado ajeno. |
| `src/aigate/enforcement/winpipe.py` | Named Pipe: servidor con DACL explícita, identidad del cliente, `PipeTransport`. |
| `src/aigate/enforcement/winhelper.py` | Entry point del helper privilegiado Windows. |
| `src/aigate/execution/winidentity.py` | Registro de identidad de ejecución Windows (job + pid + instante + SID) con `verify`/`summarize`. |
| `src/aigate/capture/winobs.py` | Observación de conexiones y correlación con procesos; importación de ETW. |
| `src/aigate/capture/wincapture.py` | Captura Pktmon, conversión a PCAP y procesamiento Zeek offline. |
| `src/aigate/capture/pcap2conn.py` | Alternativa PCAP→`conn.log` con la semántica de Zeek cuando Zeek no está. |
| `windows-launcher.ps1` | Comando único en la raíz: instala lo que falte y arranca la consola (delega en `install.ps1`, `lab.ps1` y `run.ps1`). |
| `scripts/windows/*.ps1` | Instalación, arranque, helper, laboratorio, desinstalación y smoke test. |

## 2. Decisiones técnicas

1. **Un contrato de motor, no dos implementaciones del estado.** `Enforcer` no sabe qué backend
   hay detrás: recibe entradas tipadas (`Entry`), pide `table`/`verify`/`check`/`install`/
   `ruleset_digest` y compara con la misma lógica. `engine.select(config)` decide por plataforma.
2. **`TableState`/`Header`/`Entry` se reutilizan de `nft.py`.** Son formas de datos (plan y estado
   observado), no nftables; el motor Windows devuelve las mismas para que la consola no cambie.
3. **El ámbito vinculado es una cadena opaca** (`binding.netns_id`): inodo del namespace en Linux,
   `sid:<SID>` en Windows. El estado persistido (formato 2) y su migración no cambian.
4. **Identidad de ejecución = pid + instante de creación** en las dos plataformas, más job y SID en
   Windows. Evita la reutilización de pid sin necesidad de privilegios.
5. **WFP con identidad dedicada, no por Job Object.** WFP no filtra por Job Object; el ámbito es el
   SID de una cuenta local dedicada (`aigate-agent`) en la que se lanzan los agentes. Agrupación
   (Job Objects) e identidad de enforcement (SID) se mantienen separadas a propósito.
6. **Whitelist = permitir dentro de nuestro sublayer.** Las entradas `accept` se instalan como
   `FWP_ACTION_PERMIT` con `FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT` y peso mayor que nuestros
   bloqueos: anulan **solo** los bloqueos de AIGate, nunca protecciones de terceros.
7. **Observación por tabla de conexiones + ETW, no consumidor ETW nativo.** Un consumidor ETW en
   tiempo real exige un componente nativo; la tabla de conexiones (`GetExtendedTcpTable`) da
   proceso ↔ conexión de forma nativa, sin privilegios y sin driver, y el ETW se importa como
   evidencia complementaria (script `etw_collect.ps1`). Lo que no se puede atribuir queda
   **desconocido**, nunca inventado.
8. **Pktmon como captura.** `pktmon` es nativo, no requiere driver propio y convierte a PCAP con
   `pktmon etl2pcap`; el procesamiento es el mismo Zeek offline. Si Zeek no está disponible,
   `pcap2conn` genera un `conn.log` que el parser existente (`aigate.features.zeek`) lee igual.
9. **Helper por Named Pipe con ACL explícita.** El pipe concede solo a Administradores, SYSTEM y el
   SID autorizado; además se vuelve a comprobar el SID del cliente. La consola sigue sin
   privilegios. No hay ejecución de comandos ni argumentos libres.
10. **Bloqueos de fichero portables** (`fcntl`/`msvcrt`) en una sola implementación: almacén de
    políticas, diario de operaciones y cerrojo del helper usan la misma primitiva.
11. **Sin drivers propios, sin dependencias nuevas, sin privilegios durante el desarrollo.**

## 3. Instalación y arranque (Windows)

Requisitos: Windows 11 x86-64, Python 3.14 en `PATH`, PowerShell 5.1 o 7.

Un solo comando, como usuario ordinario (equivalente a `scripts/linux-launcher.sh`): crea el
entorno Python si falta o está incompleto, prepara el demostrador si el almacén no tiene
revisiones y arranca la consola; si ya responde la de este checkout, no duplica.

```powershell
pwsh -File windows-launcher.ps1            # → http://127.0.0.1:8501
pwsh -File windows-launcher.ps1 -Port 8502 -NoDemo
pwsh -File windows-launcher.ps1 -WhatIf    # enseña lo que haría
```

Los pasos, por separado:

```powershell
pwsh -File scripts\windows\install.ps1   # entorno + dependencias
pwsh -File scripts\windows\lab.ps1       # almacén de demo y fixtures
pwsh -File scripts\windows\run.ps1       # consola
```

Componentes de sistema (requieren Administrador; **no** se ejecutan durante el desarrollo):

```powershell
# helper privilegiado + cuenta dedicada + tarea de arranque + enforcer.json
pwsh -File scripts\windows\install-helper.ps1

# comprobaciones de humo sin privilegios
pwsh -File scripts\windows\smoke-test.ps1

# retirada de todo lo propio
pwsh -File scripts\windows\uninstall.ps1
```

## 4. Componentes implementados

| Componente | Estado | Prueba |
|---|---|---|
| `aigate.platform` (capacidades, rutas, confianza, bloqueos) | `IMPLEMENTED` · `TESTED` (Linux) | `tests/unit/test_platform_windows.py`, `test_enforcement_engine.py` |
| Contrato `Engine` + `NftEngine` | `IMPLEMENTED` · `TESTED` (Linux, kernel real en netns) | `test_enforcement_contract.py`, `test_enforcement_userns.py`, `test_enforcement_engine.py` |
| `Enforcer` común (estado, idempotencia, reconciliación) | `IMPLEMENTED` · `TESTED` (Linux) | `test_enforcement_contract.py`, `test_enforcement_userns.py` |
| `WfpEngine` | `IMPLEMENTED` · `TESTED` con doble · `UNVERIFIED` en Windows | `test_enforcement_wfp.py` |
| Job Objects + identidad de ejecución | `IMPLEMENTED` · `TESTED` con doble · `UNVERIFIED` en Windows | `test_execution_windows.py` |
| Observación + captura Windows | `IMPLEMENTED` · `pcap2conn`/ETW `TESTED` en Linux · `UNVERIFIED` en Windows | `test_capture_windows.py` |
| Helper por Named Pipe | `IMPLEMENTED` · `TESTED` con doble · `UNVERIFIED` en Windows | `test_enforcement_winhelper.py` |
| Consola, persistencia y scripts PowerShell | `IMPLEMENTED` · `TESTED` en Linux · `UNVERIFIED` en Windows | `test_dashboard_services.py`, `test_policy_store.py`, `test_platform_windows.py` |
| Motor de políticas, ML, features, captura procesada | `IMPLEMENTED` · `TESTED` (Linux, sin cambios) | suite existente |

### 4.1. Detalle por slice

**Motor WFP** (`wfp.py`) — `IMPLEMENTED`, `TESTED` con doble en memoria (25 pruebas),
`UNVERIFIED` en Windows. Provider y sublayer propios (claves `uuid5` derivadas del nombre del
sublayer), sesión **dinámica** (si el proceso termina, el kernel retira sus objetos: no queda
enforcement huérfano), transacciones `FwpmTransactionBegin/Commit/Abort` para `check` (aborta
siempre) e `install` (borra lo propio y añade lo nuevo en una sola transacción; cualquier fallo
aborta y sale como `BackendError`). Condiciones por `ALE_USER_ID` (SID del ámbito),
`IP_REMOTE_ADDRESS` (red/CIDR v4 y v6), `IP_PROTOCOL` y `IP_REMOTE_PORT`, en
`ALE_AUTH_CONNECT_V4/_V6`; entradas `drop` → `BLOCK`, entradas `accept` → `PERMIT` con
`FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT` y banda de peso superior. Producto cartesiano
familia×red×protocolo×puerto con techo `MAX_FILTERS` (rechazo explícito con `rule_id`): un
selector no representable nunca se amplía. La cabecera de propiedad se guarda en el
`providerData` del sublayer y los comentarios de filtro son `aigate:rule=<id>#<i>`, de modo que
`verify` compara lo mismo que compara nftables. `pin` rechaza SIDs de host (SYSTEM,
Administradores, Servicio local/red, Everyone, usuarios autenticados, Usuarios) y la propia
identidad autorizada del helper: el ámbito tiene que ser una identidad dedicada.

**Identidad de ejecución (Job Objects)** (`platform/winjob.py`, `execution/winidentity.py`) —
`IMPLEMENTED`, `TESTED` en Linux con adaptador falso (24 pruebas), `UNVERIFIED` en Windows.
`create_job`/`open_job`/`assign`/`members`/`contains`/`terminate`/`close` con
`KILL_ON_JOB_CLOSE` y restricciones de interfaz; `launch(argv, job)` crea el proceso
`CREATE_SUSPENDED`, lo asigna al job y reanuda el hilo, devolviendo `{pid, creation_time}`, y
retira el job si algo falla antes de observar; `launch_as(account, password, argv, job)` usa
`LogonUser` + `CreateProcessAsUserW` (token primario, sin depender del servicio *Secondary
Logon*; lo invoca el lanzador privilegiado). `winidentity` expone el mismo contrato que
`identity.py` (`build_record`/`load_record`/`save_record`/`verify`/`summarize`/`members_of`) con
`format`, `execution_id`, `agent`, `command`, `job`, `sid`, `pid`, `starttime`, `members` y
`limitations`, y `verify` observa **ahora**: job inexistente → `UNAVAILABLE`; pid reutilizado,
fuera del job o SID distinto → `STALE`; muerto → `NOT_RUNNING`; correcto → `ACTIVE`. Sin Windows
devuelve `UNAVAILABLE` razonado, nunca `ImportError`. `python -m aigate.execution` elige backend
por plataforma y añade `backend` a todas sus salidas; en Linux el comportamiento es idéntico más
esa clave.

**Consola, persistencia e instalación** (`dashboard/services.py`, `operations.py`, `__main__.py`,
`app.py`, `rules.py`, `policy/store.py`, `models/inference.py`, `scripts/windows/*.ps1`,
`.github/workflows/tests.yml`) — `IMPLEMENTED`, `TESTED` en Linux (35 pruebas nuevas de plataforma;
el resto de la suite de consola sigue en verde). `fcntl` desaparece del almacén de políticas y del
diario de operaciones (bloqueo portable de `aigate.platform`), el `fsync` de directorio pasa a
`platform.fsync_dir`, el arranque usa `platform.sandboxed()`/`platform.elevated()` y el directorio
de ejecución `platform.run_dir()`. Hay un transporte nuevo `pipe` (`AIGATE_ENFORCER_TRANSPORT=pipe`,
alias corto `AIGATE_TRANSPORT` que fija `run.ps1`) que usa `client.build_default_transport()` con el
`pipe_name` del `enforcer.json`; `sudo` y `userns-lab` se comportan igual que antes. La evidencia del
ámbito se lee como `scope_id`/`host_scope_id` y la UI etiqueta «Namespace» o «Identidad (SID)» según
el backend; la barra lateral muestra una tarjeta **Backend activo** con plataforma, transporte,
ejecución, enforcement y ámbito (`platform.capabilities()`). `models/inference.py` valida la
confianza del bundle con `platform.trust_problem(privileged=False)`.

Seis scripts PowerShell con `CmdletBinding(SupportsShouldProcess)` y `-WhatIf`: `install.ps1`
(entorno y dependencias), `run.ps1` (consola en loopback con `AIGATE_TRANSPORT=pipe`), `lab.ps1`
(datos de demo y fixtures), `install-helper.ps1` y `uninstall.ps1` (`#Requires -RunAsAdministrator`;
cuenta local `aigate-agent`, contraseña aleatoria en fichero con ACL restringida, `enforcer.json`
formato 1 con `authorized_sid`/`state_dir`/`pipe_name`/`agents.lab-agent.scope_sid`, ACL verificada
por SID y tarea de arranque de `python -m aigate.enforcement.winhelper`), y `smoke-test.ps1` (sin
privilegios: importaciones, `platform.capabilities()`, `pytest tests/unit -q`, `--help` de la
consola). El CI pasa a matriz `ubuntu-latest` + `windows-latest` con Python 3.14, `ruff check`,
`ruff format --check` y `pytest`.

**Núcleo del motor** (`engine.py`, `engine_nft.py`, `helper.py`) — `IMPLEMENTED` y `TESTED`
contra kernel real: el `Enforcer` perdió toda dependencia de nftables/namespaces (ahora los
resuelve el motor), conserva estado, token ABA, idempotencia, reconciliación y las seis
operaciones, y sus pruebas de userns (aplicar, revertir, recuperar, reasignar ámbito, tabla
ajena intacta) siguen en verde.

**Helper privilegiado por Named Pipe** (`winpipe.py`, `winhelper.py`) — `IMPLEMENTED`, `TESTED` con
adaptador falso (28 pruebas). Servidor con `PIPE_REJECT_REMOTE_CLIENTS`, una instancia por conexión,
DACL protegida `D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;<SID autorizado>)` —sin `Everyone` ni usuarios
autenticados—, protocolo de una petición JSON terminada en `\n` y respuesta JSON con `MAX_REQUEST`
como tope. El SID del cliente se obtiene con `GetNamedPipeClientProcessId` + token del proceso y se
recomprueba **antes de leer la petición**: la ACL autoriza, la comprobación atribuye. `PipeTransport`
traduce los errores del API a `helper_missing`, `access_denied`, `transport_timeout` (resultado
desconocido: reenviar la misma petición) e `invalid_response`; `client.build_default_transport()`
elige `PipeTransport` en Windows y `SudoTransport` en Linux. `winhelper.main` exige elevación, valida
confianza de configuración, estado y módulos (`trust_problem(privileged=True)`) y sirve el mismo
`Enforcer` con `engine.select(config)`.

**Observación y captura** (`winobs.py`, `wincapture.py`, `pcap2conn.py`, `etw_collect.ps1`) —
`IMPLEMENTED`; `pcap2conn` y la normalización del CSV de ETW `TESTED` en Linux (46 pruebas),
`pktmon`/ETW reales `UNVERIFIED`. `WinTables` lee `GetExtendedTcpTable`/`GetExtendedUdpTable` con
PID propietario (TCP y UDP, IPv4 e IPv6); `Observer` emite solo conexiones nuevas o cambios de
estado, descarta `LISTEN` y restos sin par, y deja `pid=None`/`image=None` cuando no hay atribución
—nunca la inventa—, con `execution_identity(event)` = `(pid, start_time)`. `Capture` ejecuta
`pktmon start --capture --pkt-size 0`, `pktmon stop`, `pktmon etl2pcap` y procesa con Zeek
(`cwd=logdir`) o, si no está, con `pcap2conn`, que acepta **PCAP clásico y PCAPNG** (bloques SHB,
IDB, EPB y SPB, big/little endian, `if_tsresol` e `if_tsoffset`, varias interfaces) porque
`pktmon etl2pcap` puede emitir pcapng en Windows 11, y genera un `conn.log` de 20 columnas que el
parser existente (`aigate.features.zeek`) y el pipeline de features aceptan. El script
`etw_collect.ps1` levanta la sesión ETW de `Microsoft-Windows-Kernel-Network` con `logman`, la
convierte con `tracerpt` a un CSV normalizado
(`ts,pid,proto,local_addr,local_port,remote_addr,remote_port,state`) que `parse_etw_csv` importa
descartando filas incompletas.

## 5. Pruebas ejecutadas

Todo con `.venv` (Python 3.14.8) en Linux:

| Comando | Resultado |
|---|---|
| `.venv/bin/python -m pytest -q` (suite completa) | **542 passed** (base antes de la rama: 377) |
| `.venv/bin/ruff check src tests scripts fixtures` | limpio |
| `.venv/bin/ruff format --check src tests scripts fixtures` | limpio |
| `tests/unit/test_enforcement_userns.py` (nftables real en netns de usuario) | 4 passed: aplicar, revertir, recuperar, reasignar ámbito, tabla ajena intacta |
| `tests/unit/test_enforcement_wfp.py` | 25 passed (doble en memoria con transacciones reales) |
| `tests/unit/test_enforcement_winhelper.py` | 28 passed (framing, DACL, SID, transporte, ida y vuelta de `status`) |
| `tests/unit/test_execution_windows.py` | 24 passed (job, lanzamiento, identidad, CLI) |
| `tests/unit/test_capture_windows.py` | 46 passed (PCAP, PCAPNG, Pktmon, ETW CSV, observación) |
| `tests/unit/test_platform_windows.py` | 35 passed (confianza, bloqueos, capacidades, los seis `.ps1` parseados con el parser real de `pwsh`) |
| `tests/unit/test_enforcement_engine.py` | 7 passed (selección por plataforma, config Windows, `pin` rechaza SID de host) |
| `python -m aigate.api --port 8599` + navegador | consola en `/api/v1/system/health` = `ok`, sin errores de consola, barra lateral con la tarjeta **Backend activo** (plataforma, transporte, ejecución, enforcement, ámbito) |
| CI `windows-latest` (GitHub Actions, Windows Server 2025, Python 3.14) | **476 passed, 26 skipped**, 0 fallos: `ruff check` y `ruff format --check` limpios |
| CI `ubuntu-latest` | 542 passed, `ruff check` y `ruff format --check` limpios |
| `python -m aigate.execution --help` / `show` | operativos; salida con `backend` |

Sí se ha ejecutado la suite completa en Windows real (runner `windows-latest` del CI): imports de
`ctypes`, `GetProcessTimes`, lectura de ACL con `GetNamedSecurityInfo`/`GetAce`, `CheckTokenMembership`,
bloqueos `msvcrt`, LockDir del motor heredado, CLI en consola cp1252, `pcap2conn` y los adaptadores. Lo que
**no** se ejecuta ni allí son las operaciones que exigen Administrador o un kernel concreto: instalar
filtros WFP, crear Job Objects, servir el Named Pipe y lanzar `pktmon`/ETW (las pruebas las cubren con
dobles). No hay VM, WSL, Docker ni host Windows propio; tampoco privilegios durante el desarrollo.

### 5.1. Lo que enseñó el runner `windows-latest`

El primer push ejecutó por primera vez el código en Windows real (GitHub Actions). Encontró cuatro
defectos que ninguna prueba con dobles podía ver, todos arreglados y con prueba:

1. `winproc.sid_to_string` envolvía un `c_void_p` en otro → `TypeError: cannot be converted to
   pointer` en **toda** comprobación de confianza (ACL del bundle, de la configuración y del estado).
2. `winproc._token_sid` leía el búfer de `TOKEN_USER` como si fuera un SID; ese búfer empieza con
   un puntero al SID → `WinError 1337`.
3. `ctypes.wintypes` no expone `SECURITY_ATTRIBUTES` ni `OVERLAPPED` en Python 3.14: el servidor y
   el transporte del Named Pipe fallaban al cargar la API. Ahora se declaran en `winpipe.py`.
4. Las CLI con salida JSON (`ensure_ascii=False`) abortaban con `UnicodeEncodeError` en consola
   cp1252 al imprimir un `→`: `platform.enable_utf8_stdio()` al arrancar cada una.

También aparecieron supuestos POSIX en las pruebas (bits del modo, `os.getuid()` en la rama POSIX
de `platform`, decodificación cp1252 del stdout de las CLI, cadenas con acentos). Todo corregido:
las pruebas piden UTF-8 explícito, la privacidad se comprueba con `platform.trust_problem` y los
laboratorios de Linux se declaran como tales. En Windows, los ficheros del `runner` pertenecen a
Administradores (propietario por defecto del token), así que la confianza sin privilegios acepta ese
propietario y sigue rechazando escritura de principios amplios.

## 6. Funcionalidades no validadas

Todo lo que exige Windows real sigue `UNVERIFIED`:

- creación y comportamiento de WFP (claves GUID de capa y condición, orden de bytes de
  `FWP_V4_ADDR_AND_MASK`, interacción real de `CLEAR_ACTION_RIGHT` con otros sublayers, límite de
  `providerData`, ausencia de contadores por filtro);
- Job Objects con procesos suspendidos, herencia de descendientes, derechos de `OpenProcess` y
  efecto real de las restricciones de interfaz;
- `LogonUser` + `CreateProcessAsUserW` bajo la cuenta dedicada (privilegios, tipo de logon, SID del
  hijo);
- `pktmon start/stop/etl2pcap` y el formato real que emite en Windows 11;
- sesión ETW de `Microsoft-Windows-Kernel-Network` y el CSV de `tracerpt`;
- ACL del Named Pipe, ACL del directorio de estado y `GetNamedPipeClientProcessId`;
- `New-LocalUser`, tarea programada y `enforcer.json` consumido por `winhelper` (los `.ps1` solo se
  han parseado, nunca ejecutado); el motor heredado ya no se ejecuta en el runner tras T17.

## 7. Problemas conocidos

1. **Las operaciones del kernel que exigen Administrador no se han ejecutado.** La suite pasa en
   Windows real, pero WFP, Job Objects, el Named Pipe y Pktmon se ejercitan con dobles con la misma
   interfaz: eso valida la lógica (transacciones, verificación, framing, bloqueos), no la llamada al
   kernel. Los `.ps1` de instalación solo se han parseado.
2. **`OpenProcessToken` sobre `PROCESS_QUERY_LIMITED_INFORMATION`.** `winproc.process_sid` abre el
   proceso con ese derecho; si alguna versión lo rechazara para tokens, hay que subir a
   `PROCESS_QUERY_INFORMATION` (una línea) y reevaluar los privilegios del lanzador.
3. **`pktmon etl2pcap` puede emitir pcapng.** `pcap2conn` acepta los dos formatos, así que la ruta
   sin Zeek funciona; el `Simple Packet Block` no lleva marca de tiempo y entra con `ts = 0`, que se
   declara en el propio `conn.log`.
4. **Zeek en Windows** no está instalado por AIGate: si falta, `Capture.process` usa `pcap2conn`. La
   ruta con Zeek real queda por validar (compilación oficial/Npcap).
5. **La observación por tabla de conexiones es un muestreo**, no un flujo de eventos: conexiones más
   cortas que el intervalo pueden no verse. El ETW complementa, pero no sustituye a un consumidor en
   tiempo real (reservado para AIGate v2).
6. **WFP no expone contadores por filtro**: `TableState.counters()` devuelve `packets`/`bytes` a
   `None` en Windows, y la consola lo muestra vacío en vez de inventarlo.
7. **El bloqueo portable de Windows** (`msvcrt.locking`) bloquea un byte desde el inicio del fichero:
   es exclusivo entre procesos, pero no ofrece bloqueos compartidos. Los tres consumidores solo
   necesitan exclusivo.
8. **`binding.netns_id` conserva el nombre de Linux** aunque en Windows guarde `sid:<SID>`: se
   mantuvo para no invalidar el estado persistido ni su migración (D-074).
9. **`winhelper` no está registrado como servicio SCM**: se arranca con una tarea programada creada
   por `install-helper.ps1`. Un servicio real exige `pywin32` o código propio, y se descartó por la
   restricción de no añadir dependencias.
10. **Las lecturas del almacén de políticas toman bloqueo exclusivo** (antes compartido): `msvcrt` no
    ofrece bloqueos compartidos y no se quiso mantener dos caminos. Las operaciones son cortas y la
    suite de concurrencia de E6 sigue en verde, pero dos lectores ya no avanzan en paralelo.
11. **Supuestos POSIX en las pruebas.** El primer run del CI en `windows-latest` falló al importar
    dos módulos que simulan el ámbito con ficheros nsfs de `/proc` y con uids
    (`test_enforcement_contract.py`, `test_execution_identity.py`) y al comprobar privacidad por
    bits del modo (`test_dashboard_operations.py`, `test_execution_windows.py`). Ya está corregido:
    los dos primeros se declaran laboratorio de Linux con `pytest.skip(allow_module_level=True)`, y
    la privacidad se comprueba con `platform.trust_problem` (bits en Linux, ACL en Windows).

## 8. Primera prueba real en Windows

Orden recomendado, cada paso con su comprobación:

1. `python --version` → 3.14; `pwsh -File scripts\windows\install.ps1`.
2. `pwsh -File scripts\windows\smoke-test.ps1` → importaciones, `platform.capabilities()` y
   `pytest tests/unit -q` en verde.
3. `pwsh -File scripts\windows\lab.ps1` y `run.ps1` → consola en `http://127.0.0.1:8501` con
   tráfico de demo (`MONITOR`/`SIMULATE` funcionan sin privilegios).
4. Como Administrador: `install-helper.ps1`. Verificar cuenta `aigate-agent`, `enforcer.json`,
   ACL del pipe y tarea de arranque.
5. Lanzar un agente bajo el ámbito (`python -m aigate.execution ...`) y comprobar
   `python -m aigate.execution verify`.
6. `status` desde la consola: `backend: wfp`, `scope_kind: sid`, `kernel_consistent`.
7. `preview` → `apply` con una regla de laboratorio → comprobar bloqueo real de una conexión
   desde el agente y que el resto del host no se ve afectado (`ruleset_digest` ajeno igual antes
   y después).
8. `rollback` y `cleanup` → `kernel.exists = false` y sin filtros propios en el sublayer.
9. Captura: `wincapture` con `pktmon` en una sesión de laboratorio y procesamiento Zeek;
   si Zeek no está, comprobar el `conn.log` de `pcap2conn`.

## 9. Estado final

| Área | Estado |
|---|---|
| Núcleo compartido (política, ML, features, consola) | `IMPLEMENTED`, `TESTED` en Linux; sin cambios de semántica |
| Contrato de motor + motor nftables | `IMPLEMENTED`, `TESTED` con kernel real |
| Motor WFP | `IMPLEMENTED`, `TESTED` con doble · `UNVERIFIED` en Windows |
| Identificación de agentes (Job Objects) | `IMPLEMENTED`, `TESTED` con doble · `UNVERIFIED` en Windows |
| Observación y captura (tabla de conexiones, ETW, Pktmon, PCAP/PCAPNG) | `IMPLEMENTED`; conversores `TESTED` en Linux · `UNVERIFIED` en Windows |
| Helper privilegiado por Named Pipe | `IMPLEMENTED`, `TESTED` con doble · `UNVERIFIED` en Windows |
| Consola, persistencia, bloqueos | `IMPLEMENTED`, `TESTED` en Linux |
| Instalación y arranque PowerShell | `IMPLEMENTED`; solo parseados · `UNVERIFIED` en Windows |
| CI Linux + Windows | `IMPLEMENTED` y **en verde en los dos runners** (`ubuntu-latest` 542 passed; `windows-latest` 476 passed, 26 skipped) |

Nada está `BLOCKED`: la suite pasa en Windows real y lo que falta no es código, es la primera
ejecución **funcional** (instalar WFP de verdad, crear jobs, servir el pipe, capturar con Pktmon). La selección de
backend es automática en las dos plataformas (`aigate.platform`, `engine.select`,
`aigate.execution.identity_backend`, `client.build_default_transport`), la consola usa el backend
correspondiente y muestra cuál es, y las limitaciones conocidas están en §7.

Suite completa en Linux al cerrar la rama: **542 passed**, `ruff check` y `ruff format --check`
limpios.

# AIGate — AI-Aware Network Security Gateway

AIGate es una prueba de concepto de seguridad de red para Linux que combina análisis de tráfico, extracción de características, Machine Learning supervisado y un motor de políticas para identificar y controlar tráfico asociado a aplicaciones y agentes de IA.

No es un detector universal de tráfico generado por IA. Es un gateway experimental que separa evidencias deterministas (destinos, SNI, DNS, puertos y reglas) de la clasificación estadística, y que solo bloquea cuando existe una regla explícita.

## Estado actual

| Aspecto | Hoy |
|---|---|
| Interfaz | **una**: consola React/TypeScript servida por `python -m aigate.api` (API `/api/v1/**` + SPA compilada, mismo origen y puerto `http://127.0.0.1:8501`) |
| Migración | controlada y **cerrada**, con paridad acreditada: 68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED ([informe final](docs/refactor/FINAL_REPORT.md), [matriz](docs/refactor/MIGRATION_MATRIX.md)) |
| Pipeline | captura Zeek → features (`make features`) → modelo Random Forest (`make train`) → motor de políticas MONITOR/SIMULATE → plan de traducibilidad → nftables en laboratorio |
| Acreditado | enforcement real en el laboratorio userns sin sudo (20 comprobaciones), 87 de 88 pasos de tutorial en Chromium real e identidad de ejecución por cgroups v2 en el laboratorio |
| Pendiente | launcher Windows real (F40), Windows/WFP (Q08), corpus de laboratorio y bundle del clasificador ML privados (X02/X03), helper root por `sudo`/`sudoers` y `systemd-run` real |

El diseño y la puesta en marcha del proyecto —entorno y estructura, entorno reproducible, corpus de
laboratorio, artefacto de features, clasificador ML, motor de políticas, laboratorio de red, consola
web y demo de extremo a extremo— siguen documentados en [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md)
y [`docs/HANDOFF.md`](docs/HANDOFF.md); la consola heredada se retiró en la migración al cliente React.

**Alcance:** administración local por operador confiable. No hay aislamiento frente a un agente que
comparta las capacidades del operador; loopback, CORS y XSRF no son autenticación. La identidad
«Abrigo burdeos» se aprobó para uso local, no para redistribuir texturas ni sus derivados (D-059).

La documentación detallada del estado está en [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) y [`docs/HANDOFF.md`](docs/HANDOFF.md).

## Objetivo

AIGate pretende responder a una pregunta acotada: ¿puede un gateway Linux combinar metadatos de red y un clasificador supervisado para señalar tráfico asociado a agentes de IA, distinguiéndolo de la automatización convencional, y aplicar después una política de seguridad explicable?

El MVP previsto cubre:

- Captura PCAP/PCAPNG y simulación de tráfico en vivo desde un PCAP.
- Análisis con Zeek de flujos TCP/UDP y metadatos DNS, HTTP y TLS.
- Extracción de características estadísticas de flujo y de ventanas temporales.
- Clasificación con Random Forest y baseline de Logistic Regression.
- Motor de políticas independiente del modelo, con whitelist, blacklist, umbrales y acciones `ALLOW`, `ALERT`, `BLOCK` y `REVIEW`.
- Aplicación de decisiones mediante nftables en un laboratorio aislado con network namespaces.
- Consola web React/TypeScript (API versionada + SPA compilada en un solo proceso).

## Clases de tráfico

| Etiqueta | Significado |
|---|---|
| `AI_SERVICE_TRAFFIC` | Tráfico dirigido a servicios de IA conocidos, identificado preferentemente por reglas deterministas. |
| `AGENT_ASSOCIATED_TRAFFIC` | Tráfico observado durante la ejecución de un agente: llamadas al proveedor, herramientas invocadas, descargas, repositorios, etc. |
| `AUTOMATION_NON_AI` | Automatización convencional: Nmap, curl, scripts, Python Requests, Burp, sqlmap, tareas programadas. |
| `HUMAN_REFERENCE` | Tráfico de referencia generado en escenarios controlados de interacción humana. |
| `UNKNOWN` | Tráfico sin evidencia suficiente. |

La distinción es deliberadamente estricta: que un destino sea un servicio de IA no demuestra que la conexión haya sido iniciada por un agente, y que el tráfico sea rápido o repetitivo no demuestra que sea de IA.

## Arquitectura

```text
AGENTE / HUMANO / AUTOMATIZACIÓN
              |
              v
       TRÁFICO DE RED
              |
              v
            PCAP
              |
              v
            ZEEK  ---> conn.log / dns.log / http.log / ssl.log
              |
              v
     EXTRACCIÓN DE FEATURES
              |
              v
       RANDOM FOREST / LR
              |
              v
       MOTOR DE DETECCIÓN
              |
              v
        MOTOR DE POLÍTICAS  <--- whitelist / blacklist / reglas YAML
              |
              v
      ALLOW / ALERT / BLOCK / REVIEW
              |
              v
           NFTABLES
              |
              v
      FILTRADO EN EL LABORATORIO
              |
              v
         MONITORIZACIÓN
```

Invariante de diseño: el modelo **no** ejecuta acciones. La política decide; el módulo de enforcement aplica; la monitorización solo lee resultados.

## Stack

| Tecnología | Version | Uso en AIGate |
|---|---|---|
| Kali Linux Rolling | 2026.3 |
| Kernel | 7.1.5+kali-amd64 |
| Python | 3.14.8 | Desarrollo y ejecución del pipeline. |
| Zeek | 9.0.1 | Analizador principal de tráfico; genera registros estructurados. |
| tcpdump | 4.99.6 | Captura de laboratorio. |
| tshark/Wireshark | 4.6.6 | Inspección y validación de capturas. |
| pandas | 3.1.1 | Procesamiento y cálculo. |
| NumPy | 2.5.4 | Procesamiento y cálculo. |
| scikit-learn | 1.9.1 | Random Forest, Logistic Regression y métricas. |
| joblib | 1.6.0 | Serialización de modelos. |
| PyYAML | 6.0.3 | Configuración y políticas. |
| nftables | 1.1.7 | Aplicación de reglas de filtrado. |
| iproute2 | 7.2.0 | Network namespaces, veth y diagnóstico. |
| pytest | 9.2.0 | Tests. |
| Ruff | 0.17.5 | Linting y formato. |
| pre-commit | 4.7.0 | Hooks de Git configurados e instalados. |
| GitHub Actions | - | CI en `.github/workflows/tests.yml`: 8 jobs, ubuntu + windows y E2E con Chromium real (run 48400374829 en `8e737ef`). |

Zeek procede del repositorio oficial de paquetes de Zeek (`security:/zeek/Debian_Testing`), no del paquete `5.1.1-0kali3` de Kali, que presentaba incompatibilidad con la versión de glibc del sistema. El detalle está en [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Estructura del repositorio

```text
aigate/
├── config/                 # configuración YAML del entorno
├── data/                   # raw/ (privado, ignorado), processed/, external/, interim/, manifests/, work/
├── docs/                   # documentación persistente: guías, evidencia (evidence/) y refactor/
├── fixtures/               # agent_probe.py, fixture_server.py, prompts/, workspace/, policy/, enforcement/
├── frontend/               # cliente React/TypeScript: src/, e2e/ (montajes), tests/, dist/ (artefacto)
├── models/                 # bundles de modelo serializados (privados, ignorados por Git)
├── scripts/                # mecanismo interno: launcher, laboratorios userns, demo, captura y windows/
│   └── linux-launcher.sh   # preparación y arranque de la consola como usuario (lo usa linux-aigate.sh)
├── src/aigate/
│   ├── admin/              # orquestador administrativo del ciclo de vida (solo root, stdlib)
│   ├── api/                # servidor único: app, routes/, schemas/, security, frontend, contract, errors
│   ├── application/        # casos de uso: facade (Console), services/, config, capabilities, ports
│   ├── capture/            # manifiestos v1/v2, inventario, integridad, procedencia, captura Windows
│   ├── enforcement/        # nft, engine_nft, wfp, scope, helper, client, winhelper, winpipe, demo
│   ├── execution/          # identidad de ejecución: cgroups v2 en Linux y Job Objects en Windows
│   ├── features/           # extracción de características, ventanas, calidad y export
│   ├── models/             # entrenamiento, evaluación e inferencia
│   ├── platform/           # costura de plataforma: bloqueos, elevación, job objects, procesos
│   └── policy/             # reglas, motor, eventos, almacén, api y CLI (python -m aigate.policy)
├── tests/
│   ├── unit/               # API, capa de aplicación, dominio, contrato, fronteras y distribución
│   └── integration/        # demo de extremo a extremo (walkthrough público)
├── var/                    # estado local: policy/ (revisiones), console/ (journal), demo/
├── .github/workflows/tests.yml
├── .pre-commit-config.yaml
├── AGENTS.md               # reglas operativas para agentes
├── linux-aigate.sh         # ÚNICO script de Linux que lanza el operador: up, down, update, shell, status, verify
├── windows-launcher.ps1    # comando del operador en Windows (delega en scripts/windows/)
├── Makefile
├── pyproject.toml
├── requirements.txt
├── requirements-dev.txt
├── README.md
└── LICENSE
```

En la raíz solo viven los scripts que el operador lanza directamente: `linux-aigate.sh` en Linux y
`windows-launcher.ps1` en Windows (mientras no exista `windows-aigate.ps1`). Todo lo demás es
mecanismo interno y vive en `scripts/`.



## Operación: un único punto de entrada

Todo el ciclo de vida de AI-Gate —instalación, arranque, laboratorio con enforcement, terminal bajo
el perímetro, diagnóstico, verificación, actualización y parada— se gobierna con
`linux-aigate.sh`. El operador no necesita conocer ni ejecutar los scripts internos.

```bash
# Arrancar AI-Gate
sudo ./linux-aigate.sh up --user kali

# Abrir una terminal bajo el perímetro de AI-Gate
sudo ./linux-aigate.sh shell

# Consultar el estado
sudo ./linux-aigate.sh status

# Verificar el funcionamiento
sudo ./linux-aigate.sh verify

# Actualizar AI-Gate
sudo ./linux-aigate.sh update

# Detener AI-Gate
sudo ./linux-aigate.sh down
```

`kali` es un ejemplo: `--user` solo es obligatorio la primera vez y después el usuario autorizado
queda registrado de forma persistente (0600, de root). Funciona igual **desde una terminal con sudo
y desde una shell de root**: con sudo, la cuenta autorizada es la que invoca sudo; desde una shell de
root hay que indicarla con `up --user NOMBRE`, porque no hay cuenta implícita que autorizar. La consola, los agentes y las herramientas de
desarrollo se ejecutan siempre como ese usuario ordinario, **nunca como root**; `root` solo prepara
lo que exige privilegios (copia protegida en `/opt`, helper de enforcement, namespace del
laboratorio). `down` no desinstala: conserva código, dependencias, revisiones, políticas,
historiales, evidencias, datos y modelos.

| Orden | Qué hace |
|---|---|
| `up --user NOMBRE` | Valida el sistema y la cuenta, instala o reutiliza la copia protegida y el checkout, sincroniza ambos en la misma revisión, prepara el entorno Python, compila el artefacto si no está vigente, instala y comprueba el helper, crea o reutiliza el laboratorio, arranca la API y la consola en segundo plano y comprueba su salud. Solo hace lo que falta |
| `down` | Corta la consola, retira la tabla propia del helper, desmonta el laboratorio, retira el helper y su regla de sudoers con el instalador existente, limpia lo volátil y verifica que no queda nada operativo. Idempotente; si hay una operación de enforcement sin resolver, aborta y explica |
| `update` | Actualiza desde `origin/main` de forma transaccional (staging, validación, autorización administrativa en la misma invocación, activación, verificación y vuelta atrás). No acepta ramas, commits, tags ni URLs |
| `shell` | Terminal interactiva dentro del namespace `aigate-e7` con la identidad del usuario: entra en el namespace *antes* de abandonar los privilegios, carga su shell con su `HOME`, su `PATH` y sus aliases, marca el prompt con `(aigate-e7)` sin tocar tu configuración y no implementa integraciones por programa. Con egreso: DNS, `ping` y clientes de IA funcionan |
| `status` | Diagnóstico de 19 componentes con evidencia observada, solo lectura |
| `verify` | Verificación funcional de los seis flujos del laboratorio contra la política efectiva, sin aplicar, restaurar ni eliminar nada |

Detalle completo —requisitos, establecimiento inicial de confianza, arquitectura interna,
responsabilidades, privilegios, estados y recuperación, actualizaciones, diagnóstico avanzado,
conectividad del namespace, limitaciones y operaciones internas de desarrollo— en
[`docs/OPERATIONS.md`](docs/OPERATIONS.md).

**Primera ejecución.** `sudo ./linux-aigate.sh up --user kali` desde un checkout del operador es el
único momento en que root instala código llegado de la red: el origen es una constante del producto,
la revisión de `main` se resuelve una sola vez y el clon se verifica (mismo `HEAD`, árbol limpio, de
root, sin enlaces ni permisos de escritura para terceros) antes de ejecutarse. A partir de ahí, root
ejecuta **solo** la copia protegida de `/opt/aigate/releases/<revisión>`, aunque el comando se teclee
desde el checkout.

**Conectividad.** El laboratorio tiene **salida a Internet** (D-085): ruta por defecto, DNS propio del
namespace, `ping` sin privilegios e NAT acotado en el host (`inet aigate_e7`). El tráfico nuevo que
sale por `veth-n-e7` —Internet incluido— cruza el filtro, así que lo que se bloquea es lo que dice la
política. No se reenvía a direcciones privadas: el agente sale a Internet, no a la LAN del host. Los
sockets raw (`tcpdump`, `nmap -sS`) siguen sin estar disponibles dentro. `status` informa el estado
real del egreso (`INTERNET`, o `WARNING` con la pieza que falte).

### Desarrollo: la consola sin privilegios

El mecanismo interno sigue disponible para desarrollar y depurar, sin sudo y sin reglas de red:

```bash
bash scripts/linux-launcher.sh                 # .venv, demo pública y consola en http://127.0.0.1:8501
bash scripts/linux-launcher.sh --prepare       # todo lo anterior sin arrancar (lo usa linux-aigate.sh)
make up                                # exactamente el mismo script (no duplica lógica)
```

Opciones de desarrollo: `--port N`, `--no-demo`, `--force-demo`, `--prepare`. El launcher detecta la
distribución y el kernel, reutiliza `.venv` sin reinstalar si las dependencias no cambiaron, asegura
el artefacto del frontend —lo construye con Node ≥ 22 si falta o no está vigente, como el usuario
ordinario—, inicializa `var/policy` y `var/console`, prepara `var/demo/` desde una captura local real
y arranca el servidor único. Node no participa en el arranque: el artefacto se sirve ya compilado.

## Windows

> La interfaz administrativa de esta entrega es solo Linux (`linux-aigate.sh`). Su equivalente
> `windows-aigate.ps1` queda como nombre reservado: no se ha implementado ni se ha tocado nada de lo
> existente en Windows.

La portabilidad nativa a Windows 11 x86-64 está implementada sobre el mismo núcleo: Job Objects
para agrupar procesos, identidad de seguridad dedicada para el ámbito, WFP para el enforcement,
Pktmon + Zeek para la captura y un helper privilegiado por Named Pipe. Su suite pasa en el runner
de Windows del CI, pero **no está acreditada funcionalmente** (instalar filtros WFP, crear job
objects, servir el Named Pipe o capturar con Pktmon se escribieron desde Linux y allí solo se
ejercitan con dobles): estados de cada componente y qué falta en
[`docs/WINDOWS_HANDOFF.md`](docs/WINDOWS_HANDOFF.md).

Un solo comando, como usuario ordinario —nunca con Administrador—, hace solo lo que falta
(entorno Python, demostrador y consola):

```powershell
pwsh -File windows-launcher.ps1
# consola en http://127.0.0.1:8501  (salud: /api/v1/system/health)
```

Opciones: `-Port 8502`, `-NoDemo` (no prepara datos de demostración), `-ForceDemo` (los prepara
aunque el almacén ya tenga revisiones) y `-PythonCommand <ruta>`; con `-WhatIf` muestra lo que
haría sin crear ni modificar nada. Si la consola de este checkout ya responde en el puerto, no
arranca una segunda instancia.

Los mismos pasos, por separado, y las comprobaciones de humo:

```powershell
pwsh -File scripts\windows\install.ps1    # entorno Python y dependencias
pwsh -File scripts\windows\lab.ps1        # almacén de demo y fixtures
pwsh -File scripts\windows\run.ps1        # consola
pwsh -File scripts\windows\smoke-test.ps1 # comprobaciones sin privilegios
```

El modo demo no requiere privilegios, credenciales de IA ni corpus privado. La aplicación real de
reglas (`APPLY`) exige un paso administrativo separado:
`pwsh -File scripts\windows\install-helper.ps1`, que instala el helper, crea la cuenta local
dedicada, genera `enforcer.json` con ACL restringida y registra el arranque. `uninstall.ps1` retira
solo los recursos propios. La consola muestra qué backend cubre cada responsabilidad
(`aigate.platform.capabilities()`), y deshabilita las operaciones de red si el backend no está
disponible.

| Responsabilidad | Linux | Windows |
|---|---|---|
| Agrupación de procesos | cgroup v2 | Job Objects |
| Identidad de ejecución | pid + `starttime` de `/proc` | pid + instante de creación + job + SID |
| Ámbito de filtrado | network namespace | identidad de seguridad dedicada (SID) |
| Observación | `/proc` | tabla de conexiones + ETW |
| Captura y procesamiento | tcpdump/tshark + Zeek | Pktmon → PCAP → Zeek (`pcap2conn` si no hay Zeek) |
| Enforcement | nftables | WFP |
| Helper | `sudo` + JSON por stdin/stdout | Named Pipe con ACL explícita |
| Instalación | `scripts/linux-launcher.sh` | `windows-launcher.ps1` |

## Tutoriales interactivos

La consola incluye un onboarding guiado —spotlight, overlay y tarjetas junto al elemento— con
**tres niveles**: introducción general, un tutorial por sección (Tráfico y cada pestaña de Reglas)
y flujos de trabajo completos. Se abre desde el botón **?** de la esquina inferior derecha o desde
el centro de ayuda, que lista todos los tutoriales con su estado y permite empezar, reanudar,
repetir o reiniciar el progreso.

- El tutorial **no hace nada por ti**: no aplica reglas, no borra y no habla con el helper. Los
  únicos clics automáticos son abrir desplegables/diálogos, cambiar de pestaña o de vista.
- El progreso se guarda en tu navegador (`localStorage`); no viaja al servidor.
- Cualquier tutorial se puede omitir, cerrar con `Esc` o repetir después.

Documentación técnica para añadir o modificar tutoriales y la matriz de cobertura:
[`docs/TOURS.md`](docs/TOURS.md).

```bash
cd frontend
npm test -- tours                # coherencia, anclajes y máquina de estados
node e2e/tours.mjs               # recorrido real en Chromium
```

## Identidad del contexto de ejecución (cgroups v2)

Complementa al network namespace: acredita **qué grupo de procesos** ejecuta el agente, no por
dónde sale ni qué conexión abrió (eso sería eBPF, reservado para AIGate v2). No sustituye al
namespace ni cambia nftables: dos procesos del mismo namespace comparten perímetro.

```bash
# la consola lee este registro (0600) en la vista Tráfico: chip + bloque «Contexto de ejecución»
AIGATE_EXECUTION_RECORD=$PWD/var/console/execution.json make dashboard

# lanzar un agente en un scope cgroup v2 propio y acreditarlo antes de considerarlo acreditado
python -m aigate.execution launch --record var/console/execution.json \
    --agent lab-agent --provider lab --route local -- /ruta/al/agente

# observar ahora (0 acreditado · 1 no acreditado · 2 registro · 3 entorno sin soporte)
python -m aigate.execution verify --record var/console/execution.json
python -m aigate.execution stop   --record var/console/execution.json   # solo su propia unidad
unshare -rnm --fork bash docs/evidence/e9/cgroups-identity.sh           # evidencia sin sudo
```

Usa unidades transitorias del gestor de usuario de systemd (`systemd-run --user --scope
--collect --expand-environment=no`), exige systemd ≥ 254 y **no** toca permisos de
`/sys/fs/cgroup` ni aplica cuotas. Si el entorno no lo admite, la consola muestra `UNSUPPORTED` y
todo lo demás sigue funcionando igual. Detalle, contrato y estados en
[`docs/PROCESS_IDENTITY.md`](docs/PROCESS_IDENTITY.md).

## Puesta en marcha

El entorno virtual ya existe en `.venv`. Para usarlo:

```bash
cd /ruta/a/tu/clon              # el checkout donde está este README
source .venv/bin/activate
python --version          # Python 3.14.8
python -m pip check       # No broken requirements found.
make check                # Ruff + formato + pytest (toda la suite)
```

Para recrearlo desde cero en otra máquina compatible:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m pip install -e .
python -m pip check
make check
```

Notas:

- `requirements.txt` contiene únicamente dependencias de ejecución, con versiones fijas y sus dependencias transitivas.
- `requirements-dev.txt` incluye `-r requirements.txt` y añade pytest, Ruff, pre-commit, setuptools y sus dependencias.
- El paquete está instalado en modo editable (`aigate 0.1.0`), por lo que `import aigate` funciona desde cualquier directorio del entorno.
- `setuptools 84.2.1` está instalado en `.venv`; el build declara `setuptools>=75`.
- El `Makefile` invoca directamente `.venv/bin/python`, `.venv/bin/ruff` y `.venv/bin/pre-commit`, así que no exige activar el entorno en cada comando, pero sí que `.venv` exista.
- La secuencia `pip install -r requirements-dev.txt` + `pip install -e .` se validó en un entorno virtual limpio temporal: `pip check`, Ruff y la suite completa pasaron.
- El `.venv` de un worktree puede tener la instalación editable apuntando a **otro** checkout: los arneses y los E2E ejecutan siempre con `PYTHONPATH=<repo>/src` para medir este árbol.

Comprobaciones y comandos disponibles (todos los `make` existen en el `Makefile`):

```bash
make check                          # lint + format check + pytest
make lint                           # ruff check src tests scripts fixtures
make format                         # ruff format src tests scripts fixtures
make test                           # pytest
make up                             # instalación + demo + consola en un comando
make dashboard                      # API + SPA compilada en http://127.0.0.1:8501 (usuario ordinario)
make bundle                         # compila la SPA en frontend/dist (requiere Node, sólo para construir)
make bundle-check                   # integridad y vigencia del artefacto sin Node: 0/3/4/5
make dashboard-lab                  # consola en el laboratorio userns sin sudo: http://127.0.0.1:8599
make features                       # dataset de features privado en data/processed/features/ (requiere datos del laboratorio)
make train                          # clasificador ML en models/flow-classifier/ (requiere el artefacto de features)
make pre-commit-install             # instala los hooks de pre-commit
make pre-commit                     # pre-commit run --all-files
make clean                          # borra cachés y artefactos de build
python -m aigate.models.inference --describe                  # versión, umbral y errores de test del modelo
python -m aigate.models.inference --input flows.tsv           # score y clase por flujo (TSV con las 11 features)
python -m aigate.policy --help                                # motor de políticas; recorrido en docs/POLICY.md §8
python -m aigate.api.contract                                 # el contrato publicado no ha derivado (exit 0/1)
.venv/bin/python scripts/demo_walkthrough.py prepare           # demo de extremo a extremo desde captura real de laboratorio (var/demo)
.venv/bin/python scripts/demo_walkthrough.py clean             # borra solo var/demo y su copia en la consola
.venv/bin/python scripts/model_error_report.py                 # errores del modelo por condición con denominadores
python -m aigate.execution verify --record var/console/execution.json   # identidad de ejecución (cgroups v2)
unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough --out userns.json  # recorrido sin navegador
unshare -rnm --fork .venv/bin/python scripts/lab_userns.py     # kernel real, sin sudo
.venv/bin/python scripts/lab_demo.py preflight                 # después de preparar el laboratorio según D-047
.venv/bin/python scripts/lab_demo.py extract EVIDENCIA.json     # resumen de una evidencia guardada, sin re-ejecutar
zeek --version                      # zeek version 9.0.1
```

El helper se instala y se actualiza **solo** desde la [copia revisada bajo custodia de root](docs/HANDOFF.md#instalación-y-actualización-bajo-custodia-del-administrador-d-047):
lo hace `sudo ./linux-aigate.sh up` y `update` desde `/opt/aigate/releases/<revisión>`, nunca desde
el checkout modificable por el operador o el agente.

Los tests de infraestructura validan, entre otras cosas, que `pyproject.toml` usa dependencias estáticas, que runtime y desarrollo están separados, que los subpaquetes se importan, que existen los directorios esperados, que `.gitignore` protege datos sensibles y que Makefile, pre-commit y CI contienen los controles requeridos. La comprobación de Zeek se omite automáticamente si Zeek no está instalado, para que la CI pueda ejecutarse en un runner sin Zeek.

## Laboratorio aislado

`scripts/lab_session.sh` crea un network namespace con su veth, DNS propio, IPv6 desactivado y NAT acotado a `10.203.0.0/16`. Guarda el valor previo de `ip_forward` y lo restaura al bajar. Requiere `sudo` y no genera tráfico por sí mismo.

```bash
DRY_RUN=1 ./scripts/lab_session.sh up s01 1   # previsualizar
sudo ./scripts/lab_session.sh up s01 1        # crear
sudo ./scripts/lab_session.sh status s01      # comprobar
sudo ./scripts/lab_session.sh exec s01 -- getent hosts example.org
sudo ./scripts/lab_session.sh down s01        # destruir y verificar
```

`scripts/capture_session.sh` captura una sesión con `tcpdump`, copia el workspace, ejecuta el cliente dentro del namespace y escribe el PCAP, `capture.meta.json` y el manifiesto YAML. Deja el manifiesto en `valid: false` hasta la revisión.

```bash
DRY_RUN=1 ./scripts/capture_session.sh --lab-id s01 --agent openai \
    --family F2 --repetition 1 --prompt fixtures/prompts/f2.txt -- echo hello

sudo ./scripts/capture_session.sh --lab-id s01 --agent openai \
    --family F2 --repetition 1 --phase pilot \
    --prompt fixtures/prompts/f2.txt -- <comando del cliente>
```

Si hay procesos vivos dentro del namespace, `down` se niega a borrarlo salvo que se use `--force`. Los detalles del diseño, los puntos de fuga y el etiquetado están en [`docs/DATA_CAPTURE.md`](docs/DATA_CAPTURE.md).

## Documentación

Empieza por aquí:

| Documento | Para qué |
|---|---|
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | **operación del producto**: interfaz, confianza inicial, arquitectura interna, privilegios, estados, actualizaciones, diagnóstico, conectividad y limitaciones |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | capas, dependencias permitidas y flujo de una operación |
| [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) | contrato `/api/v1`: rutas, esquemas, errores y códigos |
| [`docs/FRONTEND_GUIDE.md`](docs/FRONTEND_GUIDE.md) | cliente React/TypeScript: estructura, contrato generado y pruebas |
| [`docs/BACKEND_GUIDE.md`](docs/BACKEND_GUIDE.md) | «quiero cambiar X → archivo Y», fronteras, arranque y códigos de salida |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | entorno, comandos, convenciones y problemas frecuentes |
| [`docs/refactor/FINAL_REPORT.md`](docs/refactor/FINAL_REPORT.md) | informe final de la migración: paridad acreditada y evidencia |
| [`docs/refactor/HANDOFF.md`](docs/refactor/HANDOFF.md) | relevo: lo que queda, cómo se retoma y advertencias de entorno |

Histórico y referencia:

- [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md) — contexto, arquitectura, stack y estado del entorno.
- [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) — estado real por componente, validaciones y pendientes.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — decisiones técnicas y explicación aplicada de los conceptos.
- [`docs/DATA_CAPTURE.md`](docs/DATA_CAPTURE.md) — diseño experimental del dataset: clientes, costes, aislamiento, captura, escenarios, controles, etiquetado y manifiestos.
- [`docs/DATASET_CARD.md`](docs/DATASET_CARD.md) — dataset propio: cobertura, calidad, exclusiones, controles negativos, etiquetado y reglas de publicación.
- [`docs/FEATURES.md`](docs/FEATURES.md) — contrato de las once features y del artefacto de features.
- [`docs/MODEL_CARD.md`](docs/MODEL_CARD.md) — clasificador ML: protocolo, métricas, limitaciones y contrato de inferencia.
- [`docs/POLICY.md`](docs/POLICY.md) — motor de políticas (reglas, precedencia, evidencia, traducibilidad, revisiones, CLI) y aplicación en el namespace del agente (§10).
- [`docs/DASHBOARD.md`](docs/DASHBOARD.md) — consola web: arquitectura, fuentes, reglas, revisiones, simulación, aplicación, idempotencia, verificación y pruebas.
- [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) — sistema de diseño «Abrigo burdeos»: texturas, tokens, superficies, estados y contraste.
- [`docs/DATA_PROCESS.md`](docs/DATA_PROCESS.md) — pasos reproducibles a mano desde las capturas hasta el modelo.
- [`docs/TOURS.md`](docs/TOURS.md) — tutoriales interactivos: arquitectura, contrato de un paso, cómo añadir/modificar/borrar y verificación.
- [`docs/DEMO.md`](docs/DEMO.md) — recorrido de la demo pública: captura local real, Zeek, features, ML opcional y consola.
- [`docs/VALIDATION.md`](docs/VALIDATION.md) — qué está demostrado, con qué evidencia, fallos corregidos y condiciones en que dejan de valer las garantías.
- [`docs/PROCESS_IDENTITY.md`](docs/PROCESS_IDENTITY.md) — identidad del contexto de ejecución (cgroups v2): contrato, estados, operación y límites.
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — punto de reanudación y recuperación del entorno.
- [`docs/WINDOWS_HANDOFF.md`](docs/WINDOWS_HANDOFF.md) — portabilidad a Windows: arquitectura, decisiones, comandos, componentes implementados, pruebas y primera validación pendiente.

## Limitaciones conocidas

- La identificación de tráfico de IA a partir de estadísticas de red no puede ser universal: dos conexiones pueden producir patrones casi idénticos.
- HTTPS oculta la mayor parte de la información de aplicación. Solo se usarán metadatos visibles (DNS, SNI, TLS, tamaños, tiempos).
- Un PCAP analizado offline no permite bloquear retroactivamente una conexión ya terminada. La demostración de bloqueo requiere repetir una conexión equivalente en el laboratorio.
- El modo `APPLY` solo debe operar en un namespace de laboratorio autorizado, nunca sobre las reglas globales del host.
- El clasificador ML puntúa flujos ya terminados de este laboratorio: confunde a menudo clientes de IA en reposo con agentes trabajando y pierde recall ante proveedores no vistos. Su score no es una probabilidad calibrada ni identifica al proceso; ver `docs/MODEL_CARD.md` y el análisis por condición de `docs/VALIDATION.md` §5.
- La demo pública es **laboratorio**: captura real de un servicio local, no tráfico de un agente LLM. El perímetro ya tiene egreso (D-085), así que probar un cliente de IA real es posible; su validación sigue pendiente de medirse (`docs/VALIDATION.md` §6).
- Con egreso, un agente alcanza cualquier destino para el que no haya regla: la política es la única barrera. La LAN del host queda fuera por la regla de `forward` del laboratorio, no por aislamiento.
- La portabilidad a Windows está implementada y su suite pasa en el runner de Windows del CI, pero **no está acreditada funcionalmente**: instalar filtros WFP, crear Job Objects, servir el Named Pipe, capturar con Pktmon/ETW y los scripts de instalación se escribieron desde Linux y allí solo se ejercitan con dobles. Ver `docs/WINDOWS_HANDOFF.md`.
- cgroups v2 identifica el grupo de procesos; **no** atribuye conexiones individuales a un proceso ni permite reglas nftables por proceso.

## Licencia

MIT. Consulta [`LICENSE`](LICENSE).

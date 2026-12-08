# AIGate — AI-Aware Network Security Gateway

AIGate es una prueba de concepto de seguridad de red para Linux que combina análisis de tráfico, extracción de características, Machine Learning supervisado y un motor de políticas para identificar y controlar tráfico asociado a aplicaciones y agentes de IA.

No es un detector universal de tráfico generado por IA. Es un gateway experimental que separa evidencias deterministas (destinos, SNI, DNS, puertos y reglas) de la clasificación estadística, y que solo bloquea cuando existe una regla explícita.

## Estado actual

- **Entrega 1 — Diseño y planificación:** completada.
- **Entrega 2 — Entorno y estructura:** **completada.** Entorno Python, dependencias separadas, paquete instalado en modo editable, estructura de directorios, `Makefile`, pre-commit, CI, tests de infraestructura y documentación de cierre preparados.
- **Entrega 3 — Dataset y exploración:** **3.1 y 3.2 completadas; 3.3 pendiente.** 88 sesiones aceptadas (60 de agente, 28 controles) y 1.341 flujos Zeek, en [`docs/DATASET_CARD.md`](docs/DATASET_CARD.md). El dataset externo ISCXVPN2016 Non-VPN no está descargado. Diseño en [`docs/DATA_CAPTURE.md`](docs/DATA_CAPTURE.md).
- **Entrega 4 — Features:** **integrada.** Once features por flujo con ventanas de 60 s y artefacto privado reproducible (`make features`, [`docs/FEATURES.md`](docs/FEATURES.md)).
- **Entrega 5 — Modelo:** **integrada** (PR #4, `db94b0c`). Random forest con pesos por sesión elegido en desarrollo; test por sesiones: FPR 29/88, FNR 5/271, ROC-AUC 0,963; no generaliza a un proveedor no visto. Bundle privado e inferencia por CLI (`make train`, [`docs/MODEL_CARD.md`](docs/MODEL_CARD.md)). Procedimiento manual de datos y modelo en [`docs/DATA_PROCESS.md`](docs/DATA_PROCESS.md).
- **Entrega 6 — Motor de políticas:** **integrada** (PR #5, `08fc74b`; correctivo en `cb7a816`). Reglas whitelist/blacklist/deterministas/ML (D-039) con validación por campo, evaluación explicable (MONITOR), simulación entre revisiones (SIMULATE), plan de traducibilidad para E7 que excluye bloqueos en conflicto con excepciones no representables, y almacén de revisiones con historial y restauración (`python -m aigate.policy`, [`docs/POLICY.md`](docs/POLICY.md)).
- **Entrega 7 — Enforcement:** **integrada**, incluido E7.1 (`aebd615`); recorrido privilegiado **19/19** con helper `e4bb55d55e63d4c1`. El helper aplica un plan tipado solo en el namespace de laboratorio acreditado; permite verificación, rollback y cleanup.
- **Entrega 8 — Consola web:** **validación técnica cerrada** (`E8_DONE`, C01). Tráfico, edición y simulación de reglas, aplicación confirmada, verificación independiente e historial. Evidencia y correspondencia con los commits en [`docs/HANDOFF.md`](docs/HANDOFF.md).
- **Entrega 9 — Validación integral, demo e instalación:** **implementada y validada** (incluida E9.1 y cgroups v2). Instalación con un comando, demo pública reproducible desde una captura real de laboratorio, análisis de errores del modelo y **identidad del contexto de ejecución** por cgroups v2. Estado real, procedencias y límites en [`docs/VALIDATION.md`](docs/VALIDATION.md); recorrido en [`docs/DEMO.md`](docs/DEMO.md); diseño de la identidad en [`docs/PROCESS_IDENTITY.md`](docs/PROCESS_IDENTITY.md).

- **Refactorización arquitectónica (integrada):** desacoplamiento frontend/backend con React + TypeScript y FastAPI, y Streamlit retirado tras comprobar la paridad. La consola es ahora un servidor único que sirve API y SPA en el mismo origen. Spec: [#11](https://github.com/0xAnbu/AI-Gate/issues/11); tickets verticales con dependencias: [#12–#28](https://github.com/0xAnbu/AI-Gate/issues/12). Punto de partida y destino de cada funcionalidad en [`docs/refactor/BASELINE.md`](docs/refactor/BASELINE.md) y [`docs/refactor/MIGRATION_MATRIX.md`](docs/refactor/MIGRATION_MATRIX.md); reglas de edición por ámbito en [`AGENTS.md`](AGENTS.md).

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
- Monitorización desde la consola React.

## Clases de tráfico

| Etiqueta | Significado |
|---|---|
| `AI_SERVICE_TRAFFIC` | Tráfico dirigido a servicios de IA conocidos, identificado preferentemente por reglas deterministas. |
| `AGENT_ASSOCIATED_TRAFFIC` | Tráfico observado durante la ejecución de un agente: llamadas al proveedor, herramientas invocadas, descargas, repositorios, etc. |
| `AUTOMATION_NON_AI` | Automatización convencional: Nmap, curl, scripts, Python Requests, Burp, sqlmap, tareas programadas. |
| `HUMAN_REFERENCE` | Tráfico de referencia generado en escenarios controlados de interacción humana. |
| `UNKNOWN` | Tráfico sin evidencia suficiente. |

La distinción es deliberadamente estricta: que un destino sea un servicio de IA no demuestra que la conexión haya sido iniciada por un agente, y que el tráfico sea rápido o repetitivo no demuestra que sea de IA.

## Arquitectura prevista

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
| FastAPI + Uvicorn | 0.128 / 0.54 | API `/api/v1` y servidor único de la consola. |
| React + Vite + TypeScript | 19 / 7 / 5 | Consola en `frontend/`, compilada a `frontend/dist/`. |
| pytest | 9.2.0 | Tests. |
| Ruff | 0.17.5 | Linting y formato. |
| pre-commit | 4.7.0 | Hooks de Git configurados e instalados. |
| GitHub Actions | - | CI configurada en `.github/workflows/tests.yml`; se ejecutará al hacer push. |

Zeek procede del repositorio oficial de paquetes de Zeek (`security:/zeek/Debian_Testing`), no del paquete `5.1.1-0kali3` de Kali, que presentaba incompatibilidad con la versión de glibc del sistema. El detalle está en [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Estructura del repositorio

```text
aigate/
├── config/                 # Configuración YAML (vacío por ahora)
├── data/
│   ├── raw/                # PCAP originales; privados e ignorados por Git
│   ├── processed/          # Datos derivados y regenerables
│   ├── external/           # Datasets de terceros
│   ├── interim/            # Datos intermedios de transformación
│   ├── manifests/          # Manifiestos de capturas y metadatos
│   └── work/               # Copia del workspace por sesión; ignorada por Git
├── docs/                   # Documentación persistente
├── fixtures/
│   ├── prompts/            # Prompts versionados de F1, F2 y F3
│   ├── workspace/          # Estado inicial común de la tarea
│   └── fixture_server.py   # Servicio HTTP local determinista para F3
├── models/                 # Modelos serializados (ignorados por Git)
├── scripts/
│   ├── lab_session.sh      # Laboratorio aislado: up/down/status/exec
│   ├── capture_session.sh  # tcpdump, límites, hashes y manifiesto
│   ├── dataset.sh          # Orquesta captura, revisión, inventario y controles
│   ├── _dataset_review.py  # Revisión de lotes e inventario por sesión
│   ├── _isolate_capture_data.sh
│   ├── _session_user.sh
│   └── _write_capture_manifest.py
├── src/aigate/
│   ├── __init__.py
│   ├── capture/
│   │   ├── __init__.py
│   │   ├── manifest.py     # Carga y validación de manifiestos
│   │   └── manifest-v1.schema.json
│   ├── features/__init__.py # Extracción de características
│   ├── models/__init__.py  # Entrenamiento, predicción y serialización
│   ├── policy/             # Motor de políticas E6: rules, events, engine, store, api, CLI
│   ├── enforcement/        # E7: nft, scope, helper (root, stdlib), client (E8), demo
│   ├── api/                # contrato /api/v1: app factory, rutas, esquemas, seguridad
│   ├── application/        # casos de uso, configuración y composición
│   └── dashboard/          # alias de compatibilidad: python -m aigate.dashboard
├── tests/
│   ├── __init__.py
│   └── unit/
│       ├── __init__.py
│       ├── test_fixture_server.py
│       ├── test_infrastructure.py
│       └── test_manifest.py
├── .github/workflows/tests.yml
├── .gitignore
├── .pre-commit-config.yaml
├── linux-launcher.sh       # comando único en Linux: instala lo que falte y arranca la consola
├── windows-launcher.ps1    # el mismo comando en Windows (delega en scripts/windows/)
├── Makefile
├── pyproject.toml
├── requirements.txt
├── requirements-dev.txt
├── README.md
└── LICENSE
```

Los subdirectorios de `src/aigate/` ya son paquetes importables porque contienen un `__init__.py` con docstring, pero **no tienen funcionalidad**: son parte del esqueleto de la Entrega 2. No deben confundirse con módulos implementados.


## Instalación y arranque en un comando

Desde un clon del repositorio y como usuario ordinario —nunca con `sudo`— el comando público de
E9 es uno solo:

```bash
bash linux-launcher.sh
```

`make up` ejecuta exactamente ese mismo script (no duplica lógica). El comando hace, en orden, solo
lo que falte:

1. detecta la distribución, el kernel y un intérprete Python ≥ 3.14;
2. comprueba el puerto de la consola: si la consola de este checkout ya responde, informa del PID y
   termina sin arrancar una segunda instancia;
3. crea `.venv` si no existe y reutiliza el existente, con las versiones fijadas de
   `requirements-dev.txt` y el paquete en modo editable (`pip install -e .`); solo reinstala si
   cambian esas dependencias o el entorno está incompleto;
4. comprueba `zeek`, `tcpdump` e `ip` (y avisa de `nft`) con instrucciones de instalación por
   familia de distribución, sin instalar nada ni pedir contraseña;
5. inicializa los almacenes locales con el código existente: `var/policy` (revisiones de E6) y
   `var/console` (registro de E8), de forma idempotente;
6. prepara los datos públicos de demo con `python scripts/e9_demo.py prepare` en `var/demo/`
   (captura local real → Zeek → manifiesto e inventario → features → eventos E6);
7. arranca la consola en bucle local y anuncia la URL: <http://127.0.0.1:8501>
   (salud: <http://127.0.0.1:8501/api/v1/system/health>).

Requisitos: Python 3.14 con el módulo `venv`, red hacia PyPI la primera vez (solo para las
dependencias fijadas), y `zeek` 9.x, `tcpdump` e `iproute2` para preparar el demo desde tráfico real.
`nftables` solo hace falta en el laboratorio con enforcement.

Segunda ejecución: no duplica procesos ni datos. Reutiliza `.venv` sin reinstalar, no reescribe
`var/policy`, `var/console` ni `var/demo/`, y si la consola ya está escuchando no arranca otra.
Puerto ocupado por otro proceso → se informa del PID y de la alternativa:

```bash
bash linux-launcher.sh --port 8502     # otro puerto
bash linux-launcher.sh --no-demo       # solo consola, sin preparar el demo
bash linux-launcher.sh --force-demo    # regenerar la captura pública de demo
```

Si faltan dependencias de sistema, la interrupción deja el estado recuperable: el launcher solo
publica `.venv` tras una instalación verificada (`pip check` y las importaciones), no borra un
`.venv` incompleto por su cuenta y no escribe nada a medias en `var/`. Para reiniciar el entorno
Python: `rm -rf .venv` y repetir el comando.

**Demo ordinaria frente a laboratorio con enforcement.** Este comando no aplica ninguna regla de
red: no usa `nftables`, ni `sysctl`, ni interfaces, ni `/sys/fs/cgroup`, y nunca descarga e
interpreta un script remoto. La política se recorre en `MONITOR`/`SIMULATE` sobre los eventos y la
aplicación real queda en un paso administrativo **separado**: el helper E7 se instala desde un clon
revisado propiedad de `root` (`scripts/enforcer_install.sh`) y el namespace se levanta con
`scripts/e7_lab.sh`, según la sección D-047 de [`docs/HANDOFF.md`](docs/HANDOFF.md). El launcher no
duplica ni ejecuta ese procedimiento.

## Windows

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
| Instalación | `linux-launcher.sh` | `windows-launcher.ps1` |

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
[`docs/TOURS.md`](docs/TOURS.md) y [`docs/TOUR_COVERAGE.md`](docs/TOUR_COVERAGE.md).

```bash
.venv/bin/python -m pytest -q tests/unit/test_dashboard_tour.py   # coherencia y cobertura
.venv/bin/python scripts/tour_matrix.py                          # regenera la matriz
.venv/bin/python scripts/tour_browser_check.py                   # recorrido real en Chromium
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
cd /home/kali/Opencode/repos/aigate
source .venv/bin/activate
python --version          # Python 3.14.8
python -m pip check       # No broken requirements found.
make check                # Ruff + formato + 25 tests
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
- La secuencia `pip install -r requirements-dev.txt` + `pip install -e .` se validó en un entorno virtual limpio temporal: `pip check` y Ruff pasaron, junto con los 10 tests existentes en ese momento.

Comprobaciones disponibles:

```bash
make check                          # lint + format check + tests
make lint                           # ruff check src tests
make format                         # ruff format src tests
make test                           # pytest
make features                       # dataset de features privado en data/processed/features/ (requiere datos del laboratorio)
make train                          # modelo E5 en models/flow-classifier/ (privado, ≈40 s; requiere el artefacto de features)
python -m aigate.models.inference --describe                  # versión, umbral y errores de test del modelo
python -m aigate.models.inference --input flows.tsv           # score y clase por flujo (TSV con las 11 features)
python -m aigate.policy --help                                # motor de políticas E6; recorrido en docs/POLICY.md §8
make dashboard                                                # consola (API + React) en http://127.0.0.1:8501 (usuario ordinario)
make dashboard-compat                                         # alias del comando histórico (delega en el servidor único)
make dashboard-lab                                            # consola E8 en el laboratorio userns (kernel real, sin sudo): http://127.0.0.1:8599
make up                                                       # instalación + demo + consola en un comando (E9.1)
.venv/bin/python scripts/e9_demo.py prepare                   # demo pública desde captura real de laboratorio (var/demo)
.venv/bin/python scripts/e9_demo.py clean                     # borra solo var/demo y su copia en la consola
.venv/bin/python scripts/e9_model_errors.py                   # errores del modelo por condición con denominadores
python -m aigate.execution verify --record var/console/execution.json   # identidad de ejecución (cgroups v2)
unshare -rnm --fork .venv/bin/python scripts/e8_userns_lab.py walkthrough --out e8.json  # recorrido E8 sin navegador
unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py  # E7 con kernel real, sin sudo
.venv/bin/python scripts/e7_demo.py preflight                 # después de preparar el laboratorio según D-047
.venv/bin/python scripts/e7_demo.py extract EVIDENCIA.json     # resumen de una evidencia guardada, sin re-ejecutar
pre-commit run --all-files          # hooks configurados; revisa archivos trackeados
zeek --version                      # zeek version 9.0.1
```

Instala o actualiza el helper solo desde el [clon revisado bajo custodia de root](docs/HANDOFF.md#instalación-y-actualización-bajo-custodia-del-administrador-d-047).
No ejecutes scripts privilegiados del checkout modificable por el operador o el agente.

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

- [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md) — contexto, arquitectura, stack y estado del entorno.
- [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) — estado real por componente, validaciones y pendientes.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — capas, reglas de dependencia, servidor único, estados que no se confunden.
- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) — contrato `/api/v1`: admisión, errores estables, recursos y límites.
- [`docs/BACKEND_GUIDE.md`](docs/BACKEND_GUIDE.md) — «cambiar X → editar Y» del firewall.
- [`docs/FRONTEND_GUIDE.md`](docs/FRONTEND_GUIDE.md) — «cambiar X → editar Y» de la consola React.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) — flujos de backend, frontend, mock, contrato y pruebas.
- [`docs/refactor/BASELINE.md`](docs/refactor/BASELINE.md) — punto de partida verificado de la refactorización.
- [`docs/refactor/MIGRATION_MATRIX.md`](docs/refactor/MIGRATION_MATRIX.md) — funcionalidad existente, destino, pruebas y estado.
- [`docs/refactor/FINAL_REPORT.md`](docs/refactor/FINAL_REPORT.md) — informe final: lo ejecutado y lo no validado.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — decisiones técnicas y explicación aplicada de los conceptos.
- [`docs/DATA_CAPTURE.md`](docs/DATA_CAPTURE.md) — diseño experimental del dataset: clientes, costes, aislamiento, captura, escenarios, controles, etiquetado y manifiestos.
- [`docs/DATASET_CARD.md`](docs/DATASET_CARD.md) — dataset propio: cobertura, calidad, exclusiones, controles negativos, etiquetado y reglas de publicación.
- [`docs/FEATURES.md`](docs/FEATURES.md) — contrato de las once features y del artefacto E4.
- [`docs/MODEL_CARD.md`](docs/MODEL_CARD.md) — modelo E5: protocolo, métricas, limitaciones y contrato de inferencia.
- [`docs/POLICY.md`](docs/POLICY.md) — motor de políticas E6 (reglas, precedencia, evidencia, traducibilidad, revisiones, CLI) y aplicación E7 en el namespace del agente (§10).
- [`docs/DASHBOARD.md`](docs/DASHBOARD.md) — consola web E8: arquitectura, fuentes, reglas, revisiones, simulación, aplicación, idempotencia, verificación y pruebas.
- [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) — sistema de diseño «Abrigo burdeos»: texturas, tokens, superficies, estados y contraste (implementado en `frontend/src/styles/`).
- [`docs/DATA_PROCESS.md`](docs/DATA_PROCESS.md) — pasos reproducibles a mano desde las capturas hasta el modelo.
- [`docs/TOURS.md`](docs/TOURS.md) — tutoriales interactivos: arquitectura, contrato de un paso, cómo añadir/modificar/borrar y verificación.
- [`docs/TOUR_COVERAGE.md`](docs/TOUR_COVERAGE.md) — matriz de cobertura funcionalidad → tutorial → paso (generada).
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
- El clasificador de E5 puntúa flujos ya terminados de este laboratorio: confunde a menudo clientes de IA en reposo con agentes trabajando y pierde recall ante proveedores no vistos. Su score no es una probabilidad calibrada ni identifica al proceso; ver `docs/MODEL_CARD.md` y el análisis por condición de `docs/VALIDATION.md` §5.
- La demo pública es **laboratorio**: captura real de un servicio local, no tráfico de un agente LLM. La validación con un cliente de IA real dentro del perímetro sigue pendiente de una decisión de egreso (`docs/VALIDATION.md` §6).
- La portabilidad a Windows está implementada y su suite pasa en el runner de Windows del CI, pero **no está acreditada funcionalmente**: instalar filtros WFP, crear Job Objects, servir el Named Pipe, capturar con Pktmon/ETW y los scripts de instalación se escribieron desde Linux y allí solo se ejercitan con dobles. Ver `docs/WINDOWS_HANDOFF.md`.
- cgroups v2 identifica el grupo de procesos; **no** atribuye conexiones individuales a un proceso ni permite reglas nftables por proceso.

## Licencia

MIT. Consulta [`LICENSE`](LICENSE).

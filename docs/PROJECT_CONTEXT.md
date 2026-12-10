# PROJECT CONTEXT — AIGate

**AI-Aware Network Security Gateway**

> Documento persistente de contexto. Debe permitir retomar el proyecto sin depender del historial de conversaciones.
>
> Última actualización: 2026-12-09
> Entrega en curso: migración de la consola **cerrada** en la rama de entrega `refactor/react-controlled-migration-pr` (`afd8a31` + documentación de T18 en `8e737ef`): una sola interfaz —cliente React/TypeScript compilado— servida por `python -m aigate.api` en `http://127.0.0.1:8501`, mismo origen que la API `/api/v1`, usuario ordinario y sin Node en ejecución. Matriz de paridad 68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED (`docs/refactor/MIGRATION_MATRIX.md`); aplazamientos con dueño en `/home/kali/Development/.aigate-control/DEFERRED.md`. La validación con el helper instalado vía sudo y el arranque real en Windows siguen pendientes del operador (filas F40 y Q08, BLOCKED).
> Estado: E5 integrada (PR #4, `db94b0c`): RF con pesos por sesión, test congelado (FPR 29/88, FNR 5/271), bundle privado e inferencia verificada (`docs/MODEL_CARD.md`). E6 integrada (`08fc74b`, correctivo `cb7a816`): motor común de CLI y consola (`docs/POLICY.md`). E7/E7.1: helper privilegiado mínimo y fachada `aigate.enforcement.client` (`docs/POLICY.md` §10). **E8 retirado**: la consola de E8 se sustituyó por el cliente React/TypeScript y su motor se eliminó en T17 (`docs/refactor/DECISIONS.md`, ADR-09); la guía vigente del cliente es `docs/FRONTEND_GUIDE.md`. ISCXVPN2016 (3.3) sigue pendiente de decisión.

---

## 1. Objetivo general

AIGate es una prueba de concepto de seguridad de red para Linux que integra análisis de tráfico, extracción de características, Machine Learning supervisado y un motor configurable de políticas para identificar y controlar tráfico asociado a aplicaciones y agentes de IA.

El objetivo no es detectar IA de forma infalible, sino construir un gateway experimental, reproducible y explicable que:

1. Observe tráfico de red y lo transforme en registros estructurados.
2. Diferencie evidencias deterministas (destino, DNS, SNI, puerto, reglas) de señales estadísticas.
3. Clasifique sesiones o ventanas temporales con un modelo supervisado.
4. Combine ambas fuentes en decisiones de política.
5. Aplique bloqueos únicamente cuando exista una regla explícita.
6. Permita explicar por qué una conexión fue permitida, alertada, bloqueada o enviada a revisión.

## 2. Problema y límite fundamental

El proyecto distingue cuatro conceptos que no deben confundirse:

| Concepto | Definición |
|---|---|
| `AI_SERVICE_TRAFFIC` | Tráfico dirigido a servicios de IA conocidos. |
| `AGENT_ASSOCIATED_TRAFFIC` | Tráfico observado durante la ejecución de un entorno con un agente de IA, incluyendo llamadas al modelo y acciones de sus herramientas. |
| `AUTOMATION_NON_AI` | Automatización convencional: Nmap, curl, Python Requests, Burp, Caido, sqlmap, scripts, tareas programadas. |
| `HUMAN_REFERENCE` | Tráfico de referencia producido en escenarios controlados de interacción humana. |
| `UNKNOWN` | Tráfico sin evidencia suficiente para clasificarlo. |

Un destino de IA no implica que la conexión haya sido iniciada por un agente. Un patrón rápido o repetitivo no implica IA. HTTPS oculta gran parte de la información de aplicación. Por tanto, AIGate presentará clasificación estadística y evidencia determinista por separado, documentará la incertidumbre y no prometerá atribución universal.

## 3. Arquitectura prevista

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
            ZEEK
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
        MOTOR DE POLÍTICAS
              |
              v
  ALLOW / ALERT / BLOCK / REVIEW
              |
              v
           NFTABLES
              |
              v
      FILTRADO EN LABORATORIO
              |
              v
         MONITORIZACIÓN
```

En paralelo al pipeline, desde E9: **cgroups v2 → identidad del grupo de procesos** (quién
ejecuta), **network namespace → perímetro de red** (por dónde sale y a quién filtra nftables) y
**Zeek → observación del tráfico** que cruza ese perímetro. La identidad de ejecución es evidencia
complementaria: no sustituye al perímetro ni atribuye conexiones individuales (`eBPF` queda para
AIGate v2).

### 3.1. Responsabilidades

| Componente | Responsabilidad | Estado actual |
|---|---|---|
| `capture/` | Captura PCAP/PCAPNG, simulación desde PCAP y orquestación de Zeek. | `manifest.py` y `manifest-v1.schema.json` implementados con 12 tests; la captura real se hizo con `capture_session.sh` y Zeek 9.0.1 sobre 52 sesiones. |
| `features/` | Parseo de registros Zeek, agregación temporal y cálculo de variables. | Implementado: contrato de 11 features (`schema.py`), parser endurecido (`zeek.py`), ventanas cerradas de 60 s alineadas (`windows.py`), dirección como QA (`direction.py`), `X`/`y`/`groups` (`dataset.py`), QA (`quality.py`) y artefacto atómico releíble (`export.py`, `make features`). Ver `docs/FEATURES.md`. |
| `models/` | Entrenamiento, evaluación, carga y serialización de modelos. | Implementado (E5): protocolo y métricas (`evaluation.py`), entrenamiento y publicación atómica del bundle (`train.py`, `make train`), carga verificada y predicción con CLI (`inference.py`). Ver `docs/MODEL_CARD.md`. |
| `policy/` | Whitelist, blacklist, reglas deterministas, umbrales y decisiones explicables. | Implementado (E6): `rules.py` (contrato y validación), `events.py` (eventos, replay Zeek, SNI/Host separados, scores E5 por `event_id`), `engine.py` (MONITOR, SIMULATE, traducibilidad para E7), `store.py` (borrador, revisiones, historial, restauración), `api.py` y CLI `python -m aigate.policy`. Decisiones D-041…D-046. Ver `docs/POLICY.md`. |
| `enforcement/` | Traducción de decisiones a nftables y gestión de namespaces. | Implementado (E7 en `0534bde`; correctivo E7.1 en `aebd615`, PR #7; validación con sudo pendiente): `nft.py` (plan tipado → transacción y verificación), `scope.py` (acreditación del agente y su namespace), `helper.py` (núcleo privilegiado tras una regla sudo sin argumentos: namespace fijado y vinculado, token de generación, `request_id` con huella, recuperación que no toca lo ajeno, `rebind`), `client.py` (fachada para E8) y `demo.py` (recorrido; `counters`/`start_servers` reutilizados por E8). Propuestas P-26…P-34. Ver `docs/POLICY.md` §10. |
| `config/` | Configuración YAML del gateway y de las políticas. | Directorio vacío. |
| `data/` | Capturas originales, datos derivados, datasets externos, datos intermedios, manifiestos y workspaces de sesión. | 40 capturas propias y 8 de control en `raw/`, 52 sesiones con logs Zeek en `processed/`, 44 manifiestos v1 en `manifests/`; `external/` e `interim/` vacíos. |
| `models/` (raíz) | Artefactos serializados. | `flow-classifier/` privado (ignorado por Git), generado por `make train`. |
| `scripts/` | Automatización de laboratorio y escenarios. | `lab_session.sh`, `capture_session.sh`, `_write_capture_manifest.py` y `dataset.sh` usados para generar las 44 sesiones del inventario. |
| `fixtures/` | Prompts, workspace inicial y servidor local de F3. | Implementado y con 3 tests del servidor. |
| `tests/` | Tests unitarios, de integración, de pipeline, de políticas y de firewall. | 25 tests: 10 de infraestructura, 12 del manifiesto y 3 del fixture local. |
| `execution/` | Identidad del contexto de ejecución: cgroup v2, proceso, descendientes y namespace. | Implementado (E9): `cgroup.py` (detección, unidades propias, `systemd-run --user --scope`, UID real fuera del userns), `identity.py` (contrato `schema_version: 1` y observación actual por `/proc`), CLI `python -m aigate.execution`. Complementa al namespace; **no** atribuye conexiones. Ver `docs/PROCESS_IDENTITY.md` (D-062, D-063). |
| `api/` | Transporte y presentación servida: rutas `/api/v1`, sesión/CSRF y cabeceras, instantánea del contrato y entrega del artefacto del cliente. | Implementado (T14–T17): `app.py`, `routes/{traffic,rules,enforcement,system}.py`, `schemas/`, `security.py`, `contract.py` + `openapi-v1.json`, `frontend.py`. Ver `docs/refactor/CONTRACT_CHANGES.md`. |
| `frontend/` | Cliente único: SPA React + TypeScript estricto (Vite, React Router, TanStack Query, CSS Modules) que **pinta** lo que decide el servidor. | Implementado (rama `refactor/react-controlled-migration-pr`): `src/{api,app,pages,components/{shell,ui},features/tours,layouts,presentation,styles,hooks,mocks}` y artefacto en `frontend/dist` con manifiesto `aigate-build.json`. `make bundle` compila; `make bundle-check` valida. Ver `docs/FRONTEND_GUIDE.md` y `docs/DESIGN_SYSTEM.md`. |

### 3.2. Invariantes de diseño

- El modelo **no** ejecuta acciones de red.
- La política decide; el enforcement aplica; la monitorización solo lee.
- Las reglas deterministas y la predicción ML son fuentes separadas y combinables.
- La política por defecto es `ALLOW + LOG` para tráfico desconocido o no clasificado; `REVIEW` cuando la evidencia es insuficiente; solo se bloquea con regla explícita.
- El modo `APPLY` requiere privilegios, un namespace de laboratorio autorizado y validaciones explícitas. No se modifican las reglas globales del host.
- Un PCAP offline no permite bloquear retroactivamente una conexión terminada; la demostración exige repetir una conexión equivalente tras aplicar la regla.
- El **network namespace** es la frontera de enforcement y **nftables** el mecanismo. Los cgroups solo acreditan identidad de ejecución: no hay reglas por proceso y dos procesos del mismo namespace comparten perímetro (D-063).
- La consola distingue decisión, regla instalada y bloqueo verificado; también distingue evidencia vigente de histórica y configuración declarada de identidad observada.

## 4. Stack tecnológico y versiones validadas

| Componente | Versión comprobada | Papel |
|---|---|---|
| Kali Linux Rolling | 2026.3 | Entorno de laboratorio y desarrollo. |
| Kernel Linux | 7.1.5+kali-amd64 | Base del laboratorio de red. |
| Python | 3.14.8 | Lenguaje del pipeline. |
| Git | 2.53.0 | Control de versiones. |
| Zeek | 9.0.1 | Analizador principal de tráfico. |
| tcpdump | 4.99.6 | Captura de laboratorio. |
| tshark/Wireshark | 4.6.6 | Inspección y validación. |
| nftables | 1.1.7 | Filtrado. |
| iproute2 | 7.2.0 | Namespaces, veth y diagnóstico. |
| pandas | 3.1.1 | Procesamiento tabular. |
| NumPy | 2.5.4 | Cálculo numérico. |
| scikit-learn | 1.9.1 | Modelos y métricas. |
| joblib | 1.6.0 | Serialización. |
| PyYAML | 6.0.3 | Configuración y políticas. |
| React | 19.3.1 | Cliente único: SPA servida por la API en el mismo origen. |
| TypeScript | 5.9.3 | Tipos estrictos del cliente (`npm run typecheck`). |
| Vite | 7.3.8 | Servidor de desarrollo y compilación del artefacto. |
| TanStack Query | 5.108.7 | Caché de las lecturas del servidor en el cliente. |
| Node.js | ≥ 22 | Solo para construir el artefacto (`make bundle`); no se usa en ejecución. |
| pytest | 9.2.0 | Testing. |
| Ruff | 0.17.5 | Linting y formato. |
| pre-commit | 4.7.0 | Hooks de Git configurados e instalados. |
| setuptools | 84.2.1 | Backend de build; instalado en `.venv`. |
| GitHub Actions | Configurada | CI de lint, formato y tests; se ejecutará al hacer push. |

## 5. Estructura actual del repositorio

```text
aigate/
├── config/                     # vacío
├── data/
│   ├── raw/.gitkeep            # PCAP originales; ignorados por Git
│   ├── processed/.gitkeep      # datos derivados; ignorados por Git
│   ├── external/.gitkeep       # datasets de terceros; ignorados por Git
│   ├── interim/.gitkeep        # datos intermedios; ignorados por Git
│   ├── manifests/.gitkeep      # manifiestos; ignorados por Git
│   └── work/.gitkeep           # copia por sesión del workspace; ignorada por Git
├── docs/
│   ├── PROJECT_CONTEXT.md
│   ├── PROJECT_STATUS.md
│   ├── DECISIONS.md
│   ├── DATA_CAPTURE.md         # diseño experimental y estado de 3.2
│   └── HANDOFF.md
├── fixtures/
│   ├── prompts/                # f1.txt, f2.txt, f3.txt
│   ├── workspace/              # estado inicial común de F1/F2
│   └── fixture_server.py       # servicio HTTP local para F3
├── models/flow-classifier/     # bundle privado de E5 (make train); ignorado por Git
├── scripts/
│   ├── lab_session.sh          # laboratorio aislado: up/down/status/exec
│   ├── capture_session.sh      # captura, límites, hashes y manifiesto
│   └── _write_capture_manifest.py
├── src/aigate/
│   ├── __init__.py             # versión del paquete
│   ├── capture/
│   │   ├── __init__.py         # docstring
│   │   ├── manifest.py         # carga y validación de manifiestos
│   │   └── manifest-v1.schema.json
│   ├── features/__init__.py     # docstring; sin implementación
│   ├── models/                  # evaluation.py, train.py, inference.py (E5)
│   ├── policy/__init__.py       # docstring; sin implementación
│   └── enforcement/__init__.py  # docstring; sin implementación
├── tests/
│   ├── __init__.py
│   └── unit/
│       ├── __init__.py
│       ├── test_infrastructure.py
│       └── test_manifest.py
├── .github/workflows/tests.yml
├── .gitignore
├── .pre-commit-config.yaml
├── Makefile
├── pyproject.toml
├── requirements.txt
├── requirements-dev.txt
├── README.md
└── LICENSE
```

La estructura es una separación inicial de responsabilidades. **No implica implementación.** Los subdirectorios de `src/aigate/` contienen un `__init__.py` con docstring y son importables, pero no tienen lógica de negocio. Los tests actuales verifican infraestructura, no funcionalidad del producto.

## 6. Principios y restricciones

- Una persona, 8 horas semanales, máximo 3 semanas y 24 horas efectivas.
- Presupuesto 0 €: software open source, datasets gratuitos, sin servicios cloud de pago ni APIs de pago.
- No Docker, no Deep Learning, no Suricata en el camino crítico, no CICFlowMeter salvo necesidad justificada.
- Zeek es el analizador principal; nftables es la tecnología de filtrado; iproute2 gestiona namespaces y veth.
- Priorizar funcionalidad, reproducibilidad y claridad frente a complejidad.
- No inventar datos, métricas ni resultados.
- No incluir credenciales, tokens, cookies, PCAP sensibles ni datasets privados en Git.
- Evitar data leakage: IP, dominios, SNI, identificadores de sesión, timestamps absolutos y nombres de escenario no se usarán como predictores del modelo.
- Mantener separación entre detección, clasificación, decisión y enforcement.

## 7. Estado actual del entorno

Comprobado el 2026-11-15:

- Entorno virtual `.venv` creado con Python 3.14.8; `include-system-site-packages = false`.
- Dependencias de ejecución instaladas desde `requirements.txt`; herramientas de desarrollo desde `requirements-dev.txt`.
- `requirements.txt` contiene solo runtime (pandas, NumPy, scikit-learn, joblib, PyYAML, FastAPI, Pydantic, Uvicorn, jsonschema) y sus dependencias transitivas, con versiones fijas. El motor de la consola heredada ya no está declarado ni se instala (T17).
- `requirements-dev.txt` incluye `-r requirements.txt` y añade pytest, Ruff, pre-commit y setuptools.
- `pyproject.toml` declara dependencias estáticas en `[project].dependencies`, configura setuptools (`packages.find`), pytest (`testpaths`, `pythonpath`) y Ruff (`line-length`, `target-version`, reglas `E`, `F`, `I`, `B`, `UP`).
- El paquete está instalado en modo editable: `aigate 0.1.0`, apuntando a `src/aigate`.
- `setuptools 84.2.1` está instalado en `.venv` y satisface `setuptools>=75`.
- `python -m pip check` → `No broken requirements found.`
- `ruff check src tests` → `All checks passed!`
- `ruff format --check src tests` → `9 files already formatted`.
- `python -m pytest` → `10 passed`, exit code 0.
- `make check` → lint, formato y tests correctos.
- `pre-commit run --files ...` → todos los hooks pasan; hook instalado en `.git/hooks/pre-commit`.
- La instalación desde `requirements-dev.txt` + `pip install -e .` se validó en un venv limpio temporal: `pip check`, 10 tests y Ruff pasaron.
- `zeek --version` → `zeek version 9.0.1`.
- Zeek instalado desde `https://download.opensuse.org/repositories/security:/zeek/Debian_Testing`; el paquete de Kali `5.1.1-0kali3` no se usa por incompatibilidad con glibc.
- La rama de trabajo actual es `entrega-3-recogida-de-datos`, creada desde `main`; el árbol está limpio en `3ae9f4f Merge PR: entrega-2-entorno-y-estructura`. No hay commits nuevos ni push.
- La CI está configurada; se ejecutará en GitHub cuando el usuario haga push.

Comprobado el 2026-11-18 (Entrega 3, diseño y preparación del laboratorio):

- `opencode --version` → `2.1.4`, instalado en `/usr/bin/opencode`.
- `codex --version` → `0.170.0`; modelo reportado `gpt-6.2-sol`.
- `claude --version` → `2.1.327`; modelo reportado `Claude Opus 5.5` (`claude-opus-5-5`).
- Node.js y npm no están instalados; ninguno de los tres clientes los necesita.
- `bwrap`, `socat`, `jq`, `unshare` y `nsenter` están disponibles.
- `net.ipv4.ip_forward = 0` y `net.ipv6.conf.all.forwarding = 0`; no hay ningún network namespace activo.
- `jsonschema 4.26.0` está en `.venv` como dependencia transitiva fijada; se usa para validar manifiestos sin añadir paquetes.
- El piloto de conectividad creó `aigate-s01`, capturó 32 paquetes en `veth-h-s01` y obtuvo `401` de `api.deepseek.com`; la limpieza restauró `ip_forward=0` y eliminó namespace, veth y tabla nftables.
- `~/.codex` y `~/.claude` existen tras la instalación. **No se han leído ni copiado sus credenciales.**
- `scripts/lab_session.sh` implementa creación, verificación y limpieza con `trap`; no se ha ejecutado con `sudo` desde esta sesión.
- `scripts/capture_session.sh` implementa tcpdump, límites de duración/inactividad/tamaño, hashes, `capture.meta.json` y manifiesto; validado en seco, no ejecutado con `sudo`.
- `fixtures/prompts/{f1,f2,f3}.txt`, `fixtures/workspace/` y `fixtures/fixture_server.py` están implementados; el servidor tiene 3 tests en `tests/unit/test_fixture_server.py`.
- El diseño completo, las decisiones D-013…D-020 y el estado de 3.2 están en `docs/DATA_CAPTURE.md` y `docs/DECISIONS.md`.

Comprobado el 2026-12-01 (recogida principal y verificación de estado):

- `make check` → Ruff sobre 18 archivos, formato correcto y `25 passed` en 0.65 s.
- Versiones reales: Python `3.14.8`, Zeek `9.0.1`, tcpdump `4.99.6`, nftables `v1.1.7`, iproute2 `7.2.0`, Codex `0.172.0`, Claude Code `2.1.333`, OpenCode `2.1.4`.
- Rama `entrega-3-recogida-de-datos` en `a7e4bab`, sincronizada con `origin`; `main` en `3ae9f4f`.
- `data/raw/` contiene 40 capturas propias y 8 en `data/raw/controls/`; `data/processed/` contiene 52 sesiones con logs Zeek (`conn.log` en todas, `http.log` en 14); `data/manifests/` contiene 44 manifiestos v1 (36 válidos y 8 de piloto con `valid: false`).
- `data/processed/dataset_sessions.tsv` reúne 44 sesiones y 727 flujos `conn`, cifra idéntica a la de `DATASET_CARD.md`.
- Los 8 controles no tienen manifiesto v1, `logs_sha256` es nulo en los 44 manifiestos y `flow_provenance_counts` está vacío en los 44; la identidad del modelo solo consta en `command.stderr`.

Comprobado el 2026-12-07 (Entrega 9):

- Base integrada `main` = `4f5460695ef4c4e62d986fad499e6c83dd7053be` (merge de E8) con CI verde
  (run 47844257373); rama de trabajo `entrega-9-validacion-demo`.
- `bash scripts/linux-launcher.sh` (`make up`) instala y arranca la consola en `127.0.0.1:8501`
  como usuario ordinario; verificado desde un `git clone` local sin `.venv` ni `var/`, con `/` y
  `/api/v1/system/health` a `200` y segunda ejecución idempotente.
- `python scripts/demo_walkthrough.py prepare` genera la demo pública desde una captura real de laboratorio
  (veth en `unshare -rnm`, `tcpdump`, `zeek -C`): 1 sesión, 4 flujos, 11 features, `ml: ok` con el
  bundle instalado; PCAPNG verificado con `editcap` y reproceso.
- cgroups v2: `cgroup2fs` unificado, gestor de usuario de systemd activo, `systemd 262` (≥ 254,
  requisito de `--expand-environment=no`); `stat -fc %T /sys/fs/cgroup` → `cgroup2fs`;
  `/sys/fs/cgroup/cgroup.controllers` → `cpuset cpu io memory hugetlb pids rdma misc`. El scope
  propio queda en `/user.slice/user-1001.slice/user@1001.service/app.slice/aigate-<id>.scope`.
- Corpus íntegro: `sanitize_dataset.py verify` → 98 manifiestos v2, 0 fallos.
- `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough` → `PASS 20/20` con
  `helper_version` `e4bb55d55e63d4c1` (idéntica a la del helper instalado en `/etc/aigate/enforcer.version`).
- El host no permite `sudo` sin contraseña desde la sesión del agente; el laboratorio userns no
  tiene egreso (D-051). Ambas cosas bloquean la validación con un cliente de IA real.
- `zeek 9.0.1`, `tcpdump 4.99.6`, `nftables 1.1.7`, `iproute2 7.2.0`, `Python 3.14.8` siguen siendo
  las versiones efectivas; `chromium` disponible para verificación visual.

Comprobado el 2026-12-09 (cierre de la migración de la consola):

- Rama de entrega `refactor/react-controlled-migration-pr` en `afd8a31`; CI real
  (run 48400374829 en `8e737ef`) con 8 jobs, ubuntu y windows, y E2E con Chromium real.
- Una sola interfaz: `bash scripts/linux-launcher.sh` (`make up`) deja el servidor único en
  `http://127.0.0.1:8501` (API `/api/v1` + SPA compilada en `frontend/dist`). Health real:
  `GET /api/v1/system/health` (devuelve `instance_id`); no hay endpoint de salud fuera de `/api/v1`.
- El artefacto se compila con `make bundle` (`npm run build`, escribe
  `frontend/dist/aigate-build.json`) y se valida con `make bundle-check`
  (`make bundle-check`, o `.venv/bin/python -m aigate.api --check-bundle`: 0 íntegro, 3 ausente, 4 incoherente, 5 obsoleto),
  sin Node.
- Matriz de paridad: 68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED sobre 76 filas
  (`docs/refactor/MIGRATION_MATRIX.md`). BLOCKED: F40 (launcher Windows real), Q08
  (multiplataforma Windows/WFP), X02 (corpus privado E4) y X03 (bundle E5).
- Visual: 11 estados × 4 viewports = 44 capturas contra las congeladas de T00, con criterio
  estructural/geométrico y no píxel a píxel (`docs/refactor/VISUAL_PROTOCOL.md`).
- Tutoriales: 10 recorridos / 88 pasos declarados, 87 ejecutados en Chromium; el paso
  `r-conflict` exige un 409 real y queda declarado en `DEFERRED.md`.
- Enforcement acreditado dentro del laboratorio userns sin sudo (nftables del kernel, 20
  comprobaciones). Sigue pendiente la frontera sudo/sudoers con el helper instalado por root, el
  enforcement Windows/WFP por named pipe y `systemd-run` real.

## 8. Estado documental

La Entrega 1 se completó según el prompt maestro, cuyos artefactos no están versionados en este repositorio; el contexto para retomar el proyecto es este documento, `README.md` y `docs/HANDOFF.md`. No se deben inventar documentos de planificación que no existan.

La Entrega 2 deja creados `PROJECT_CONTEXT.md`, `PROJECT_STATUS.md`, `DECISIONS.md` y `HANDOFF.md`, y actualiza `README.md`. También incorpora `Makefile`, `.pre-commit-config.yaml`, `.github/workflows/tests.yml`, `requirements-dev.txt` y los tests de infraestructura. Los documentos de entregas posteriores (`PROJECT_SPEC.md`, `ARCHITECTURE.md`, `DATASET_CARD.md`, `MODEL_CARD.md`, `TEST_PLAN.md`, `DEMO_RUNBOOK.md`) se crearán cuando exista contenido real que documentar.

La sub-entrega 3.1 añade `DATA_CAPTURE.md`, que contiene el diseño experimental completo y **no** datos. El 2026-11-18 el usuario aprobó las propuestas P-01…P-08 y P-10, rechazó P-09 y seleccionó ISCXVPN2016 Non-VPN; esas decisiones están registradas como D-013…D-020 en `DECISIONS.md`.

La recogida del 2026-12-01 añade `DATASET_CARD.md` con datos reales y D-021. La muestra externa ISCXVPN2016 Non-VPN sigue sin obtenerse, por lo que la sub-entrega 3.3 permanece abierta. La Entrega 5 añade `MODEL_CARD.md`. La Entrega 8 añadió `DASHBOARD.md` y `DESIGN_SYSTEM.md`. La **Entrega 9** añade `DEMO.md` (runbook de la demo pública, que cubre la función prevista de `DEMO_RUNBOOK.md`), `VALIDATION.md` (capacidades demostradas, evidencias, fallos y límites: cubre la función prevista de `TEST_PLAN.md`) y `PROCESS_IDENTITY.md` (identidad de ejecución por cgroups v2). `docs/evidence/e9/` contiene las evidencias sanitizadas. No se crean documentos de planificación adicionales.

El cierre de la migración (T18) añade `FRONTEND_GUIDE.md` (guía del cliente vigente: estructura, tablas «quiero cambiar X → archivo Y», fronteras y arneses) y `frontend/AGENTS.md` (reglas operativas para editar el cliente). `docs/DASHBOARD.md` y `docs/DESIGN_SYSTEM.md` se conservan como historia de la consola de E8; el registro de la campaña está en `docs/refactor/`.

## 9. Documentos relacionados

- `docs/PROJECT_STATUS.md` — estado por componente, validaciones y pendientes.
- `docs/DECISIONS.md` — decisiones arquitectónicas y explicación aplicada.
- `docs/DATA_CAPTURE.md` — diseño experimental del dataset (Entrega 3): clientes, costes, aislamiento, captura, escenarios, etiquetado, manifiestos y riesgos.
- `docs/DATA_PROCESS.md` — pasos reproducibles desde las capturas aceptadas hasta el artefacto de features (cierre de E3 y Entrega 4) y el modelo (Entrega 5, §12): `sanitize_dataset.py`, `make features`, `make train`, inferencia y verificación.
- `docs/MODEL_CARD.md` — modelo de E5: protocolo, métricas, D-036, proveedor no visto, limitaciones y contrato para E6.
- `docs/DEMO.md` — demo pública E9 desde captura real: requisitos, comando, artefactos y límites.
- `docs/VALIDATION.md` — E9: qué está demostrado, con qué evidencia, fallos corregidos y condiciones de validez.
- `docs/PROCESS_IDENTITY.md` — cgroups v2: contrato de identidad, estados, operación y relación con el enforcement.
- `docs/POLICY.md` — motor de políticas de E6: reglas, precedencia, evidencia y ámbito, aplicabilidad para E7, simulación, revisiones y CLI; aplicación E7/E7.1 (§10) y su consumo desde la consola (§11).
- `docs/DASHBOARD.md` — histórico: consola de E8 (arquitectura, fuentes, reglas, revisiones, simulación, aplicación, idempotencia, verificación, pruebas y limitaciones); su superficie se sustituyó por el cliente React/TypeScript en T17.
- `docs/DESIGN_SYSTEM.md` — identidad visual «Abrigo burdeos»: texturas originales y hashes, tokens, superficies, estados, contraste y anchos. Su implementación vigente son `frontend/src/styles/tokens.css`, `frontend/src/styles/themes/burgundy.css`, `frontend/src/styles/typography.css` y `frontend/src/styles/globals.css`.
- `docs/FRONTEND_GUIDE.md` — guía del cliente vigente: estructura real, tablas «quiero cambiar X → archivo Y» y fronteras con su prueba.
- `docs/TOURS.md` — tutoriales interactivos: contenido, anclajes, motor y verificación en navegador.
- `docs/HANDOFF.md` — reanudación y recuperación del entorno.
- `README.md` — presentación, estructura, instalación y estado.

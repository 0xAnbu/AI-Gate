# BASELINE — punto de partida de la refactorización

> Evidencia del estado real antes de tocar arquitectura. Spec: issue #11. Mandato: `REFACTOR.md` (§1).
> Última verificación: 2026-12-08, sobre `main` = `1f8e06b`.

## 1. Punto de partida

| Dato | Valor |
|---|---|
| Repositorio | `0xAnbu/AI-Gate` |
| Commit base | `1f8e06b` — merge del PR #10 (`feature/windows-portability`) |
| Rama de trabajo | `refactor/desacoplamiento-frontend-backend` |
| Python | `requires-python >=3.14`; entorno de referencia 3.14.8 |
| Dependencias de ejecución | `joblib 1.6.0`, `numpy 2.5.4`, `pandas 3.1.1`, `PyYAML 6.0.3`, `scikit-learn 1.9.1`, `streamlit 1.67.0` |
| Frontend | **no existe**: sin `package.json`, sin `node_modules`, sin bundler. `tour_runtime.js` es JS a mano empaquetado como *package-data* |
| Node/npm en el equipo de referencia | **ausentes** (`docs/PROJECT_CONTEXT.md:235`, `docs/DATA_CAPTURE.md:121`) |
| CI de referencia | `.github/workflows/tests.yml`, job `quality`, matriz `ubuntu-latest` + `windows-latest` |
| Código Python | 23.235 líneas en `src/aigate/`; 6.868 en `src/aigate/dashboard/` |

## 2. Línea base ejecutable

Comandos reales del repositorio, no inventados:

```bash
# Local (crea .venv con las dependencias fijadas)
bash linux-launcher.sh            # idempotente; luego sirve la consola
make check                        # ruff check + ruff format --check + pytest
make test                         # .venv/bin/python -m pytest

# CI (lo que de verdad se valida hoy)
ruff check src tests scripts fixtures
ruff format --check src tests scripts fixtures
python -m pytest
pwsh ./windows-launcher.ps1 -WhatIf    # solo windows-latest
```

Estado verificado:

- **CI en verde** sobre `main` (`1f8e06b`): última ejecución del workflow `tests`, `main`, `success` (Linux y Windows).
- **Local no ejecutable en este equipo**: no existe `.venv` y el intérprete del sistema no tiene las dependencias (`ModuleNotFoundError: No module named 'sklearn'`, parando en `tests/integration/test_e9_demo.py`). La línea base se acredita, por tanto, en CI; cualquier sesión que quiera ejecutar la suite en local debe crear el entorno con los comandos de arriba.
- Recuento de pruebas: el caché de la última recolección (`.pytest_cache/v/cache/nodeids`) registra **602** identificadores; incluye ejecuciones sobre `fixtures/workspace/` y `data/work/`. Las cifras de la documentación están obsoletas y en conflicto entre sí: `README.md:339` y `docs/CONFIG.md:176` dicen 25, `docs/PROJECT_STATUS.md:342` dice 107, `docs/HANDOFF.md:33` dice 334. Fijar el recuento real es tarea del ticket de CI.

## 3. Inventario del núcleo (`src/aigate/`)

Ningún paquete del núcleo importa Streamlit. Streamlit solo aparece en `dashboard/` (`app.py`, `rules.py`, `state.py`, `theme.py`, `tour.py`, `traffic.py`).

| Paquete | Responsabilidad | Símbolos públicos principales |
|---|---|---|
| `capture` | PCAP/PCAPNG → `conn.log`, artefactos de sesión Zeek, manifiestos v1/v2, contrato de rutas y procedencia, inventario, captura Windows (Pktmon/ETW) | `manifest.*`, `migrate.*`, `inventory.*`, `pcap2conn.iter_packets`, `provenance.classify_*`, `routes.load_contract`, `integrity.*`, `backfill.*`, `wincapture`, `winobs` |
| `features` | Filas Zeek → 11 features de flujo, dirección, calidad, export de artefactos | `schema.MODEL_FEATURES`, `dataset.*`, `direction.classify_direction`, `export.main`, `quality.*`, `zeek.*`, `windows.retrospective_counts` |
| `models` | Bundle de random forest: entrenamiento, evaluación, inferencia | `inference` (`--describe`, `--input`), `train.main`, `evaluation.Protocol` |
| `policy` | Motor determinista + ML, almacén de revisiones, evidencias de evento, CLI | `api.load_source/ml_evidence/run_monitor/run_simulate/run_plan/run_validate`, `store.PolicyStore/Revision/RevisionConflict`, `engine.SELECTOR_TABLE/match_rule/assess_revision`, `events.*`, `rules.parse_rule/validate_rules` |
| `enforcement` | Traducción a nftables/WFP, helper privilegiado, acreditación de ámbito, cliente no privilegiado, laboratorio E7 | `client.EnforcementClient/SudoTransport/LocalTransport`, `helper.Enforcer`, `nft.plan_digest`, `scope.accredit/PinnedScope/recheck`, `engine.select`, `engine_nft.NftEngine`, `wfp`, `winpipe`, `winhelper`, `demo.*` |
| `execution` | Identidad verificable del contexto de ejecución (cgroup v2 / Job Object) | `build_record/load_record/verify/save_record/STATUSES`, `cgroup.detect/scope_command`, `winidentity`, CLI `launch|verify|show|stop` |
| `platform` | Única costura de sistema operativo | `name/backend/capabilities/current_uid/elevated/sandboxed/run_dir/process_*`, `locks.*`, `winjob`, `winproc` |

## 4. Capa de consola (`src/aigate/dashboard/`)

| Archivo | Líneas | Qué es | Lógica no visual que contiene hoy |
|---|---|---|---|
| `__main__.py` | 56 | Contrato de arranque `python -m aigate.dashboard` → `execv streamlit run` | Rechazo de dirección no loopback y de ejecución elevada; `chdir(ROOT)` |
| `app.py` | 111 | Marco: `set_page_config`, navegación, precondiciones | `st.session_state["network_ops_disabled"]`; nodos HTML de laboratorio y plataforma |
| `services.py` | 963 | **Ya libre de Streamlit**: capas de aplicación para fuentes, MONITOR/SIMULATE, identidad de revisión, orquestación | `ConsoleConfig.from_env`, rutas y variables de entorno, `available_sources/load_traffic/store_upload` (5 MiB, lista de extensiones, nombre por hash), `monitor/simulate/simulation_key/stale_reasons`, `ref_identity`, `correlate`, `agent_identity`, `readiness/blocking`, `Console.prepare/confirm/dispatch/refresh_status`, `filter_decisions/replay_*`, `capabilities` |
| `operations.py` | 367 | **Ya libre de Streamlit**: journal persistente | TTL de confirmaciones, `prepare/consume/invalidate`, una petición por confirmación, `dispatch` idempotente con cerrojo de envío, `unresolved`, mapeo de resultados |
| `verification.py` | 282 | **Ya libre de Streamlit**: verificación independiente de conectividad | Sondas de laboratorio, `expectations/verdicts/baseline_for/is_current`, veredicto de cinco valores, estabilidad de token |
| `rules.py` | 1832 | Vista de reglas (borrador, revisiones, simulación, aplicación, historial) | **Mutaciones del almacén** (`_submit_rule`), captura y re-aplicación de conflictos, reconocimiento de regla sin selectores, `expected_version`, preparación de confirmación y reconocimiento `removes_all`, reintento de operación no resuelta, gating de readiness, panel de evidencias |
| `traffic.py` | 746 | Vista de tráfico | Resolución de fuente/manifiesto/modelo, deduplicación de upload por `file_id`, invalidación de caché al recargar fuente, estado de paginación y filtros |
| `state.py` | 102 | Pegamento de Streamlit | `cache_resource` (un `Console` por proceso), `cache_data` con clave por mtime+tamaño |
| `theme.py` | 206 | Sistema de diseño «abrigo burdeos» | Escapado y constructores de HTML (tablas, kv, badges, callouts), hashes de `assets.json` |
| `tour.py` | 176 | Motor de tutoriales E10 | Validación de contenido (identificadores, clics seguros, cobertura), serialización de configuración |
| `tour_content.py` | 2026 | **Datos**: 87 features, objetivos, clics seguros, tutoriales | Contrato de cobertura; los selectores son clases DOM de Streamlit (`.st-key-*`) |
| assets | — | `aigate.css` 47,8 KB, `tour_runtime.js` 34,2 KB, `static/*.webp` ~1,3 MB, `assets.json` | Manifiesto sha256; variables CSS duplican `.streamlit/config.toml` |

**Solo tienen hogar dentro de `dashboard/`:** el journal de operaciones, `ConsoleConfig` y su parseo de entorno, `readiness/blocking/correlate/agent_identity`, `store_upload`, la orquestación `prepare/confirm/dispatch`, toda la verificación independiente, la mutación del editor de reglas con su UX de conflicto, el motor y runtime de tutoriales, la capa de tema/HTML y las claves de caché por versión.

## 5. Pantallas y flujos actuales

- Rutas: `/trafico` y `/reglas` (`app.py:74-88`, `tour_content.py:32`), con barra lateral de marca, navegación y tarjeta de plataforma.
- `/reglas`: pestañas en query string (`st.tabs(..., bind="query-params")`), editor de borrador con campos `ed_*`, diálogos modales de guardar/restaurar/borrar/conflicto, preparación y confirmación de aplicación, panel de evidencias, historial de operaciones.
- `/trafico`: panel de fuentes y upload, filtros por dimensión y ventana temporal, tabla paginada, detalle de evento, replay y contexto de ejecución.
- Tutoriales con progreso, cobertura validada por `scripts/tour_matrix.py --check`.
- Diálogos y modales por `st.dialog` sobre `st.session_state` (`confirm_id`, `editor_open`); recargas por `st.rerun()`.

## 6. Acoplamiento a Streamlit (lo que hay que sustituir)

1. `dashboard/__main__.py:26-41` — `execv streamlit run` como contrato de arranque público.
2. `app.py:13` `set_page_config`; `app.py:74-88` `st.navigation`/`st.Page`/`page_link` (URLs del producto).
3. `app.py:91,100` `st.get_option("server.address")` y `server.enableStaticServing`: precondiciones leídas de la configuración de Streamlit.
4. `state.py:19,25,78` `cache_resource`/`cache_data` como caché de aplicación.
5. `theme.py:75` CSS inyectado con `unsafe_allow_html`; `theme.py:119,265` `st.html` para cada fragmento visual.
6. `tour.py:175-176` `st.container(key="tour-host")` + `st.iframe` puente hacia `tour_runtime.js`, que depende de clases `.st-key-*` (`tour_content.py:510`).
7. `rules.py:1824` estado de pestañas en query string; `rules.py:210-516` `st.dialog`; `rules.py:196-660` `st.rerun`.
8. `rules.py:94` + `app.py:97` el único cerrojo de botones de red: `network_ops_disabled`.
9. `traffic.py:163-177` uploader con deduplicación por `file_id`; `traffic.py:637` recarga que limpia la caché de `state`.
10. `state.py:95,101` cola de mensajes flash en `session_state`.
11. Superficie de `session_state`: `ed_*`, `src_id`, `manifest_agent`, `use_model`, `monitor_ref`, `sim_base`, `sim`, `conflict`, `confirm_id`, `last_op`, `evidence_id`, `t_page`, `detail_event`, `f_*`, `tab`, `upload/_uploaded`, `_flash`, `network_ops_disabled`.
12. `.streamlit/config.toml` contiene la política de seguridad efectiva (loopback, XSRF, CORS, `allowedHosts`, static serving, tema) y se lee en tiempo de ejecución.
13. `logging`/`st.error` como canal de errores de aplicación.

## 7. Contratos externos que no pueden romperse

| Entrada | Comando y parámetros | Expectativa |
|---|---|---|
| Makefile | `make up` → `bash linux-launcher.sh`; `dashboard`; `dashboard-lab` (8599); `install`; `install-dev`; `lint`; `format`; `format-check`; `test`; `check`; `features`; `train`; `clean` | `PYTHON ?= .venv/bin/python` |
| Linux | `bash linux-launcher.sh [--port N] [--no-demo] [--force-demo] [-h]` | puerto 1024-65535; rechaza root; rechaza checkout no escribible; `.venv` reutilizado salvo cambio de hash de requisitos; `pip check`; sondas de `zeek`/`tcpdump`/`ip`; `policy init`; journal; `scripts/e9_demo.py prepare`; termina con `exec python -m aigate.dashboard --port N` |
| Windows | `powershell -ExecutionPolicy Bypass -File windows-launcher.ps1 [-Port 8501] [-NoDemo] [-ForceDemo] [-PythonCommand X] [-WhatIf]` | rechaza no-Windows y elevación (salvo `-WhatIf`); delega en `scripts/windows/{install,lab,run}.ps1`; `run.ps1 -Transport pipe` |
| Consola | `python -m aigate.dashboard [--address 127.0.0.1] [--port 8501]` | dirección no loopback → `SystemExit`; elevación no sandboxed → `SystemExit` |
| Salud e identidad | `HEALTH_PATH="/_stcore/health"` (`linux-launcher.sh:36`); PID escuchando vía `ss -ltnp` y coincidencia de `/proc/<pid>/cmdline` con `dashboard/app.py` | detección de «ya en marcha» y de «puerto ocupado por nosotros» |
| `policy` CLI | `python -m aigate.policy {init,status,rule add|update|rm|enable|disable,import,draft,validate,save,history,show,diff,restore,plan,selectors,monitor,simulate}` | 0 ok, 1 reglas inválidas, 2 almacén/referencia o guardado sin cambios, 3 conflicto de revisión, 4 evidencia inválida |
| `execution` CLI | `python -m aigate.execution {launch,verify,show,stop}` | 0 acreditado, 1 no acreditado, 2 registro/entorno, 3 no soportado, 4 lanzamiento sin acreditar |
| Demo | `python scripts/e9_demo.py prepare [--out DIR] [--force]` / `clean` | exactamente una línea JSON por stdout; idempotente |
| Entorno | `AIGATE_POLICY_STORE`, `AIGATE_CONSOLE_DIR`, `AIGATE_ENFORCER_TRANSPORT`/`AIGATE_TRANSPORT` (`sudo|userns-lab|pipe`), `AIGATE_ENFORCER_LAB_CONFIG`, `AIGATE_LAB_RUN_DIR`, `AIGATE_EXECUTION_RECORD` | rutas absolutas; transporte por defecto `sudo` en Linux y `pipe` en Windows |
| Rutas por defecto | `var/policy`, `var/console`, `var/demo`, `/run/user/<uid>/aigate-e7` (en Windows la ausencia de `/run` obliga a `<console>/run`), `models/flow-classifier`, `data/processed`, `data/manifests/v2`, `fixtures/policy`, helper `/etc/aigate/enforcer.json` y `C:/ProgramData/AIGate/enforcer.json` | sin cambios |
| Puertos | consola 8501, laboratorio 8599, fixtures de laboratorio `10.203.7.1:18080`/`18443` | sin cambios |

## 8. Formatos persistidos

| Ruta | Contenido |
|---|---|
| `var/policy/` | `state.json` (head, seq, borrador `{base, version, rules[]}`, `installed_revision: None`, `effective_state: not_applied`), `revisions/rNNNN.json` (`id, seq, parent, created_at, message, restored_from, rules[], digest`) con escritura atómica por `tmp`+`fsync`+`os.replace`, y `lock` |
| `var/console/` | confirmaciones (`kind ∈ apply|rollback|cleanup|rebind`, `request_id: e8-<id>`, contexto con namespace, proceso, token, `digest`, `plan_digest`, `entries`, `preview`, `removes_all`, TTL 900 s), operaciones (`state`, `attempts[]`, `response`, `transport_error`, `resolved_at`), `operations/<id>.send`, `evidence/`, `status.json`, `recoveries.json`, `uploads/`, `run/`, `execution.json` |
| `data/` | `raw/<session>/session.pcap`, `processed/<session>/zeek/*.log`, `processed/features/{features.tsv,context.tsv,summary.json}`, `processed/dataset_sessions.tsv`, `manifests/<session>.yaml` y `manifests/v2/` (manifiesto de sesión con hashes de pcap y logs) |
| `models/flow-classifier/` | `model.joblib`, `metadata.json` (bundle 1, `model_version`, umbral 0,5, contrato de 11 features, hashes, `self_check`), `evaluation.json`, `splits.tsv` |
| `config/` | `routes.yaml` (contrato de rutas de agente) y `provenance-rules-v1.yaml` |
| `fixtures/` | `policy/events-*.json`, `agent_probe.py`, `fixture_server.py`, `enforcement/`, `prompts/`, `workspace/` |

## 9. Capacidades por plataforma

| Concern | Linux | Windows | Detección |
|---|---|---|---|
| Identidad de ejecución | cgroup v2 (`systemd-run --user --scope`) | Job Object | `execution.backend_support()` → `Support(ok, reason)` |
| Ámbito de aislamiento | network namespace | SID dedicado | `enforcement/scope.py`, `enforcement/wfp.py` |
| Enforcement | nftables `inet aigate_policy` | WFP (`Fwpuclnt.dll`) | `enforcement.engine.select(config)` |
| Transporte del helper | stdio de `/usr/local/libexec/aigate-enforcer` vía sudo | Named Pipe `\\.\pipe\aigate-enforcer` | `services.build_transport` / `default_transport()` |
| Captura | `tcpdump`/Zeek | Pktmon → PCAP → Zeek; tabla de conexiones + ETW | `platform.capabilities()` |
| Elevación y sandbox | `geteuid()`, `/proc/self/uid_map` | `winproc.elevated()` | `platform.elevated/sandboxed` |
| Cerrojos y confianza | `fcntl`; propietario y permisos sin symlink | `msvcrt`; ACL/DACL | `platform/locks.py`, `platform.trust_problem` |

La consola expone hoy estas capacidades en la tarjeta lateral (`app.py:48-63`) con las etiquetas Plataforma, Transporte, Ejecución, Enforcement y Ámbito.

## 10. Documentación y estado del proyecto

`docs/PROJECT_CONTEXT.md` (mapa y entorno), `PROJECT_STATUS.md` (aceptación por entrega), `DECISIONS.md` (registro tipo ADR, D-001…), `HANDOFF.md` (instalación privilegiada y procedimientos de laboratorio), `WINDOWS_HANDOFF.md`, `DASHBOARD.md`, `DESIGN_SYSTEM.md`, `TOURS.md` + `TOUR_COVERAGE.md`, `POLICY.md`, `PROCESS_IDENTITY.md`, `DEMO.md`, `VALIDATION.md`, y los documentos de datos y modelo.

Evidencias visuales atadas a la interfaz actual: `docs/evidence/e8/*.webp` (19 capturas), `docs/evidence/tour/*`, `docs/demo/AIGate-e8-interactive.html` (generado por `scripts/build_interactive_demo.py`).

## 11. Discrepancias detectadas entre documentación y código

1. Recuentos de pruebas contradictorios y obsoletos (`25` en `README.md:339` y `docs/CONFIG.md:176`, `107` en `docs/PROJECT_STATUS.md:342`, `334` en `docs/HANDOFF.md:33`) frente a 602 identificadores en la última recolección cacheada.
2. `README.md:335` documenta como directorio de trabajo `~/Opencode/repos/aigate`, distinto del clon actual.
3. `docs/PROJECT_CONTEXT.md` describe el estado hasta E8/E9; la portabilidad Windows (E9/PR #10) ya está integrada en `main` y no aparece reflejada en el mapa del repositorio.
4. Los selectores de los tutoriales dependen de clases DOM internas de Streamlit (`.st-key-*`), acoplamiento que `docs/TOURS.md` no declara como deuda.
5. `docs/DESIGN_SYSTEM.md` presenta el sistema como contrato de CSS, pero su implementación efectiva pasa por HTML generado desde Python (`theme.py`), no por una hoja de componentes.

## 12. Riesgos de acoplamiento ordenados por impacto

1. La salud y la identidad de instancia son específicas de Streamlit (`/_stcore/health`, coincidencia con `dashboard/app.py`): ambos launchers pierden «ya en marcha» y «puerto ocupado por nosotros».
2. `python -m aigate.dashboard` es el contrato de arranque público de Makefile, launchers, `run.ps1` y pruebas.
3. La política de seguridad vive en `.streamlit/config.toml` y se lee en caliente: al sustituir el servidor hay que reestablecerla explícitamente.
4. Los tutoriales se montan sobre el DOM de Streamlit.
5. Todo el render es HTML construido a mano con CSS global de 47,8 KB y assets servidos por `enableStaticServing`.
6. La orquestación confirmar/enviar asume la semántica de recarga de Streamlit.
7. `ConsoleConfig.from_env` y `store_upload` son la única frontera de confianza frente a rutas elegidas por el navegador.
8. La puerta de readiness previa a una mutación de red se aplica hoy en la vista (`network_ops_disabled`); un `disabled` de React no es un control.
9. `test_dashboard_ui.py`, `test_dashboard_tour.py` y `test_dashboard_execution.py` dependen de AppTest, `proto.body` y `at.get("iframe")`: desaparecen con Streamlit.
10. Los artefactos de demostración y evidencia incrustan la interfaz actual.

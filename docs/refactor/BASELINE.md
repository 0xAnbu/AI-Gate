# BASELINE — referencia congelada de AIGate

> Documento vivo de la migración. **No es un plan**: es el índice de hechos verificados contra los
> que se medirá cada ticket. Cada afirmación cita el fichero y el símbolo del que sale.
> Autoridad de comportamiento: `origin/main` en el SHA congelado (§1). Autoridad de diseño:
> `docs/demo/AIGate-e8-interactive.html` y `docs/evidence/e8/` (§9). PR #29 **no** es autoridad (§2).

## 1. Fuente de verdad congelada

| Dato | Valor | Cómo se comprobó |
|---|---|---|
| SHA congelado | `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c` | `git rev-parse HEAD` en baseline e impl |
| Commit | «Merge pull request #10 from 0xAnbu/feature/windows-portability» | `git log --oneline -1` |
| Baseline (inmutable) | worktree `/home/kali/Development/wt/aigate-baseline`, HEAD **detached** en el SHA | `git -C … rev-parse HEAD` |
| Implementación | worktree `/home/kali/Development/wt/aigate-impl`, rama `refactor/react-controlled-migration` en el mismo SHA | `git rev-parse --abbrev-ref HEAD` |
| Igualdad de árbol | impl ≡ baseline (delta de 0 ficheros) | `git diff --stat 1f8e06bc…` sin salida |
| Candidato | worktree `/home/kali/Development/wt/aigate-candidate`, HEAD detached `9fca40c1b9592ee1e5a971e800a02e64f57dc8b9` | `git rev-parse HEAD` |

Reglas de la congelación (de `INVARIANTS.md` y del handoff del coordinador, no reinterpretadas):

- El baseline **no se modifica**: ni ficheros, ni ramas, ni HEAD. Es un checkout detached de solo lectura.
- Todo trabajo nuevo nace de `origin/main` = SHA congelado. No hay merges a `main`, ni force push,
  ni reescritura del baseline.
- Un escritor por worktree. Los cambios fuera del ámbito del ticket exigen autorización registrada
  por el coordinador.
- Evidencias fuera del repositorio: `/home/kali/Development/.aigate-evidence/T00`.

El checkout congelado **no** es el árbol de trabajo del usuario
(`/home/kali/Development/Firewall/AI-Gate`, que está en la rama de la PR #29): ningún comando de
esta campaña debe ejecutarse allí.

## 2. PR #29 — identidad y papel

| Dato | Valor |
|---|---|
| Número | 29 |
| Rama cabeza | `refactor/desacoplamiento-frontend-backend` |
| SHA cabeza | `9fca40c1b9592ee1e5a971e800a02e64f57dc8b9` («feat(frontend): navegación completa con las siete vistas») |
| Base | `main` (`1f8e06bc…`) |
| Estado | OPEN |
| Delta bruto | 331 ficheros, +42 570 / −10 281 líneas (`git diff --stat origin/main..HEAD`) |

Papel: **solo fuente de candidatos**. Nunca referencia visual ni funcional, nunca se fusiona
completa, nunca se modifica desde la campaña. Se reutilizan únicamente commits o fragmentos
revisados de forma independiente; la auditoría de qué es reutilizable es de T01, no de este
documento. `MIGRATION_MATRIX.md` cita rutas de la PR #29 marcadas `[candidato]`: indican *dónde*
existe algo parecido, **no** que su comportamiento sea aceptable.

Hechos estructurales de la PR #29 relevantes para el inventario (solo rutas y deltas, sin valorar
contenido): añade `frontend/` (Vite/React/TS, `frontend/package.json`, `frontend/e2e/console.spec.ts`,
`frontend/openapi/openapi.json`), `src/aigate/api/**` (15 ficheros) y `src/aigate/application/**`
(14 ficheros), y **elimina** todo `src/aigate/dashboard/*` salvo `__init__.py` y `__main__.py`
(`git diff --name-status origin/main..HEAD -- src`).

## 3. Modos de ejecución reales

Todo lo que sigue existe en el SHA congelado. Lo que no aparece aquí no existe.

### 3.1. Makefile (`Makefile`, targets `PHONY`)

| Target | Comando efectivo | Requisitos |
|---|---|---|
| `install` / `install-dev` | `pip install -e .` (+ `-r requirements-dev.txt`) | Python ≥ 3.14 |
| `lint` / `format` / `format-check` / `test` / `check` | `ruff check src tests scripts fixtures` / `ruff format …` / `python -m pytest` | `.venv` |
| `features` | `python -m aigate.features.export` | datos del laboratorio en `data/` |
| `train` | `python -m aigate.models.train` | artefacto de features; publica en `models/flow-classifier/` |
| `up` | `bash linux-launcher.sh` | sin sudo |
| `dashboard` | `python -m aigate.dashboard` → `streamlit run app.py --server.address 127.0.0.1 --server.port 8501` | ninguna privilegiada |
| `dashboard-lab` | `python scripts/userns_lab.py serve --port 8599` | `unshare -rnm` + `nft` |
| `pre-commit-install` / `pre-commit` | `pre-commit install|run --all-files` | — |
| `clean` | borra `.pytest_cache .ruff_cache build dist src/*.egg-info` | — |

### 3.2. Lanzadores de un comando

| Plataforma | Fichero | Puntos de entrada | Garantías declaradas |
|---|---|---|---|
| Linux | `linux-launcher.sh` (347 líneas) | `bash linux-launcher.sh [--port N] [--no-demo] [--force-demo]`; instalación, `scripts/demo_walkthrough.py prepare`, arranque | sin `sudo`, sin contraseña, sin reglas de red; idempotente; reutiliza `.venv`, `var/policy`, `var/console`, `var/demo/`; detecta `zeek`/`tcpdump`/`ip` (avisa de `nft`) y no instala nada |
| Windows | `windows-launcher.ps1` (372 líneas) + `scripts/windows/*.ps1` (`install`, `lab`, `run`, `install-helper`, `smoke-test`, `uninstall`, `etw_collect`) | `pwsh -File windows-launcher.ps1 [-Port N] [-NoDemo] [-ForceDemo] [-WhatIf]` | sin Administrador; delega en `install.ps1`/`lab.ps1`/`run.ps1`; `-WhatIf` no modifica nada; el helper privilegiado es un paso aparte (`install-helper.ps1`) |

### 3.3. CLI publicadas

| Comando | Superficie | Documento |
|---|---|---|
| `python -m aigate.dashboard [--address A] [--port N]` | solo loopback; rechaza elevación fuera de sandbox (`__main__.command`) | `docs/DASHBOARD.md` §2 |
| `python -m aigate.policy [--store DIR] [--format json\|text] <orden>` | `init, status, draft, history, selectors`, `rule add/update/rm/enable/disable`, `import`, `validate`, `save`, `show`, `diff`, `restore`, `plan`, `monitor`, `simulate` | `docs/POLICY.md` §8 (códigos de salida 0–4) |
| `python -m aigate.execution {launch,verify,show,stop}` | cgroups v2 + `systemd-run --user --scope` | `docs/PROCESS_IDENTITY.md` |
| `python -m aigate.models.inference [--describe\|--input F]` / `python -m aigate.models.train` | bundle y entrenamiento | `docs/MODEL_CARD.md` |
| `python -m aigate.features.export` | dataset de features privado | `docs/FEATURES.md` |
| `python -m aigate.enforcement.helper` (`helper.main`) | helper privilegiado: una petición JSON por stdin, una respuesta por stdout | `docs/POLICY.md` §10.2 |

Solo `dashboard`, `policy` y `execution` tienen `__main__.py`; el resto son módulos con `main()`.

### 3.4. Scripts operativos (no producto)

Inventario completo (criterio: **todos** los ficheros de `scripts/` — 19 `.py`/`.sh` medidos con
`ls scripts/*.py scripts/*.sh | wc -l` — más los 7 de `scripts/windows/`), con la función pública
donde se conoce: `lab_demo.py` (recorrido del laboratorio de red sin consola), `lab_userns.py`, `userns_lab.py`
(`serve`, `walkthrough`), `demo_walkthrough.py` (`prepare`/`clean`), `model_error_report.py`,
`tour_browser_check.py`, `tour_matrix.py`, `build_interactive_demo.py`, `extract_abrigo_assets.py`
(`--check`), `sanitize_dataset.py`, `capture_session.sh`, `lab_session.sh`, `dataset.sh`,
`lab_setup.sh`, `enforcer_install.sh`, `_dataset_review.py`, `_isolate_capture_data.sh`,
`_session_user.sh`, `_write_capture_manifest.py`.
`fixtures/`: `fixture_server.py` (HTTP del laboratorio), `agent_probe.py` (sonda dentro del namespace).

### 3.5. Integración continua

`.github/workflows/tests.yml`: matriz `ubuntu-latest` + `windows-latest`, Python `3.14`,
`pip install -r requirements-dev.txt`, `pip install -e .`, `ruff check`, `ruff format --check`,
`python -m pytest`, y en Windows además `./windows-launcher.ps1 -WhatIf`.

## 4. Dependencias y versiones fijadas

`pyproject.toml`: `requires-python = ">=3.14"`; dependencias directas `joblib==1.6.0`, `numpy==2.5.4`,
`pandas==3.1.1`, `PyYAML==6.0.3`, `scikit-learn==1.9.1`, `streamlit==1.67.0`; extra `dev`
`pre-commit==4.7.0`, `pytest==9.2.0`, `ruff==0.17.5`, `setuptools==84.2.1`.
Ruff: `line-length = 100`, `target-version = "py314"`, reglas `E,F,I,B,UP`.

`requirements.txt` (runtime, árbol transitivo completo congelado): entre otros `uvicorn==0.54.0`,
`starlette==1.10.0`, `jsonschema==4.26.0`, `pyarrow==26.0.1`, `altair==6.3.0`, `protobuf==7.36.2`,
`pydeck==0.9.3`, `pandas==3.1.1`, `numpy==2.5.4`, `scipy==1.18.1`.

**Ausencias que condicionan la migración** (verificado con `rg -ni 'fastapi|pydantic'` sobre
`requirements.txt`, `pyproject.toml` y `src/`): el baseline **no** declara FastAPI ni Pydantic y
**no** expone ninguna API HTTP propia. `uvicorn`/`starlette` están presentes solo como dependencias
de Streamlit. Toda la superficie web del baseline es Streamlit (`src/aigate/dashboard/`).

## 5. Mapa de dependencias e imports (resumen)

Paquetes bajo `src/aigate/` y dirección real de dependencias internas (extraído del AST de cada
módulo; solo se listan aristas `aigate.*`):

```text
capture/  -> capture.{migrate,routes,integrity,provenance}, features.zeek        (sin aristas a la UI)
features/ -> capture.{inventory,integrity,migrate,routes}, features.{direction,windows,zeek,quality}, platform
models/   -> features.{dataset,direction,export,zeek,windows}, capture.{migrate,routes}, platform
policy/   -> capture.provenance, features.{dataset,direction,zeek}, models(inference), platform
enforcement/ -> platform, policy.store, enforcement.{helper,scope,nft,winpipe,engine}
execution/-> platform, enforcement.scope
dashboard/-> policy{,.api,.events,.rules,.store}, enforcement{,.client,.engine,.helper,.nft,.demo},
             execution, features.dataset, platform
```

Dependencias externas por capa:

| Capa | Terceros |
|---|---|
| `capture` | `jsonschema`, `PyYAML`, stdlib (`subprocess` para `tshark`/`tcpdump`/Zeek) |
| `features` | `numpy`, `pandas`, `pyarrow?`(TSV propio), `PyYAML` |
| `models` | `scikit-learn`, `joblib`, `numpy`, `pandas` |
| `policy` | `PyYAML`, `jsonschema` (manifiestos), `pandas` (replay) |
| `enforcement` | stdlib `ctypes`/`subprocess`; sin dependencias nuevas |
| `execution` | stdlib (`/proc`, `systemd-run`) |
| `dashboard` | `streamlit==1.67.0` (única dependencia de UI) |

Consecuencia práctica: `dashboard` es el único paquete que arrastra UI. `policy`, `enforcement`,
`execution`, `features` y `models` son importables y ejecutables sin Streamlit (lo demuestran
`tests/unit/test_policy_store.py`, `test_enforcement_contract.py`, `test_execution_identity.py`).

## 6. Catálogo de la consola (pantallas, estados y contratos)

Derivado de `src/aigate/dashboard/**` y contrastado con `docs/DASHBOARD.md`, `docs/DESIGN_SYSTEM.md`
y `docs/TOURS.md`. La fuente de selectores y de etiquetas es `src/aigate/dashboard/tour_content.py`
(`INVENTORY` 87 funcionalidades, `TARGETS` 92 claves, `SAFE_CLICKS` 6 selectores).

### 6.1. Marco común (`app.py`)

- `st.set_page_config(page_title="AIGate — Consola", layout="wide", initial_sidebar_state="expanded")`.
- Navegación con `st.navigation(pages, position="hidden")` sobre dos `st.Page`:
  **Tráfico** (`url_path="trafico"`, icono `:material/monitoring:`) y **Reglas**
  (`url_path="reglas"`, icono `:material/rule:`).
- Sidebar: marca (`brand`), etiqueta «Operaciones», `st.page_link` por vista en contenedores
  `st-key-nav-active-<vista>` / `st-key-nav-idle-<vista>`, y `st-key-sidebar-bottom` con dos nodos:
  `_lab_node` (título ∈ {«Helper sin consultar», «Helper no disponible», «Namespace acreditado»,
  «Helper responde»}; pie «Agente <agent>», «Efectiva: <rev>», «Consulta: <at>») y `_platform_node`
  («Plataforma <p> · transporte <t>», «Ejecución:», «Enforcement:», «Ámbito:»). Pie
  «AIGATE · E8 · LABORATORIO LOCAL».
- Estados de arranque: configuración inválida → callout `fail` «Configuración inválida: …» +
  `st.stop()`; escucha no loopback → callout `fail` y `session_state["network_ops_disabled"] = True`;
  sin `server.enableStaticServing` → callout `warn` (texturas no servidas).

### 6.2. Vista Tráfico (`traffic.py`)

| Zona | Elementos y claves | Textos de referencia |
|---|---|---|
| `theme.topbar` | chips: `MODO MONITOR` (ok), chip de fuente (`FIXTURE SINTÉTICO`/`FICHERO CARGADO`/`REPLAY HISTÓRICO`/`SIN FUENTE`), `LAB_DEMO · LABORATORIO`, `CONTEXTO <estado>`, `LOOPBACK · SIN PRIVILEGIOS` | — |
| `hero-traffic` | `hero_text("Observación del perímetro", "Tráfico observado", …)` + `st.button("Recargar fuente", key="reload")` | «Decisión ≠ regla instalada ≠ conexión bloqueada» |
| `panel-side-source` | `src_id` (selectbox), `use_model`, `monitor_ref`, `upload`, `manifest_agent` | fuentes: fixture, fichero subido, replay, modelo |
| `panel-policy-summary` | distribución por decisión y categoría, revisión evaluada, estado ML, intervalo, huella | — |
| filtros `f_scope`, `f_category`, `f_action`, `f_rule`, `f_protocol`, `f_direction` (`services.FILTER_KEYS`) y `f_time_<fingerprint>` | ámbito/agente, categoría, decisión, regla, protocolo, dirección (`st.multiselect`), intervalo (`st.slider`, clave ligada a la huella de la fuente) | valor ausente = «sin evidencia»/«sin dato» |
| `metrics-traffic` | 3 tarjetas: `FLUJOS OBSERVADOS`, `DECISIONES BLOCK`, `REVIEW / ALERT` | «decisión de política, no bloqueo efectivo» |
| `panel-traffic` | `theme.table(COLUMNS, …)` con 12 columnas (`Momento (UTC)`, `Origen`, `Destino`, `Proto`, `Decisión`, `Regla`, `Agente / ámbito`, `Nombre observado`, `Categoría`, `Score ML`, `Dirección`, `Revisión`), pie «N de M eventos (filtrados / total)», «Página X de Y» | paginador `t_page` (`st.number_input("Página")`) solo si > 1 página; inspector `detail_event` (`st.selectbox("Inspeccionar evento")`, opción «— ninguno —») |
| `panel-events-detail` | evidencia determinista, evidencia ML, clase de evidencia, decisión, regla ganadora, reglas desplazadas, evidencia ausente, traducibilidad, impedimentos | — |
| `trace` | `st.expander("Traza de evaluación (resultado por regla hasta la ganadora)")` | — |
| `panel-events-replay` | `rp_start`, `rp_pause`, `rp_reset` («Reiniciar»), `rp_speed_label` («Velocidad», 1×/5×/20×/100×), `st.fragment(run_every=1.0)` | — |
| `exec-context` | `st.expander("Contexto de ejecución · <estado>")` | estados y significado en `EXECUTION_MEANING` |
| pie | `theme.footer("AIGate · AI-aware Network Security Gateway", "Fuente <label> · actualizado <ts>")` | — |

Estados de la vista: sin fuente seleccionable, error de carga (`theme.empty(error)`), fuente sin
eventos, filtros sin coincidencias, evento sin `timestamp` («sin dato»), conflicto SNI≠Host
(`badge("SNI≠Host", "warn")`).

### 6.3. Vista Reglas (`rules.py`)

| Zona | Elementos y claves | Textos |
|---|---|---|
| `theme.topbar` | `BORRADOR v<n>` (warn si hay cambios), `HEAD <rev>`, `EFECTIVA <rev>` (ok si `reconciled`) | — |
| `hero-rules` | `hero_text("Control del perímetro", "Reglas y revisiones", …)`, `new_rule` («Nueva regla»), `save_rev` («Guardar revisión», deshabilitado sin cambios) | «Guardar crea una revisión sin efecto de red…» |
| métricas | `REGLAS EN EL BORRADOR`, `REVISIÓN GUARDADA` (+digest corto), `REVISIÓN EFECTIVA` (+correlación) | — |
| `panel-policy-conflict` | banner `_conflict_banner` con `conflict_drop` («Descartar mi cambio y seguir con la versión actual») y reaplicación explícita | — |
| `st.tabs(key="tab", bind="query-params")` | **Borrador y reglas** · **Simulación** · **Aplicación** · **Historial** (`TABS`) | solo se ejecuta la pestaña abierta |
| pestaña Borrador | `r_query` (buscador), `r_kinds` (tipo), `r_selected`, `r_edit`, `r_toggle`, `r_delete`, `panel-rules`, `panel-policy-validation`, `panel-side-revisions` | — |
| pestaña Simulación | `panel-sim`, `sim_base`, `sim_run` («Simular borrador»), `panel-sim-impact`, `panel-side-plan`, `plan-table` | estado «obsoleta» ligado a fuente/base/versión/huella/modelo |
| pestaña Aplicación | `ap_status` («Consultar estado del helper»), `ap_rev`, `ap_preview` («Previsualizar aplicación»), `net-confirm`, `ack_rm` («Entiendo que se retiran todas las reglas instaladas»), `ap_rollback` («Revertir aplicación»), `ap_cleanup` («Retirar filtro AIGate»), `ap_rebind` («Vincular namespace recreado»), `net-resolve` («Resolver: reenviar la MISMA petición»), `last-op`, `panel-side-verify` (`vf_run` «Verificar conectividad»), `evidence-json` | `panel_head("Aplicación al namespace", "Previsualizar → confirmar → verificar")` |
| pestaña Historial | `panel-history`, `d_old`/`d_new` (comparar), `rs_rev`/`rs_open` (restaurar), `panel-history-ops`, `panel-side-recoveries`, «Evidencias de conectividad · Históricas ≠ vigentes» | — |
| diálogos (`st.dialog`) | «Regla del borrador» (large), «Eliminar regla», «Guardar revisión», «Restaurar revisión», «Confirmar operación de red» (large) | botones `ed_submit`, `del_confirm`, `save_confirm`, `rs_confirm` |

### 6.4. Estados de dominio que la consola debe preservar

| Dominio | Estados | Origen |
|---|---|---|
| Decisión de política | `ALLOW`, `BLOCK`, `ALERT`, `REVIEW` | `policy/engine.py` |
| Correlación de revisión efectiva | `none`, `reconciled`, `external`, `discrepancy`, `plan_differs`, `unknown` | `services.correlate` |
| Operación de red | `success`, `already`, `rejected`, `failed_restored`, `failed_unverified`, `failed`, `unknown`, `not_delivered`, respuesta `historical` | `operations.outcome_of`, `DASHBOARD.md` §6.3 |
| Contexto de ejecución | `VERIFIED`, `NOT_RUNNING`, `MISMATCH`, `UNAVAILABLE`, `STALE`, `UNSUPPORTED` | `execution.identity`, `traffic.EXECUTION_TONE` |
| Veredicto de verificación | bloqueo verificado, excepción verificada, conectividad verificada, control externo, inconclusa (token inestable) | `verification.verdicts` |
| Procedencia de ámbito | `historical`, `external`, `declared`, `unknown` | `policy.events.ScopeEvidence` |
| Tutorial | `not_started`, `in_progress`, `skipped`, `completed` (`localStorage["aigate.tours.v1"]`) | `tour_runtime.js`, `TOURS.md` §2 |
| Fuente de tráfico | `fixture`, `upload`, `replay` (+ modelo E5 opcional) | `services.Source` |

### 6.5. Tutoriales (E10)

`tour_content.py`: 10 tutoriales / 88 pasos / 87 funcionalidades de `INVENTORY` (`docs/TOUR_COVERAGE.md`
generado por `scripts/tour_matrix.py`). Tres niveles (introducción, sección, flujos); añaden centro
de ayuda y botón contextual `#aigate-tour-root .tour-help`. Montaje: `st.iframe` de 1 px
same-origin (`tour.render()`), runtime idempotente con `MutationObserver`, `data-aigate-tour-target`
estampado al resolver. Verificación en navegador real: `scripts/tour_browser_check.py` →
`docs/evidence/tour/browser-check.json`.

## 7. Contratos de datos, modelo y configuración

### 7.1. Prerrequisitos por modo

| Modo | Necesita | Sin ello |
|---|---|---|
| MONITOR de fixture | `fixtures/policy/events-lab-e7.json` (y `events-port/sni/sni-otro.json`) | no hay fuente seleccionable |
| MONITOR de replay | `data/processed/dataset_sessions.tsv` + `data/manifests/v2/*` (**privados, ausentes en el SHA congelado**: `data/` solo contiene `.gitkeep`) | la fuente replay no aparece |
| Evidencia ML | `models/flow-classifier/` (**ausente**: `models/` solo contiene `.gitkeep`) | MONITOR determinista («modelo incompatible → determinista») |
| SIMULATE / plan | almacén `var/policy` (se crea con `policy init`) | error de almacén |
| APPLY / rollback / cleanup / rebind | helper privilegiado (`sudo` en Linux, Named Pipe en Windows) o `userns-lab` | la consola explica por qué no está disponible |
| Verificación | laboratorio E7 (`10.203.7.1` TCP/18080 excepción y TCP/18443 bloqueado, `enforcement.demo.LabConfig`) | sondas sin destino |
| Demo pública | `scripts/demo_walkthrough.py prepare` + `zeek`/`tcpdump`/`ip` | `var/demo/` vacío |
| Features / modelo | corpus privado del laboratorio | `data/processed` inexistente |

### 7.2. Variables de entorno de la consola (`services.ConsoleConfig.from_env`)

`AIGATE_POLICY_STORE` (almacén de revisiones), `AIGATE_CONSOLE_DIR` (journal, uploads, 0700),
`AIGATE_ENFORCER_TRANSPORT` (alias `AIGATE_TRANSPORT`: `sudo` | `pipe` | `userns-lab`),
`AIGATE_ENFORCER_LAB_CONFIG` (obligatoria con `userns-lab`), `AIGATE_LAB_RUN_DIR`
(`agent.json`/`agent.sock`), `AIGATE_EXECUTION_RECORD` (registro `0600`, por defecto
`var/console/execution.json`). Rutas relativas y transportes desconocidos se rechazan con
`ConsoleError`.

### 7.3. Superficie de seguridad HTTP del baseline

`.streamlit/config.toml`: `address = 127.0.0.1`, `port = 8501`, `headless = true`,
`enableStaticServing = true`, `enableXsrfProtection = true`, `enableCORS = true`,
`allowedHosts = ["127.0.0.1", "localhost"]`, `enableAgentApi = false`, `runOnSave = false`,
`fileWatcherType = "none"`, `maxUploadSize = 5`; tema oscuro con `primaryColor = "#e7a3b6"`;
`[client] showSidebarNavigation = false`, `toolbarMode = "minimal"`.
Evidencia: `docs/evidence/e8/web-security.txt` (descrita en `DASHBOARD.md` §8).

## 8. Plataformas

| Responsabilidad | Linux | Windows | Selección |
|---|---|---|---|
| Primitivas del sistema | `aigate.platform` (`fcntl`, `/proc`, `elevated`, `sandboxed`) | `aigate.platform` (`msvcrt`, `winproc`, `winjob`) | `platform.name()` |
| Agrupación / identificación | cgroup v2 + `systemd-run --user --scope`; `/proc` | Job Objects; pid + `FILETIME` + job + SID | `aigate.execution` |
| Ámbito de filtrado | network namespace | SID dedicado | `enforcement.engine.select` |
| Enforcement | `NftEngine` (nftables) | `WfpEngine` (Fwpuclnt) | idem |
| Transporte privilegiado | `SudoTransport` (`sudo -n aigate-enforcer`) | `PipeTransport` (Named Pipe + DACL + SID) | `enforcement.client` |
| Captura | `tcpdump`/`tshark` + Zeek | Pktmon → PCAP → Zeek o `pcap2conn`; ETW | `capture.*` |
| Instalación | `linux-launcher.sh` | `windows-launcher.ps1` + `scripts/windows/` | — |
| Consola | Streamlit | Streamlit (misma) | `platform.run_dir` |

Estado declarado por el propio repositorio (`docs/WINDOWS_HANDOFF.md` §6–§7, `PROJECT_STATUS.md`
§3.2i): **todo lo que exige Windows real está sin acreditar** — WFP, Job Objects con procesos
suspendidos, `LogonUser`/`CreateProcessAsUserW`, Pktmon/ETW, ACL del Named Pipe, `New-LocalUser`,
tarea programada. Los `.ps1` de instalación «solo se han parseado». Cualquier afirmación de
validación Windows en la migración es `[PENDIENTE]` hasta que exista evidencia en Windows real.

## 9. Referencia de diseño aprobada

| Activo | Ruta | Uso |
|---|---|---|
| Demo interactiva aprobada — **retirada en T17** | `docs/demo/AIGate-e8-interactive.html` (2 007 071 B, texturas WebP incrustadas; recuperable con `git show 1f8e06b:docs/demo/AIGate-e8-interactive.html`) | era la referencia **visual y funcional** autorizada. Autoridad vigente: capturas congeladas de `T00/visual` + `docs/evidence/e8/` + `docs/DESIGN_SYSTEM.md` (`DEFERRED.md`, `FINAL_REPORT.md` §16) |
| Evidencias E8 | `docs/evidence/e8/` (21 ficheros): `01-trafico` … `16-recarga-estado-persistente`, `17-comparacion-prototipo`, `18-helper-no-disponible`, `19-trafico-1024x768`, `19-reglas-1024x768`, `web-security.txt` | recorrido H.1 completo |
| Evidencias E9 | `docs/evidence/e9/`: `execution-context.webp`, `traffic.webp`, `cgroups-identity.{json,sh}`, `model-errors.json` | contexto de ejecución |
| Evidencias tour | `docs/evidence/tour/`: `01-oferta` … `08-final`, `browser-check.json` | tutoriales |
| Sistema visual | `docs/DESIGN_SYSTEM.md` §3 tokens, §4 tipografía/iconos, §5 superficies, §6 tarjetas, §7 botones/estados, §8 selectores fijados a `streamlit==1.67.0`, §10 puntos de corte (≤1180 px, ≤970 px, ≤700 px), §11 criterios V01–V18 | — |
| Texturas | `src/aigate/dashboard/static/{cloth,rose,metric-cloth}.webp` + `assets.json` (SHA-256 y dimensiones) + `scripts/extract_abrigo_assets.py --check` | derechos **no** confirmados (D-059): uso local; no redistribuir |

## 10. Qué funciona sin laboratorio y qué es solo de laboratorio

| Capacidad | Sin laboratorio | Solo laboratorio |
|---|---|---|
| Consola `make dashboard` en 127.0.0.1:8501 | ✔ | — |
| MONITOR sobre fixtures (incluye `events-lab-e7.json`) | ✔ | — |
| SIMULATE borrador vs HEAD, plan de traducibilidad | ✔ | — |
| Guardar/restaurar revisiones, historial, diff | ✔ | — |
| Carga de fichero (`upload` ≤ 5 MiB, JSON/JSONL/YAML) | ✔ | — |
| Replay de sesión histórica | ✘ (datos privados ausentes) | ✔ con `data/processed` + manifiestos v2 |
| Evidencia ML / inferencia | ✘ (bundle ausente) | ✔ con `make features`/`make train` |
| APPLY / rollback / cleanup / rebind | ✘ (`_NoTransport` / helper ausente → motivo explícito) | ✔ (sudo, pipe o `userns-lab`) |
| Verificación con sondas fijas | ✘ | ✔ |
| Contexto de ejecución cgroups | parcial (`UNSUPPORTED`/`NOT_RUNNING` explícitos) | ✔ `VERIFIED` con `aigate.execution launch` |
| Tutoriales | ✔ (contenido declarativo; navegador real requiere Chromium) | — |
| `make dashboard-lab` | ✘ | ✔ (`unshare -rnm` + `nft`) |
| Demo pública `demo_walkthrough.py` | ✘ | ✔ (`zeek`, `tcpdump`, `ip`, namespace de usuario) |
| Portabilidad Windows | ✘ | ✔ (sin acreditar, §8) |

## 11. Cómo se comprueba el baseline (sin ejecutar aquí)

Los criterios de ejecución de T00 (`baseline_tests`, `baseline_smoke`) los ejecuta el worker de
ejecución. Referencia de comandos:

```bash
make check                                    # ruff check + ruff format --check + pytest
python -m pytest -q                           # suite completa
make dashboard                                # consola en 127.0.0.1:8501
python scripts/userns_lab.py walkthrough --out F.json   # recorrido sin navegador (lab)
bash linux-launcher.sh --no-demo              # arranque de un comando sin demo
```

Datos de partida del laboratorio sin privilegios (recorrido de referencia de `docs/POLICY.md` §8):
`fixtures/policy/port-exception.yaml`, `sni-exception.yaml`, `events-port.json`, `events-sni.json`,
`events-sni-otro.json`.

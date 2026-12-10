# MIGRATION MATRIX — capacidades del baseline → candidato → ticket

> Eje y estructura: `reference/parity.md` (IDs V01–V15 visual, F01–F41 funcional, Q01–Q08 calidad,
> S01–S05 seguridad). **No se elimina ninguna fila**; se añaden descubrimientos con prefijo `X`.
>
> - La columna **Baseline** cita el símbolo y el fichero del SHA congelado
>   `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c` (`BASELINE.md` §1).
> - La columna **Candidato** cita rutas de la PR #29 (`9fca40c1b9592ee1e5a971e800a02e64f57dc8b9`)
>   marcadas `[candidato]`. Marcan **dónde existe algo parecido, no que sea aceptable**: la PR #29 no
>   es referencia visual ni funcional y no se fusiona completa (`BASELINE.md` §2). `—` = no se ha
>   encontrado equivalente.
> - **Ticket**: ticket propietario en la campaña (T02–T17); `—` cuando la fila se cerró como
>   descubrimiento transversal (`X`) o por datos.
> - **Estado de migración**: columna de la **§7**, la única fuente de verdad
>   (`VALIDATED` · `IMPLEMENTED` · `BLOCKED` · `REJECTED`), generada desde
>   `.aigate-evidence/T18/parity-status.tsv` por `parity_check.py`. Cierre de la campaña:
>   **68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED** sobre 76 filas. No se calcula porcentaje de paridad
>   por existencia de código.
> - **Verificación**: tipo de prueba que acredita esa fila
>   (`UNIT`, `MOCK`, `INTEGRATION`, `BROWSER`, `VISUAL`, `ENFORCEMENT_REAL`, `PLATFORM_WIN`,
>   `PLATFORM_LINUX`, `MANUAL`, `NINGUNA`). Detalle por módulo en `TEST_COVERAGE_MAPPING.md`; el
>   estado por fila y su evidencia ejecutable, en la §7. Informe de lo entregado:
>   `FINAL_REPORT.md`; pendientes: `HANDOFF.md`.

## 1. Identidad visual (V)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| V01 | Identidad burdeos | `aigate.css` tokens (`--cloth`, `--rose`), `assets.json`, `static/*.webp`; `DESIGN_SYSTEM.md` §3 | `frontend/src/assets/{cloth,rose,metric-cloth}.webp`, `frontend/src/styles/themes/` | por asignar | UNIT (hashes) + VISUAL | Derechos de textura sin confirmar (D-059): no redistribuir |
| V02 | Fondo general | `aigate.css` (capas `--fabric/--scale/--pos/--shade`), `DESIGN_SYSTEM.md` §5 | `frontend/src/styles/`, `frontend/src/app/providers.tsx` | por asignar | VISUAL | — |
| V03 | Texturas/superficies | `theme.inject`, `assets.json`, `scripts/extract_abrigo_assets.py --check` | `frontend/src/components/ui/Panel/Panel.module.css` (superficies), `frontend/src/assets/{cloth,rose,metric-cloth}.webp` + `frontend/tests/textures.test.ts` [candidato citaba `ui/Card/` y `assets/README.md`, inexistentes] | por asignar | UNIT (`test_original_textures_are_served_locally…`) | Servido depende de `server.enableStaticServing` en Streamlit; en React el mecanismo cambia |
| V04 | Sidebar | `app.py` bloque `with st.sidebar`, `st-key-sidebar-bottom`, `TARGETS["brand"/"nav-*"/"sidebar"]` | `frontend/src/layouts/MainLayout.tsx` | por asignar | BROWSER (tour) | Dos vistas reales; la PR #29 declara siete vistas en su último commit |
| V05 | Cabecera | `theme.topbar`, `theme.chip` | `frontend/src/components/shell/PageHero/PageHero.tsx`, `frontend/src/components/ui/Badge/` [candidato citaba `pages/*/PageShell.tsx`, inexistente] | por asignar | VISUAL | Chips de estado semántico (`ok`/`warn`/`fail`) |
| V06 | Jerarquía | `theme.hero_text`, `theme.panel_head`, `theme.metrics`, `theme.footer` | `frontend/src/pages/trafico/TraficoPage.tsx` y `frontend/src/pages/reglas/ReglasPage.tsx` [candidato citaba `pages/traffic/` y `pages/rules/`, inexistentes] | por asignar | VISUAL | — |
| V07 | Cards específicas | `theme.metrics` (3 tarjetas TRÁFICO: `FLUJOS OBSERVADOS`, `DECISIONES BLOCK`, `REVIEW / ALERT`) | `frontend/src/components/shell/MetricsStrip/` [candidato citaba `features/traffic/components/TrafficSummary/`, inexistente] | por asignar | VISUAL | — |
| V08 | Iconos | `theme.icon`, `_icon_css`; `DESIGN_SYSTEM.md` §4 | `frontend/src/components/ui/Icon/` | por asignar | VISUAL | — |
| V09 | Tipografía/geometría/espaciados | `aigate.css`, `DESIGN_SYSTEM.md` §4/§9/§10 (≤1180/≤970/≤700 px) | `frontend/src/styles/`, `*.module.css` | por asignar | VISUAL + BROWSER (1024×768) | Breakpoints del prototipo, no del framework |
| V10 | Botones, inputs, estados | `aigate.css` §7 (`DESIGN_SYSTEM.md`), selectores fijados a `streamlit==1.67.0` (§8) | `frontend/src/components/ui/{Button,Input,Select,MultiSelect,ProgressBar}/` | por asignar | VISUAL | Los selectores Streamlit son el mayor riesgo de deriva visual |
| V11 | Tablas/métricas | `theme.table`, `traffic.COLUMNS` (12 col), `rules._entries_table` | `frontend/src/components/ui/DataTable/`, `frontend/src/pages/trafico/` y `frontend/src/pages/reglas/{DraftTab,HistoryTab}.tsx` [candidato citaba `ui/Table/` y `features/*/components/*Table/`, inexistentes] | por asignar | VISUAL | Alto de fila 58 px / `th` 32 px medidos en `HANDOFF.md` |
| V12 | Badges/semántica seguridad | `theme.badge`, `theme.action_badge`, `theme.callout` | `frontend/src/components/ui/{Badge,Alert}/`, `components/feedback/MockBadge/` | por asignar | VISUAL | Semántica ALLOW/BLOCK/ALERT/REVIEW con color **y** texto |
| V13 | Navegación | `st.navigation` + `st.page_link` + `st.tabs(key="tab", bind="query-params")` | `frontend/src/app/router.tsx`, `layouts/MainLayout.tsx` | por asignar | BROWSER | La pestaña activa sobrevive recarga vía `?tab=` |
| V14 | Tooltips contextuales | `theme.badge(..., title=…)`; `TOURS.md` §7 (tarjeta de ayuda) | — | por asignar | NINGUNA | **No se ha encontrado componente de tooltip** en el candidato |
| V15 | Tutorial interactivo | `tour.py`, `tour_runtime.js`, `tour_content.py`; `st.iframe` 1 px same-origin | `frontend/src/features/tours/` (`engine.ts`, `registry.ts`, `storage.ts`, `components/TourOverlay/`) | por asignar | BROWSER (`scripts/tour_browser_check.py`) | 10 tutoriales / 88 pasos; el mecanismo `st.iframe` desaparece con Streamlit |

## 2. Funcionalidad (F)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| F01 | Selección/descubrimiento de fuentes | `services.available_sources`, `inventory_rows`, `state.selected_source` (clave `src_id` revalidada contra la lista) | `features/traffic/components/SourcePicker/`, `src/aigate/api/routes/traffic.py`, `application/services/sources.py` | por asignar | UNIT | Solo se listan fuentes que decide el servidor; ruta forjada → error |
| F02 | Upload/validación/deduplicación | `services.store_upload` + `policy.events.load_events`; `maxUploadSize = 5` MiB | `application/services/sources.py`, `api/routes/traffic.py` | por asignar | UNIT | Nombre por contenido en `var/console/uploads/`; nunca Joblib ni código |
| F03 | Resolución fuentes/manifiestos/modelos | `services.load_traffic`, `model_path`, `policy.events.{replay_session,load_manifest}` | `application/services/{sources,traffic}.py` | por asignar | UNIT | Replay exige `data/processed` + manifiesto v2 (privados, ausentes) |
| F04 | MONITOR | `policy.api.run_monitor` → `policy.engine.monitor`; `state.monitor` (caché por huella) | `application/services/traffic.py`, `api/routes/traffic.py` | por asignar | UNIT + INTEGRATION | Revisión evaluada es siempre guardada, nunca el borrador |
| F05 | ML/explicaciones | `policy.api.ml_evidence`, `policy.events.score_events`, `models.inference`; `traffic._score` + detalle ML | `application/services/traffic.py` | por asignar | UNIT + MOCK | Bundle ausente en el baseline → MONITOR determinista |
| F06 | Filtros | `services.filter_decisions`, `facet_options`, `FILTER_KEYS = ("scope","category","action","rule","protocol","direction")`; `traffic._filters` (claves `f_scope`,`f_category`,`f_action`,`f_rule`,`f_protocol`,`f_direction`,`f_time_<fingerprint>`) | `features/traffic/` (componente de filtros) | por asignar | UNIT | Y entre dimensiones, O dentro de una; valor ausente es valor explícito |
| F07 | Facetas/agregación | `services.facets`, `category_counts`; `traffic._summary_panel` | `frontend/src/components/shell/MetricsStrip/` [candidato citaba `features/traffic/components/TrafficSummary/`, inexistente] | por asignar | UNIT | — |
| F08 | Paginación/ordenación | `traffic.PAGE_SIZE = 25`, paginador `t_page` (oculto con 1 página) | `features/traffic/components/DecisionsTable/` | por asignar | UNIT/BROWSER | — |
| F09 | Detalle/procedencia | `traffic._detail`; `services.evidence_classes`; `traffic._scope` (`historical`/`external`/`declared`) | `features/traffic/components/EventDetail/` | por asignar | UNIT | Evento histórico **no** se correlaciona con filtro posterior |
| F10 | Replay | `services.replay_frame`, `replay_position`; `traffic._replay` (`rp_start/pause/reset/speed`), `st.fragment(run_every=1.0)` | `features/traffic/components/ReplayControls/` | por asignar | UNIT | Sin bucles bloqueantes; nunca instala reglas |
| F11 | Creación de reglas | `rules._submit_rule`, `rule_editor` (diálogo «Regla del borrador»); `policy.rules.parse_rule` | `features/rules/components/RuleEditor/`, `api/routes/rules.py`, `application/services/rules.py` | por asignar | UNIT | Formulario, no YAML; campos dependen del tipo |
| F12 | Edición/eliminación | `rules._load_editor`, diálogo «Eliminar regla» (`del_confirm`) | `features/rules/components/{DeleteRuleDialog,RulesTable}/` | por asignar | UNIT | Eliminar exige confirmación |
| F13 | Enabled/disabled | `r_toggle`; `PolicyStore.set_enabled` con versión esperada | `features/rules/components/RulesTable/` | por asignar | UNIT | Toda escritura lleva la versión de borrador vista |
| F14 | Validación reglas/selectores | `policy.rules.{validate_rules,Issue,parse_rule}`; `rules._field_error` | `features/rules/components/RuleEditor/` | por asignar | UNIT | Errores por campo junto al campo (`port_out_of_range`, `invalid_cidr`, `ml_action_forbidden`) |
| F15 | Reconocimiento sin selectores | `ed_ack_all` (`EmptySelectorAck`), cubre todo el ámbito | `features/rules/components/EmptySelectorAck/` | por asignar | UNIT | — |
| F16 | Conflictos de revisión | `policy.store.RevisionConflict`; `rules._conflict_banner`, `conflict_drop` | `features/rules/components/RuleConflictDialog/` | por asignar | UNIT | El cambio del operador se conserva y solo se reaplica con clic explícito |
| F17 | Guardar revisión | `rules.save_dialog` («Guardar revisión»), `store.save(expected_head, expected_version)` | `features/rules/components/RevisionsPanel/`, `application/services/revisions.py` | por asignar | UNIT | Guardar no toca la red |
| F18 | Comparar revisiones | `d_old`/`d_new`; `store.diff_rules`; `policy diff` | `features/history/HistoryView.tsx` | por asignar | UNIT | — |
| F19 | Restaurar revisión | `rs_confirm` («Restaurar <rev> como revisión nueva»), `store.restore` | `features/history/HistoryView.tsx` | por asignar | UNIT | Precondición de HEAD **y** versión del borrador |
| F20 | Simulación | `rules._simulation_tab`, `sim_run` («Simular borrador»); `policy.api.run_simulate` | `features/simulation/components/SimulationPanel/`, `application/services/simulation.py` | por asignar | UNIT | Mismo código que la CLI (`test_web_simulation_equals_cli…`) |
| F21 | Obsolescencia de simulación | `services.simulation_key`, `stale_reasons` | `features/simulation/hooks/useSimulation.ts` | por asignar | UNIT | Ligada a fuente, base, versión/huella del borrador y modelo |
| F22 | Previsualizar plan | `policy.api.run_plan`; `ap_preview` («Previsualizar aplicación»), `plan-table` | `features/enforcement/components/PreparePanel/` | por asignar | UNIT | Instalables en orden, excluidas con motivo (`monitor_only`, conflictos, deshabilitadas) |
| F23 | Estado/refresh del helper | `Console.status`, `ap_status` («Consultar estado del helper»); `app._lab_node` | `features/enforcement/components/{RefreshStatusButton,EnforcementStatus}/` | por asignar | UNIT | Única lectura privilegiada que dispara la web por sí misma |
| F24 | Preparar operaciones | `Console.prepare(kind, rev)`, `expected_effective`, `net-confirm` | `features/enforcement/components/{PreparePanel,ConfirmDialog}/` | por asignar | UNIT | `request_id = e8-<id de confirmación>` |
| F25 | Confirmar aplicación | `Console.confirm`; `operations.Journal.consume/dispatch` | `application/services/operations.py`, `features/enforcement/components/ConfirmDialog/` | por asignar | UNIT + INTEGRATION | Revalida contexto; invalidación explícita, nunca sustitución silenciosa |
| F26 | Confirmar borrado total | `ack_rm` («Entiendo que se retiran todas las reglas instaladas») | `features/enforcement/components/ConfirmDialog/` | por asignar | UNIT | También comprobado en el servidor |
| F27 | APPLY | `EnforcementClient.apply` vía `SudoTransport`/`PipeTransport`/`LocalTransport` | `pages/enforcement/EnforcementPage.tsx`, `api/routes/enforcement.py` | por asignar | ENFORCEMENT_REAL (Linux userns/sudo) | Windows sin acreditar (`WINDOWS_HANDOFF.md` §6) |
| F28 | Rollback | `ap_rollback` («Revertir aplicación») | idem | por asignar | ENFORCEMENT_REAL | Reinstala la revisión efectiva anterior |
| F29 | Cleanup | `ap_cleanup` («Retirar filtro AIGate») | idem | por asignar | ENFORCEMENT_REAL | Borra solo `inet aigate_policy` del namespace |
| F30 | Journal/recuperación | `operations.Journal` (0700/0600, atómico, `flock`), `net-resolve`, `last-op` | `features/enforcement/components/{OperationsJournal,OperationDetail}/` | por asignar | UNIT + INTEGRATION | Estados `persisted/sending/unknown/not_delivered` bloquean nueva confirmación |
| F31 | Verificación independiente | `verification.{run,probe_round,verdicts}`; sondas fijas 10.203.7.1:18080/18443 | `features/verification/components/VerificationPanel/`, `application/services/verification.py` | por asignar | ENFORCEMENT_REAL | La web no elige host, puerto ni proceso |
| F32 | Vigencia de evidencias | `verification.is_current`; panel «Evidencias de conectividad · Históricas ≠ vigentes» | `features/verification/components/EvidenceList/` | por asignar | UNIT | Vigente solo mientras coincide el token del último estado |
| F33 | Contexto de ejecución | `execution.identity.{verify,summarize}`, `Console.execution_view`, `exec-context`, `traffic.EXECUTION_TONE` | `features/execution/components/ExecutionContext/`, `application/services/execution.py` | por asignar | PLATFORM_LINUX (cgroup real) | Windows vía `execution/winidentity.py` sin validar |
| F34 | Capacidades de plataforma | `services.capabilities`, `platform.capabilities`, `app._platform_node` | `frontend/src/presentation/system.ts`, `frontend/src/pages/trafico/SystemPanel.tsx` [candidato citaba `lib/capabilities.ts` y `pages/system/`, inexistentes] | por asignar | UNIT | Cuatro líneas: plataforma+transporte, ejecución, enforcement, ámbito |
| F35 | Contenido del tutorial | `tour_content.TOURS` (10 tutoriales / 88 pasos) | `features/tours/content.ts`, `features/tours/content/tours.json` | por asignar | UNIT (`test_dashboard_tour`) | Debe preservar textos y objetivos, no solo estructura |
| F36 | Objetivos del tutorial | `tour_content.TARGETS`, `SAFE_CLICKS`, `data-aigate-tour-target` | `features/tours/registry.ts` | por asignar | UNIT + BROWSER | Los selectores son `st-key-*` de Streamlit: no son portables |
| F37 | Persistencia del tutorial | `tour_runtime.js` → `localStorage["aigate.tours.v1"]` | `features/tours/storage.ts` | por asignar | UNIT + BROWSER | Solo en el navegador; no hay datos del operador en el servidor |
| F38 | Vacío/carga/error | `theme.empty`, `theme.callout`, `state.loaded_source` → `(None, error)` | `components/ui/{EmptyState,Loading,ErrorMessage,Alert}/` | por asignar | UNIT/BROWSER | Errores escapados con `theme.esc`, nunca Markdown |
| F39 | Launcher Linux | `linux-launcher.sh` (347 líneas), `make up`, `scripts/demo_walkthrough.py prepare` | `linux-launcher.sh` modificado en la PR #29 | por asignar | MANUAL (clon limpio E9.1) | Sin `sudo`; no instala reglas de red |
| F40 | Launcher Windows | `windows-launcher.ps1` (372 líneas) + `scripts/windows/*.ps1` | `windows-launcher.ps1` modificado | por asignar | PLATFORM_WIN sólo `-WhatIf` en CI | Los `.ps1` de instalación nunca se han ejecutado |
| F41 | CLI/Makefile | `Makefile` (15 targets `.PHONY`), `python -m aigate.{policy,execution,dashboard}` | `Makefile` modificado en la PR #29 | por asignar | INTEGRATION (`test_infrastructure` valida targets) | La CLI de políticas es contrato público (`docs/POLICY.md` §8) |

## 3. Calidad (Q)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| Q01 | Lint/formato Python | `[tool.ruff]` en `pyproject.toml`, `Makefile:lint/format/format-check`, `.pre-commit-config.yaml` | `.github/workflows/tests.yml` modificado | por asignar | INTEGRATION (CI Linux+Windows) | `line-length 100`, `target-version py314` |
| Q02 | Pytest | `[tool.pytest.ini_options]` (`testpaths = ["tests"]`, `pythonpath = ["src"]`), 40 módulos de test | `tests/unit/test_api_*`, `test_application_*`, `test_application_boundaries.py` (nuevos) | por asignar | INTEGRATION | 5 módulos de test del baseline se renombran (2) o eliminan (3) en el candidato: ver Q07 |
| Q03 | Lint/types/tests React | **no existe** (no hay frontend en el baseline) | `frontend/eslint.config.js`, `frontend/package.json`, `frontend/tests/**` y los `*.test.ts(x)` junto a cada módulo [candidato citaba `src/**/*.test.tsx`, que no es la disposición del árbol] | por asignar | NINGUNA | Capacidad nueva; el baseline no tiene equivalente que preservar |
| Q04 | OpenAPI | **no existe**: el baseline no declara FastAPI ni expone API HTTP (`BASELINE.md` §4) | `frontend/openapi/openapi.json`, `frontend/scripts/{gen-api,snapshot-openapi,check-api-drift}.mjs`, `src/aigate/api/app.py` | por asignar | NINGUNA | Contrato nuevo; debe derivarse del comportamiento real, no del candidato |
| Q05 | E2E Chromium | `scripts/tour_browser_check.py` (Chromium real, 24/24), recorrido H.1 manual (`DASHBOARD.md` §10) | `frontend/playwright.config.ts`, `frontend/e2e/console.spec.ts` | por asignar | BROWSER | El baseline no tiene runner E2E del recorrido operativo completo |
| Q06 | Regresión visual | `docs/evidence/e8/*.webp` (21 ficheros), `scripts/build_interactive_demo.py` | — | por asignar | VISUAL (comparación manual) | No hay comparación automática por píxel en el baseline |
| Q07 | Pruebas sustituidas | — (n/a en baseline) | 5 módulos: renombrados `test_dashboard_services.py`→`test_application_behavior.py`, `test_dashboard_operations.py`→`test_operations_behavior.py`; eliminados `test_dashboard_{ui,tour,execution}.py` (`git diff --diff-filter=DR --name-status origin/main...HEAD -- tests`) | por asignar | NINGUNA | Toda sustitución exige equivalencia de aserciones (INVARIANTS) |
| Q08 | Artefacto multiplataforma | `.github/workflows/tests.yml` matriz `ubuntu-latest` + `windows-latest`, Python 3.14 | workflow ampliado (Node/npm, `frontend/dist`) | por asignar | PLATFORM_WIN (`-WhatIf`) | La consola exige **sin Node/npm para el usuario final** (INVARIANTS): el artefacto React debe ser estático |

## 4. Seguridad (S)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| S01 | Frontera privilegiada | `enforcement.helper.Enforcer` (token `{epoch,generation,revision,digest}`, `request_id`, reconciliación); `client.{SudoTransport,PipeTransport,LocalTransport}`; `POLICY.md` §10 | `src/aigate/api/routes/enforcement.py` | por asignar | ENFORCEMENT_REAL + MOCK | Autoridad = backend/helper; sin mutaciones privilegiadas en lecturas ni montajes |
| S02 | Seguridad HTTP | `.streamlit/config.toml` (loopback, XSRF, CORS, `allowedHosts`, `enableAgentApi=false`); `docs/evidence/e8/web-security.txt` | `src/aigate/api/security.py`, `api/app.py`, `api/frontend.py` | por asignar | MANUAL (evidencia E8) + UNIT | Loopback **no** aísla de procesos locales hostiles |
| S03 | Datos compatibles | `capture.migrate` (v1→v2 idempotente), `capture/manifest-v2.schema.json`, `capture.routes` | `tests/unit/test_application_boundaries.py` | por asignar | UNIT | Migración no destructiva |
| S04 | Integridad/vigencia del bundle | `models.inference._check_compatible_versions`, `features.export.content_fingerprint`, `capture.integrity.{hash_logs,verify_logs}` | `application/services/sources.py` | por asignar | UNIT + MOCK | Bundle ausente en el baseline |
| S05 | Aislamiento de mocks | `fixtures/{agent_probe.py,fixture_server.py}`; procedencia `LAB_DEMO` distinguida en la consola | `frontend/src/mocks/**` (MSW) + `frontend/src/mocks/MockBanner.tsx` [candidato citaba `components/feedback/MockBadge/`, inexistente] | por asignar | UNIT | Mocks explícitos y excluidos de producción; nunca declarar enforcement validado por dobles |

## 5. Descubrimientos (no están en `reference/parity.md`)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| X01 | Captura y contrato de datos | `capture/{inventory,manifest,migrate,provenance,integrity,backfill,routes,pcap2conn,winobs,wincapture}.py`, `config/{routes.yaml,provenance-rules-v1.yaml}` | — | por asignar | UNIT | Seis categorías de procedencia exhaustivas; sin atribución de proceso inventada |
| X02 | Dataset de features (E4) | `features/{dataset,windows,direction,zeek,quality,export,schema}.py`, `make features` | — | por asignar | UNIT + INTEGRATION | Requiere corpus privado (ausente): no reproducible en el SHA congelado |
| X03 | Entrenamiento y publicación del bundle (E5) | `models/{train,evaluation}.py`, `make train`, `models/flow-classifier/` (ausente) | — | por asignar | MOCK (fixtures sintéticos) | FPR 29/88, recall 0,17–0,60 ante proveedor no visto (`PROJECT_STATUS.md` §5) |
| X04 | Demo pública e instalación (E9/E9.1) | `scripts/demo_walkthrough.py`, `var/demo/`, `docs/DEMO.md` | — | por asignar | INTEGRATION (`test_demo_walkthrough`, requiere `zeek`) | Demo es `LAB_DEMO`, no tráfico de agente LLM |
| X05 | CLI de identidad de ejecución | `execution/__main__.py` (`launch/verify/show/stop`), `execution/cgroup.py` | `application/services/execution.py` | por asignar | PLATFORM_LINUX | `systemd-run --user --scope` (systemd ≥ 254) |
| X06 | Journal de operaciones como registro persistente | `dashboard/operations.py` (`Journal.describe_operation`) | `application/services/operations.py` (renombrado R100) | por asignar | UNIT | No es registro forense (D-055/D-058) |
| X07 | Documentación de la migración | este directorio `docs/refactor/` | `docs/refactor/{BASELINE,MIGRATION_MATRIX,FINAL_REPORT}.md` en la PR #29 | por asignar | NINGUNA | Los documentos de la PR #29 **no** se usan como fuente: solo como inventario de rutas |

## 6. Filas pendientes de verificación explícita

| Punto | Por qué queda abierto |
|---|---|
| Paridad visual V01–V18 | El baseline se valida con capturas manuales en `docs/evidence/e8/`; la comparación automática por píxel no existe todavía (Q06) |
| Windows real | Todo lo privilegiado de Windows está `UNVERIFIED` por declaración del propio repositorio (`WINDOWS_HANDOFF.md` §6) |
| Cliente de IA real | No validado en el perímetro: la evidencia de bloqueo usa fixtures y procesos reales, no un cliente LLM (`PROJECT_STATUS.md` §5 #20) |
| API HTTP / OpenAPI | No existe en el baseline: es capacidad nueva, no migración (Q04) |
| Tour: 88 pasos con selectores Streamlit | Cada `TARGETS` depende de `st-key-*`; la equivalencia en DOM React no está definida |

<!-- BEGIN T16 PARITY -->

## 7. Estado de paridad (T16)

> Generado por `.aigate-evidence/T18/parity.sh` a partir de `parity-status.tsv`; no se edita a mano.
> `VALIDATED` = ejecutado en la campaña de T16 con la evidencia que se cita; `IMPLEMENTED` = existe y
> se usa, sin aserción propia en esta campaña; `BLOCKED` = garantía que no se puede ejecutar aquí, con
> su causa; `REJECTED` = descartado con motivo. El detalle de gates, garantías acreditadas y gaps
> con dueño está en `.aigate-evidence/T16/report-T16.md`.

| Eje | VALIDATED | IMPLEMENTED | BLOCKED | REJECTED | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| V | 15 | 0 | 0 | 0 | 15 |
| F | 40 | 0 | 1 | 0 | 41 |
| Q | 7 | 0 | 1 | 0 | 8 |
| S | 4 | 1 | 0 | 0 | 5 |
| X | 2 | 3 | 2 | 0 | 7 |
| **Total** | **68** | **4** | **4** | **0** | **76** |

| ID | Estado | Evidencia ejecutable | Nota |
| --- | --- | --- | --- |
| F01 | VALIDATED | `test:tests/unit/test_api_traffic.py`<br>`run:bash .aigate-evidence/T16/e2e_full.sh` | Fuentes publicadas por el servidor; id no elegido por el navegador. |
| F02 | VALIDATED | `test:tests/unit/test_api_traffic.py` | Upload validado por formato, tamaño y contenido; nombre por hash. |
| F03 | VALIDATED | `test:tests/unit/test_application_traffic.py` | Resolución de fuentes, manifiesto v2 y modelo. |
| F04 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh`<br>`test:tests/unit/test_api_traffic.py` | MONITOR desde el navegador contra el servidor único. |
| F05 | VALIDATED | `test:tests/unit/test_application_traffic.py` | Evidencia ML y ruta determinista cuando no hay bundle. |
| F06 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Filtros: Y entre dimensiones, O dentro de una (arnés de detalle). |
| F07 | VALIDATED | `test:tests/unit/test_api_traffic.py` | Facetas y recuentos por categoría. |
| F08 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Paginación y ordenación en el arnés de detalle. |
| F09 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Detalle y procedencia del evento; histórico ≠ vigente. |
| F10 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Replay con intervalos relativos, sin bucles bloqueantes. |
| F11 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Alta de regla desde el formulario (no YAML). |
| F12 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Edición y eliminación con confirmación. |
| F13 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Habilitar/deshabilitar con versión esperada. |
| F14 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Validación por campo junto al campo. |
| F15 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Reconocimiento de regla sin selectores. |
| F16 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Conflicto de revisión: el cambio del operador se conserva. |
| F17 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Guardar revisión con HEAD esperado; no toca la red. |
| F18 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Comparar revisiones en Historial. |
| F19 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`run:bash .aigate-evidence/T16/e2e_full.sh` | Restaurar revisión como revisión nueva (journal real en el laboratorio). |
| F20 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Simulación del borrador desde la consola. |
| F21 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Obsolescencia ligada a fuente, base, versión y modelo. |
| F22 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Previsualización del plan con instalables y exclusiones. |
| F23 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`run:bash .aigate-evidence/T16/e2e_full.sh` | Estado del helper: consultar no ejecuta; refrescar es explícito. |
| F24 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`run:bash .aigate-evidence/T16/e2e_full.sh` | Preparar operación con request_id y caducidad, sin enviar. |
| F25 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | Confirmar consume una confirmación y envía una única petición. |
| F26 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | Retirada total exige reconocimiento explícito (también en el servidor). |
| F27 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | APPLY real: nftables del kernel dentro del userns, sin dobles. |
| F28 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | Rollback real a la revisión efectiva anterior. |
| F29 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | Retirada del filtro: solo inet aigate_policy del namespace. |
| F30 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`test:tests/unit/test_application_operations.py` | Journal: persistencia, idempotencia y recuperación. |
| F31 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh` | Verificación independiente con sondas reales de bloqueo. |
| F32 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Vigencia de evidencias: histórica ≠ vigente en la UI. |
| F33 | VALIDATED | `test:tests/unit/test_application_execution_view.py`<br>`run:bash .aigate-evidence/T16/lab.sh` | Contexto de ejecución: chip y estados degradados; scope por namespace real (módulo renombrado al retirar la consola). |
| F34 | VALIDATED | `run:bash .aigate-evidence/T16/security.sh`<br>`test:tests/unit/test_api_system.py` | Capacidades de plataforma publicadas por el servidor. |
| F35 | VALIDATED | `run:bash .aigate-evidence/T16/tours.sh` | Contenido de los 10 tutoriales / 88 pasos ejercitado en Chromium. |
| F36 | VALIDATED | `run:bash .aigate-evidence/T16/tours.sh` | Objetivos del tutorial resueltos en el DOM de React. |
| F37 | VALIDATED | `run:bash .aigate-evidence/T16/tours.sh` | Persistencia del tutorial en el navegador (localStorage). |
| F38 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh`<br>`test:tests/unit/test_api_errors.py` | Estados vacío/carga/error escapados, nunca Markdown. |
| F39 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | Launcher Linux ejecutado sin Node en PATH (arranque del servidor único). |
| F40 | BLOCKED | `file:windows-launcher.ps1` | BLOCKED: no hay host Windows en este entorno; el launcher y los .ps1 de instalación solo se ejercitan como -WhatIf en CI. Garantía pendiente (owner: T14/T17, CI windows-latest). |
| F41 | VALIDATED | `test:tests/unit/test_infrastructure.py` | Makefile y CLI pública de políticas validados por la suite. |
| Q01 | VALIDATED | `run:bash .aigate-evidence/T16/parity.sh`<br>`run:bash .aigate-evidence/T16/parity-frontend.sh` | Ruff (lint/format) sobre src y tests, y eslint/prettier sobre el frontend, en una sola ejecución. |
| Q02 | VALIDATED | `test:tests/unit/test_infrastructure.py` | Suite pytest completa ejecutada en esta campaña (JUnit adjunto). |
| Q03 | VALIDATED | `run:bash .aigate-evidence/T16/parity-frontend.sh` | Lint, tipos y vitest del frontend en una sola ejecución consolidada. |
| Q04 | VALIDATED | `run:bash .aigate-evidence/T16/parity-frontend.sh` | Contrato OpenAPI: el snapshot publicado no deriva del servidor (check-api-drift). |
| Q05 | VALIDATED | `run:bash .aigate-evidence/T16/e2e_full.sh` | E2E Chromium del recorrido operativo contra el servidor único. |
| Q06 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Regresión visual por estado y viewport con informe y piso de ruido. |
| Q07 | VALIDATED | `test:tests/unit/test_application_console.py`<br>`test:tests/unit/test_application_rules.py` | Los módulos sustitutos pasan con las aserciones equivalentes; el módulo de la consola heredada se retiró con ella. |
| Q08 | BLOCKED | `file:.aigate-evidence/T15/ci_status.md` | BLOCKED: el artefacto estático se sirve y se mide en Linux, pero Windows real (WFP, helper, launcher) no está acreditado; solo -WhatIf en CI. Owner: T17 con CI windows-latest. |
| S01 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`run:bash .aigate-evidence/T16/security.sh` | Frontera privilegiada ejercitada de verdad en el userns (token, generación, reconciliación). La regla sudo/sudoers y el helper instalado por root siguen pendientes (T17). |
| S02 | VALIDATED | `run:bash .aigate-evidence/T16/security.sh` | Host/Origin/CSRF/sesión, traversal, cuerpos enormes y lecturas puras. |
| S03 | VALIDATED | `run:bash .aigate-evidence/T16/data_compat.sh` | Datos compatibles en ambos sentidos con el baseline (bytes y semántica). |
| S04 | VALIDATED | `test:tests/unit/test_integrity.py`<br>`test:tests/unit/test_manifest.py` | Integridad y vigencia del bundle; bundle ausente → MONITOR determinista. |
| S05 | IMPLEMENTED | `file:.aigate-evidence/T13/mock_isolation.sh` | Aislamiento de mocks acreditado en T13 (gate mock_isolation) y no re-ejecutado aquí; los mocks nunca acreditan enforcement en esta campaña. |
| V01 | VALIDATED | `run:bash .aigate-evidence/T18/visual_full.sh` | Texturas servidas desde el bundle; sus bytes y SHA-256 los fija `frontend/tests/textures.test.ts` (vitest) y el arnés compara estructura y geometría en los 44 estados. |
| V02 | VALIDATED | `run:bash .aigate-evidence/T18/visual_full.sh` | Fondo por capas del tema; comparado contra el baseline congelado (estructura y geometría; el % de píxeles es informativo). |
| V03 | VALIDATED | `run:bash .aigate-evidence/T18/visual_full.sh` | Superficies y texturas de tarjeta presentes; la geometría la mide el arnés y los bytes los fija `frontend/tests/textures.test.ts`. |
| V04 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Sidebar de dos vistas reales; anclajes y orden comprobados por estado. |
| V05 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Cabecera y chips de estado semántico; textos obligatorios por estado. |
| V06 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Jerarquía (hero, panel, métricas, pie) comprobada por geometría declarada. |
| V07 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Tres tarjetas de TRÁFICO con sus rótulos; estructura verificada por estado. |
| V08 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Iconos del tema renderizados; presencia y orden en el manifiesto de expectativas. |
| V09 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Tipografía/geometría/espaciados en los 4 viewports (1920/1440/1280/1024). |
| V10 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Botones, inputs, selects y estados; comparación completa en modo completo. |
| V11 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Tablas y métricas con sus columnas exactas y alturas declaradas. |
| V12 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Badges ALLOW/BLOCK/ALERT/REVIEW con color y texto; nodos prohibidos comprobados. |
| V13 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Navegación y pestaña activa (?tab=) por estado de captura. |
| V14 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Tooltips de la tarjeta de ayuda y de campos (Tooltip.tsx); estado `trafico-ayuda` capturado. |
| V15 | VALIDATED | `run:bash .aigate-evidence/T16/visual_full.sh` | Tutorial interactivo superpuesto, capturado en el estado de ayuda de Tráfico. |
| X01 | VALIDATED | `test:tests/unit/test_manifest_v2.py`<br>`test:tests/unit/test_inventory.py` | Captura, inventario y manifiesto v2. |
| X02 | BLOCKED | `file:docs/refactor/MIGRATION_MATRIX.md` | BLOCKED: el dataset de features E4 exige un corpus privado ausente en este entorno. |
| X03 | BLOCKED | `file:docs/refactor/MIGRATION_MATRIX.md` | BLOCKED: entrenamiento y publicación del bundle E5 exigen datos privados; no reproducible aquí. |
| X04 | IMPLEMENTED | `file:scripts/demo_walkthrough.py` | Demo pública E9: requiere zeek/tcpdump; no se re-ejecutó en T16 (acreditada en T15). |
| X05 | IMPLEMENTED | `file:src/aigate/application/services/execution.py` | CLI de identidad de ejecución: lectura implementada; launch real con systemd-run no ejercitado aquí. |
| X06 | VALIDATED | `run:bash .aigate-evidence/T16/lab.sh`<br>`run:bash .aigate-evidence/T16/data_compat.sh` | Journal como registro persistente, legible por ambos árboles. |
| X07 | IMPLEMENTED | `file:docs/refactor/MIGRATION_MATRIX.md` | Documentación de la migración actualizada; la §7 la genera parity.sh. |

<!-- END T16 PARITY -->

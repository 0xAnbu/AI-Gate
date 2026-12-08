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
> - **Ticket**: atribución de propiedad en la campaña. `por asignar` salvo que la referencia de
>   paridad la fije (no la fija para ninguna fila: todas quedan `por asignar`).
> - **Estado de migración** hoy: `NOT_STARTED` en todas las filas — la rama de implementación es
>   idéntica al baseline (`BASELINE.md` §1). No se calcula porcentaje de paridad por existencia de
>   código.
> - **Verificación hoy**: tipo de prueba que hoy acredita esa fila en el baseline
>   (`UNIT`, `MOCK`, `INTEGRATION`, `BROWSER`, `VISUAL`, `ENFORCEMENT_REAL`, `PLATFORM_WIN`,
>   `PLATFORM_LINUX`, `MANUAL`, `NINGUNA`). Detalle por módulo en `TEST_COVERAGE_MAPPING.md`.

## 1. Identidad visual (V)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| V01 | Identidad burdeos | `aigate.css` tokens (`--cloth`, `--rose`), `assets.json`, `static/*.webp`; `DESIGN_SYSTEM.md` §3 | `frontend/src/assets/{cloth,rose,metric-cloth}.webp`, `frontend/src/styles/themes/` | por asignar | UNIT (hashes) + VISUAL | Derechos de textura sin confirmar (D-059): no redistribuir |
| V02 | Fondo general | `aigate.css` (capas `--fabric/--scale/--pos/--shade`), `DESIGN_SYSTEM.md` §5 | `frontend/src/styles/`, `frontend/src/app/providers.tsx` | por asignar | VISUAL | — |
| V03 | Texturas/superficies | `theme.inject`, `assets.json`, `scripts/extract_abrigo_assets.py --check` | `frontend/src/components/ui/Card/Card.module.css`, `frontend/src/assets/README.md` | por asignar | UNIT (`test_original_textures_are_served_locally…`) | Servido depende de `server.enableStaticServing` en Streamlit; en React el mecanismo cambia |
| V04 | Sidebar | `app.py` bloque `with st.sidebar`, `st-key-sidebar-bottom`, `TARGETS["brand"/"nav-*"/"sidebar"]` | `frontend/src/layouts/MainLayout.tsx` | por asignar | BROWSER (tour) | Dos vistas reales; la PR #29 declara siete vistas en su último commit |
| V05 | Cabecera | `theme.topbar`, `theme.chip` | `frontend/src/pages/*/PageShell.tsx`, `frontend/src/components/ui/Badge` | por asignar | VISUAL | Chips de estado semántico (`ok`/`warn`/`fail`) |
| V06 | Jerarquía | `theme.hero_text`, `theme.panel_head`, `theme.metrics`, `theme.footer` | `frontend/src/pages/traffic/TrafficPage.tsx`, `pages/rules/RulesPage.tsx` | por asignar | VISUAL | — |
| V07 | Cards específicas | `theme.metrics` (3 tarjetas TRÁFICO: `FLUJOS OBSERVADOS`, `DECISIONES BLOCK`, `REVIEW / ALERT`) | `frontend/src/features/traffic/components/TrafficSummary/` | por asignar | VISUAL | — |
| V08 | Iconos | `theme.icon`, `_icon_css`; `DESIGN_SYSTEM.md` §4 | `frontend/src/components/ui/Icon/` | por asignar | VISUAL | — |
| V09 | Tipografía/geometría/espaciados | `aigate.css`, `DESIGN_SYSTEM.md` §4/§9/§10 (≤1180/≤970/≤700 px) | `frontend/src/styles/`, `*.module.css` | por asignar | VISUAL + BROWSER (1024×768) | Breakpoints del prototipo, no del framework |
| V10 | Botones, inputs, estados | `aigate.css` §7 (`DESIGN_SYSTEM.md`), selectores fijados a `streamlit==1.67.0` (§8) | `frontend/src/components/ui/{Button,Input,Select,MultiSelect,ProgressBar}/` | por asignar | VISUAL | Los selectores Streamlit son el mayor riesgo de deriva visual |
| V11 | Tablas/métricas | `theme.table`, `traffic.COLUMNS` (12 col), `rules._entries_table` | `frontend/src/components/ui/Table/`, `features/traffic/components/DecisionsTable/`, `features/rules/components/RulesTable/` | por asignar | VISUAL | Alto de fila 58 px / `th` 32 px medidos en `HANDOFF.md` |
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
| F07 | Facetas/agregación | `services.facets`, `category_counts`; `traffic._summary_panel` | `features/traffic/components/TrafficSummary/` | por asignar | UNIT | — |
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
| F34 | Capacidades de plataforma | `services.capabilities`, `platform.capabilities`, `app._platform_node` | `frontend/src/lib/capabilities.ts`, `pages/system/SystemPage.tsx` | por asignar | UNIT | Cuatro líneas: plataforma+transporte, ejecución, enforcement, ámbito |
| F35 | Contenido del tutorial | `tour_content.TOURS` (10 tutoriales / 88 pasos) | `features/tours/content.ts`, `features/tours/content/tours.json` | por asignar | UNIT (`test_dashboard_tour`) | Debe preservar textos y objetivos, no solo estructura |
| F36 | Objetivos del tutorial | `tour_content.TARGETS`, `SAFE_CLICKS`, `data-aigate-tour-target` | `features/tours/registry.ts` | por asignar | UNIT + BROWSER | Los selectores son `st-key-*` de Streamlit: no son portables |
| F37 | Persistencia del tutorial | `tour_runtime.js` → `localStorage["aigate.tours.v1"]` | `features/tours/storage.ts` | por asignar | UNIT + BROWSER | Solo en el navegador; no hay datos del operador en el servidor |
| F38 | Vacío/carga/error | `theme.empty`, `theme.callout`, `state.loaded_source` → `(None, error)` | `components/ui/{EmptyState,Loading,ErrorMessage,Alert}/` | por asignar | UNIT/BROWSER | Errores escapados con `theme.esc`, nunca Markdown |
| F39 | Launcher Linux | `linux-launcher.sh` (347 líneas), `make up`, `scripts/e9_demo.py prepare` | `linux-launcher.sh` modificado en la PR #29 | por asignar | MANUAL (clon limpio E9.1) | Sin `sudo`; no instala reglas de red |
| F40 | Launcher Windows | `windows-launcher.ps1` (372 líneas) + `scripts/windows/*.ps1` | `windows-launcher.ps1` modificado | por asignar | PLATFORM_WIN sólo `-WhatIf` en CI | Los `.ps1` de instalación nunca se han ejecutado |
| F41 | CLI/Makefile | `Makefile` (15 targets `.PHONY`), `python -m aigate.{policy,execution,dashboard}` | `Makefile` modificado en la PR #29 | por asignar | INTEGRATION (`test_infrastructure` valida targets) | La CLI de políticas es contrato público (`docs/POLICY.md` §8) |

## 3. Calidad (Q)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| Q01 | Lint/formato Python | `[tool.ruff]` en `pyproject.toml`, `Makefile:lint/format/format-check`, `.pre-commit-config.yaml` | `.github/workflows/tests.yml` modificado | por asignar | INTEGRATION (CI Linux+Windows) | `line-length 100`, `target-version py314` |
| Q02 | Pytest | `[tool.pytest.ini_options]` (`testpaths = ["tests"]`, `pythonpath = ["src"]`), 40 módulos de test | `tests/unit/test_api_*`, `test_application_*`, `test_architecture_boundaries.py` (nuevos) | por asignar | INTEGRATION | 5 módulos de test del baseline se renombran (2) o eliminan (3) en el candidato: ver Q07 |
| Q03 | Lint/types/tests React | **no existe** (no hay frontend en el baseline) | `frontend/eslint.config.js`, `frontend/package.json`, `frontend/src/**/*.test.tsx` | por asignar | NINGUNA | Capacidad nueva; el baseline no tiene equivalente que preservar |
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
| S03 | Datos compatibles | `capture.migrate` (v1→v2 idempotente), `capture/manifest-v2.schema.json`, `capture.routes` | `tests/unit/test_architecture_boundaries.py` | por asignar | UNIT | Migración no destructiva |
| S04 | Integridad/vigencia del bundle | `models.inference._check_compatible_versions`, `features.export.content_fingerprint`, `capture.integrity.{hash_logs,verify_logs}` | `application/services/sources.py` | por asignar | UNIT + MOCK | Bundle ausente en el baseline |
| S05 | Aislamiento de mocks | `fixtures/{agent_probe.py,fixture_server.py}`; procedencia `LAB_DEMO` distinguida en la consola | `frontend/src/mocks/*` (MSW) + `components/feedback/MockBadge/` | por asignar | UNIT | Mocks explícitos y excluidos de producción; nunca declarar enforcement validado por dobles |

## 5. Descubrimientos (no están en `reference/parity.md`)

| ID | Capacidad | Baseline (símbolo) | Candidato `[candidato]` | Ticket | Verificación hoy | Gap / nota |
|---|---|---|---|---|---|---|
| X01 | Captura y contrato de datos | `capture/{inventory,manifest,migrate,provenance,integrity,backfill,routes,pcap2conn,winobs,wincapture}.py`, `config/{routes.yaml,provenance-rules-v1.yaml}` | — | por asignar | UNIT | Seis categorías de procedencia exhaustivas; sin atribución de proceso inventada |
| X02 | Dataset de features (E4) | `features/{dataset,windows,direction,zeek,quality,export,schema}.py`, `make features` | — | por asignar | UNIT + INTEGRATION | Requiere corpus privado (ausente): no reproducible en el SHA congelado |
| X03 | Entrenamiento y publicación del bundle (E5) | `models/{train,evaluation}.py`, `make train`, `models/flow-classifier/` (ausente) | — | por asignar | MOCK (fixtures sintéticos) | FPR 29/88, recall 0,17–0,60 ante proveedor no visto (`PROJECT_STATUS.md` §5) |
| X04 | Demo pública e instalación (E9/E9.1) | `scripts/e9_demo.py`, `var/demo/`, `docs/DEMO.md` | — | por asignar | INTEGRATION (`test_e9_demo`, requiere `zeek`) | Demo es `LAB_DEMO`, no tráfico de agente LLM |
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

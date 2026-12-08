# MIGRATION_MATRIX — funcionalidad existente frente a su destino

> Inventario de todo lo que el producto hace hoy y dónde vivirá después del desacoplamiento. Spec: issue #11. Tickets: #12–#28.
> Estados: `pendiente` · `migrada` · `retirada justificada`. El estado agregado de esta entrega está en §0; las tablas siguientes conservan el mapeo funcional completo y se cierran en el ticket #28.

## 0. Estado actual (tras la entrega del servidor único)

Lo que ya está **migrado y probado** (commits `0828edb` + `38a9b56`, PR #29):

| Área | Estado | Evidencia |
|---|---|---|
| Salud, identidad de instancia y capacidades normalizadas | `migrada` | `/api/v1/system/health`, `/api/v1/system/capabilities`, `tests/unit/test_api_system.py` |
| Sesión local y admisión (Host/Origin/CSRF) | `migrada` | `tests/unit/test_api_system.py` (403 por Host, Origin, token forjado) |
| Descubrimiento de fuentes, upload con límites y validación | `migrada` (backend) | `application/services/sources.py`, `/api/v1/sources`, `test_api_operations.py` |
| MONITOR, filtros, agregación, facetas, evidencias, replay | `migrada` (backend) | `application/services/traffic.py`, `/api/v1/traffic/*` |
| Reglas: esquema, borrador, alta/edición/borrado, habilitar, validar, importar | `migrada` | `application/services/rules.py`, `/api/v1/rules*`, `test_api_rules.py` |
| Reconocimiento obligatorio de regla sin selectores y conflictos de versión | `migrada` (backend) | `test_api_rules.py`: 422 `no_selectors`, 409 `revision_conflict` |
| Revisiones: guardar, historial, comparación, restauración | `migrada` | `/api/v1/revisions*`, `test_api_rules.py` |
| Simulación con plan, impacto y validación | `migrada` (backend) | `/api/v1/simulation`, `test_api_operations.py` |
| Journal de operaciones y estados de seguridad | `migrada` (backend) | `/api/v1/operations*`, `test_api_operations.py` |
| Enforcement: estado conocido, refresco explícito, preparar, confirmar | `migrada` (backend) | `/api/v1/enforcement/*`, `test_api_operations.py` |
| Ejecución: estado del contexto | `migrada` (backend) | `/api/v1/execution/status` |
| Verificación independiente y vigencia de evidencias | `migrada` (backend) | `/api/v1/verification*` |
| Servido del frontend compilado con integridad y SPA fallback | `migrada` | `tests/unit/test_api_frontend.py` (11 casos) |
| Launchers y `make` apuntando al servidor único; salud migrada | `migrada` | `linux-launcher.sh`, `windows-launcher.ps1`, `scripts/windows/run.ps1`, `Makefile` |
| CI con jobs de calidad, contrato/artefacto y arranque real en Linux y Windows | `migrada` | `.github/workflows/tests.yml` |
| Sistema de diseño (tokens, tipografía, tema burdeos) y layout | `migrada` (frontend) | `frontend/src/styles/`, `frontend/src/layouts/` |

Sigue `pendiente`: las **pantallas de features en React** (tráfico, reglas+revisiones+simulación, enforcement+verificación+historial), los **tutoriales** migrados, el **modo mock MSW** y la **retirada de Streamlit**. Mientras falten, la consola Streamlit sigue disponible como adaptador y no se declara paridad.


Convención de rutas futuras: `application/` = `src/aigate/application/services/`, `api/` = `src/aigate/api/routes/`, `web` = `frontend/src/features/`.

## 1. Sistema y capacidades

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Salud del servidor | `/_stcore/health` (Streamlit), sondado por `linux-launcher.sh:36,269` y `windows-launcher.ps1:59` | `GET /api/v1/system/health` en `api/` | launcher (indirecta) | pendiente |
| Detección de «ya en marcha» y de puerto propio | PID en `ss -ltnp` + `/proc/<pid>/cmdline` con `dashboard/app.py` | endpoint de salud con identidad de instancia, consumido por ambos launchers | launcher (indirecta) | pendiente |
| Capacidades por plataforma | `services.capabilities` + tarjeta lateral `app.py:48-63` | `application/capabilities.py` + `GET /api/v1/system/capabilities` + `web/` (indicadores globales) | `test_dashboard_services.py` (parcial) | pendiente |
| Contexto de ejecución (cgroup/Job Object) | `services.execution_view`, `execution/` CLI | `application/execution.py` + `GET /api/v1/execution/status` | `test_execution_identity.py`, `test_execution_windows.py` | pendiente |
| Precondiciones de arranque (loopback, no elevado) | `dashboard/__main__.py:26-41` | arranque del servidor ASGI nuevo, mismo rechazo | — | pendiente |

## 2. Fuentes y tráfico

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Descubrimiento de fuentes | `services.available_sources` | `application/sources.py` + `GET /api/v1/sources` + `web/traffic` | `test_dashboard_services.py` | pendiente |
| Upload con límite y validación | `services.store_upload` (5 MiB, extensiones, nombre por hash) | `application/sources.py` + `POST /api/v1/sources/upload` (límite y validación también en `api/`) | `test_dashboard_services.py` | pendiente |
| Carga de tráfico e invalidación de caché | `state._load`, `traffic.py:637` | `api/cache` con claves por identidad y versión + TanStack Query | `test_dashboard_services.py` | pendiente |
| Evaluación MONITOR y evidencias de clasificación | `services.monitor` → `policy.api.run_monitor` | `application/traffic.py` + `POST /api/v1/traffic/monitor` | `test_dashboard_services.py`, `test_policy_ml_events.py` | pendiente |
| Filtros con semántica de dominio | `services.filter_decisions`, estado `f_*` de la vista | `application/traffic.py` (servidor) + controles en `web/traffic` | `test_dashboard_services.py` | pendiente |
| Agregación y paginación | `traffic.py` (tabla y `t_page`) | `application/traffic.py` con parámetros de página + `web/traffic` | — | pendiente |
| Procedencia de eventos y replay | `services.replay_frame`, `replay_position` | `application/traffic.py` + `web/traffic` (solo reproducción visual) | `test_dashboard_services.py` | pendiente |
| Detalle de evento y contexto de ejecución | `traffic.py` (`detail_event`) | `web/traffic` + `application/execution.py` | — | pendiente |

## 3. Reglas y revisiones

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Esquema y borrador de reglas | `policy.store` (`state.json`), editor `rules.py` | `GET /api/v1/rules/schema`, `GET /api/v1/rules/draft` + `web/rules` | `test_policy_store.py` | pendiente |
| Alta y edición con versión esperada | `rules._submit_rule` (rules.py:168-207) | `application/rules.py` + `POST`/`PUT /api/v1/rules/{id}` | `test_dashboard_ui.py` (AppTest) | pendiente |
| Borrado, habilitar, deshabilitar | diálogos de `rules.py`, `policy.store` | `application/rules.py` + `DELETE` y `POST /api/v1/rules/{id}/enabled` | `test_dashboard_ui.py` | pendiente |
| Validación de dominio | `policy.rules.validate_rules` invocada desde la vista | `application/rules.py` + `POST /api/v1/rules/validate` (autoridad) | `test_policy_rules.py` | pendiente |
| Reconocimiento de regla sin selectores | `rules.py:174` (solo vista) | `application/rules.py`: precondición obligatoria en backend | `test_dashboard_ui.py` | pendiente |
| Conflictos de revisión | `rules._conflict_banner` (668-717), `store.RevisionConflict` | `application/rules.py` y `application/revisions.py` + diálogo en `web/rules` | `test_policy_store.py`, `test_dashboard_ui.py` | pendiente |
| Guardar revisión | `policy.store` + diálogo `rules.py` | `application/revisions.py` + `POST /api/v1/revisions` | `test_policy_store.py` | pendiente |
| Historial, comparación y restauración | `policy.__main__` (`history`, `diff`, `restore`) y `rules.py` | `application/revisions.py` + `GET /api/v1/revisions`, `POST /api/v1/revisions/{id}/restore` + `web/history` | `test_policy_store.py` | pendiente |

## 4. Simulación

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Simulación y plan | `services.simulate` → `policy.api.run_simulate/run_plan` | `application/simulation.py` + `POST /api/v1/simulation` | `test_dashboard_services.py`, `test_policy_engine.py` | pendiente |
| Identidad de simulación y obsolescencia | `services.simulation_key`, `stale_reasons` | `application/simulation.py` (el backend declara la obsolescencia) | `test_dashboard_services.py` | pendiente |
| Explicaciones y limitaciones | resultado del motor, renderizado en `rules.py` | `application/simulation.py` (contrato) + `web/simulation` | `test_policy_engine.py` | pendiente |

## 5. Enforcement, operaciones y verificación

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Estado del helper y refresco | `Console.refresh_status`, `status_view` | `application/operations.py` + `GET /api/v1/enforcement/status`, `POST .../refresh` | `test_dashboard_operations.py` | pendiente |
| Preparación de operación | `Console.prepare` + `rules._open_confirmation` | `application/operations.py` + `POST /api/v1/enforcement/prepare` | `test_dashboard_operations.py` | pendiente |
| Confirmación con reconocimiento de borrado total | diálogo `rules.py:516-648` (`removes_all`) | `application/operations.py`: precondición en backend | `test_dashboard_ui.py` | pendiente |
| Journal de operaciones | `dashboard/operations.py` (ya libre de Streamlit) | `application/operations.py` + `GET /api/v1/operations`, `/{id}` | `test_dashboard_operations.py` | pendiente |
| Resolución de operación no resuelta | botón de reintento `rules.py:1266-1290` | `application/operations.py` + `POST /api/v1/operations/{id}/resolve` + `web/enforcement` | `test_dashboard_operations.py` | pendiente |
| Idempotencia, cerrojo de envío, TTL de confirmaciones | `dashboard/operations.py` | igual, movido a `application/operations.py` sin cambios de garantías | `test_dashboard_operations.py` | pendiente |
| Readiness y bloqueo previo a mutar red | `services.readiness/blocking`, `network_ops_disabled` | `application/operations.py`: capacidad y precondiciones re-verificadas en backend | `test_dashboard_services.py`, `test_dashboard_ui.py` | pendiente |
| Verificación independiente y sondas | `dashboard/verification.py` (ya libre de Streamlit) | `application/verification.py` + `POST /api/v1/verification` | `test_dashboard_services.py` (parcial) | pendiente |
| Evidencias: vigencia frente a histórico | `services.correlate`, `is_current`, panel `rules.py:1438-1550` | `application/verification.py` + `GET /api/v1/verification/evidence` + `web/verification` | — | pendiente |
| Identidad acreditada del agente | `services.agent_identity`, `execution.load_record/verify` | `application/execution.py` | `test_execution_identity.py` | pendiente |

## 6. Presentación, diseño y tutoriales

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Identidad visual «abrigo burdeos» | `theme.py` + `aigate.css` + `.streamlit/config.toml` | `frontend/src/styles/{tokens,globals,typography}.css` + `themes/burgundy.css` | `test_dashboard_ui.py` (parcial) | pendiente |
| Texturas e iconos | `static/*.webp` (1,3 MB), `assets.json`, máscaras SVG en `theme.py` | `frontend/src/assets` + `styles`, con fallback local documentado | — | pendiente |
| Componentes (tablas, badges, callouts, métricas) | constructores de HTML en `theme.py` | `frontend/src/components/ui` y `feedback` | `test_dashboard_ui.py` (parcial) | pendiente |
| Layout, navegación y barra lateral | `app.py:74-88` | `frontend/src/layouts` + `app/` (rutas) | — | pendiente |
| Rutas del producto `/trafico`, `/reglas` | `st.navigation`, `tour_content.py:32` | React Router, mismas rutas | — | pendiente |
| Motor de tutoriales | `tour.py` | `frontend/src/features/tours` (motor) | `test_dashboard_tour.py` | pendiente |
| Contenido de tutoriales (87 features) | `tour_content.py` (2026 líneas) | contenido declarativo en `frontend/src/features/tours` | `scripts/tour_matrix.py --check`, `docs/TOUR_COVERAGE.md` | pendiente |
| Vinculación de pasos | clases DOM `.st-key-*` (`tour_content.py:510`) | `data-tour-id` estables en componentes | `test_dashboard_tour.py` | pendiente |
| Persistencia de progreso del tutorial | `tour_runtime.js` + `st.iframe` | almacenamiento en el frontend | `scripts/tour_browser_check.py` | pendiente |
| Mensajes flash y errores de UI | `state._flash`, `st.error` | `frontend/src/components/feedback` | — | pendiente |

## 7. Ejecución, distribución y automatización

| Funcionalidad | Dónde está hoy | Dónde vivirá | Pruebas actuales | Estado |
|---|---|---|---|---|
| Un solo comando Linux | `linux-launcher.sh` (+ `make up`) | mismo script; arranca el servidor nuevo con idénticos parámetros | CI `windows-launcher.ps1 -WhatIf`; sin prueba de launcher en Linux | pendiente |
| Un solo comando Windows | `windows-launcher.ps1` + `scripts/windows/{install,lab,run}.ps1` | mismos scripts | CI `-WhatIf` | pendiente |
| Entorno virtual y hash de requisitos | `linux-launcher.sh`, `scripts/windows/install.ps1` | sin cambios de contrato | — | pendiente |
| Preparación del demostrador | `scripts/e9_demo.py prepare`, invocado por ambos launchers | sin cambios | `tests/integration/test_e9_demo.py` | pendiente |
| Laboratorio de namespaces | `scripts/e8_userns_lab.py serve` (`make dashboard-lab`, 8599) | sin cambios | `test_dashboard_userns.py` | pendiente |
| Distribución del frontend compilado | no existe | directorio de distribución versionado, generado, con integridad y versión | — | pendiente |
| CI | `.github/workflows/tests.yml`: ruff + pytest en Linux y Windows | mismo workflow ampliado (frontend, contrato, launcher, e2e, fronteras) | el propio CI | pendiente |
| Demonio de documentación de UI | `scripts/build_interactive_demo.py` → `docs/demo/*.html` | se adapta o se retira con justificación en el ticket #28 | — | pendiente |

## 8. Lo que no se migra

| Elemento | Motivo | Ticket |
|---|---|---|
| `dashboard/app.py`, `dashboard/theme.py`, `dashboard/tour.py`, `dashboard/tour_runtime.js`, `dashboard/aigate.css` | Piezas de la interfaz Streamlit, sustituidas por React | #28 |
| `dashboard/state.py` | Pegamento de `cache_resource`/`cache_data` | #28 |
| `test_dashboard_ui.py`, `test_dashboard_tour.py`, `test_dashboard_execution.py` | Dependen de AppTest, `proto.body` y `at.get("iframe")` | #09–#13, #28 |
| `streamlit` como dependencia de ejecución | Objetivo del desacoplamiento | #28 |
| `dashboard/__main__.py` y `python -m aigate.dashboard` | Se conservan como **adaptador de compatibilidad**, sin interfaz ni lógica propias | #15, #28 |

## 9. Criterios de cierre (§22 del mandato) → ticket responsable

| Criterio | Ticket |
|---|---|
| Carpeta `frontend/` claramente identificable | #20 |
| Backend probado sin React | #13 |
| Frontend desarrollable sin Python | #25 |
| Lógica de negocio fuera de los componentes visuales | #21, #22 |
| Garantías del firewall independientes del navegador | #18, #19 |
| API tipada, versionada y documentada | #13, #27 |
| Núcleo con sus responsabilidades intactas | #12, #28 |
| Sin regresiones funcionales no documentadas | #28 |
| Identidad burdeos preservada | #20 |
| Tutoriales migrados | #24 |
| Datos y revisiones compatibles | #16, #17, #28 |
| Launchers Linux y Windows conservan contratos | #26 |
| Usuario final sin Node.js | #26 |
| Streamlit deja de ser dependencia funcional | #28 |
| Pruebas previas conservadas o sustituidas con justificación | #14, #21, #22, #23, #28 |
| GitHub Actions valida la arquitectura nueva | #27 |
| Limitaciones no acreditadas documentadas | #28 |

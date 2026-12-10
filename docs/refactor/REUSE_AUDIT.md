# Auditoría de reutilización del PR #29 — T01

> Documento de decisión de la campaña de migración AI-Gate. **Nada de este PR se ha importado**:
> el trabajo aquí registrado es una auditoría de solo lectura. La incorporación se ejecuta, si
> procede, en el ticket propietario de cada área con `git cherry-pick -x` o extracción de hunks.

## 1. Cabecera, identidad del objeto auditado y método

| Dato | Valor verificado | Comando |
|---|---|---|
| Head auditado | `9fca40c1b9592ee1e5a971e800a02e64f57dc8b9` | `git rev-parse HEAD` (worktree candidato) |
| Base de campaña | `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c` | `git ls-remote` / `origin/main` fijado |
| Commits del PR | **20** | `git rev-list --count origin/main..HEAD` |
| Ficheros cambiados | **331** | `git diff --name-only origin/main...HEAD \| wc -l` |
| Delta de líneas | **+42570 / −10281** | `git diff --numstat origin/main...HEAD` sumado |
| Reparto por estado | 283 A · 19 D · 22 M · 7 R (R061, R098, R099, 4×R100) | `git diff --name-status origin/main...HEAD \| cut -c1 \| sort \| uniq -c` |
| Commits nuevos desde el head auditado | **ninguno** | `git ls-remote origin 'refs/heads/refactor/desacoplamiento-frontend-backend' 'refs/pull/29/*'` → `9fca40c…` en `refs/pull/29/head` **y** en la rama |
| Estado del PR (metadata) | `OPEN`, `headRefOid 9fca40c…`, 20 commits | `gh pr view 29 --repo 0xAnbu/AI-Gate --json headRefOid,commits,state` (ejecutado por el lote C) |

**Consulta `gh` y `updatedAt`.** El lote C ejecutó `gh pr view 29 --repo 0xAnbu/AI-Gate --json
headRefOid,commits,state` y obtuvo `9fca40c1b9592ee1e5a971e800a02e64f57dc8b9`, `20` commits, estado
`OPEN`. En el momento de consolidar este documento la credencial de `gh` del entorno estaba
inválida (`HTTP 401: Bad credentials`) y **`updatedAt` no pudo observarse**; en su lugar se
registra una comprobación más fuerte, que no depende de la API: `git ls-remote` devuelve
`9fca40c…` tanto para `refs/pull/29/head` como para la rama histórica
`refs/heads/refactor/desacoplamiento-frontend-backend`, es decir, **no hay commits nuevos** y el
objeto auditado es el vigente. (`refs/pull/29/merge` = `33ff42e…` es el merge sintético de
GitHub, no un commit del PR.)

**Método.** Tres lotes independientes de auditoría de solo lectura sobre el worktree candidato
(detached en `9fca40c`) contrastados contra el baseline inmutable (`1f8e06b`):

- **Lote A** — backend, dominio, API y scripts (`batch-a-backend.md`): commits `0828edb`,
  `38a9b56`, `aedf3f3`, `6ee189f`, 68 ficheros con decisión por fichero.
- **Lote B** — frontend React (componentes, estado, contrato tipado, tours, mocks)
  (`batch-b-frontend.md`): 8 commits de frontend, 195 ficheros de `frontend/src` con decisión por
  grupo.
- **Lote C** — retirada de Streamlit, pruebas, CI, launchers, `dist` y documentación
  (`batch-c-infra.md`): `08a9697`, `886a982`, `fd27e10`, `53dcbc5`, `44c2d14`, `e6338bc`,
  `f6f4909`, `81c4307`; matriz de pérdida de pruebas y análisis de CI desde los logs de
  `run 48105943322`.

Cada lote trabajó sin escribir en repositorio. Este documento consolida sus veredictos; **cada
cifra que se reafirma aquí fue re-ejecutada por T01** (ver `report-T01.md`), y las que no
coincidieron con el lote de origen se corrigen en el texto y se anotan allí.

**Regla de reutilización.** Un candidato sin **revisión independiente** no es reutilizable
(INVARIANTS: «Reutiliza únicamente commits/fragmentos revisados independientemente»). Las
decisiones de este documento son la *propuesta* del auditor; la ejecución en el ticket
propietario exige además la revisión separada del diff incorporado (`review` del ticket) y
evidencia de pruebas reproducible asociada al nuevo SHA. El CI histórico del PR #29 **no**
acredita equivalencia: cinco de sus seis jobs fallan en el head auditado (§8).

## 2. Tabla de commits (20/20)

Decisiones por commit según los tres lotes. «Atómico» = ¿puede aplicarse con
`git cherry-pick -x <sha>` sin arrastrar nada rechazado ni romper el árbol?

| # | SHA | Asunto | Ficheros | Áreas | Decisión | ¿Atómico? | Prerrequisitos (commits del PR #29) | Nota |
|---|---|---|---|---|---|---|---|---|
| 1 | `81c4307` | docs(refactor): spec, tickets y línea base del desacoplamiento | 7 (+396/−0) | docs:5, `README.md`, `AGENTS.md` | REUSE_WITH_CORRECTIONS (solo `AGENTS.md` + `docs/agents/*`) | No (toma parcial) | — | `docs/refactor/{BASELINE,MIGRATION_MATRIX}` **no** se toman: la campaña tiene su baseline congelada |
| 2 | `0828edb` | feat(api): servidor único FastAPI con reglas, tráfico y enforcement | 40 (+3885/−18) | `src/aigate/api`:15, tests:6, `src/aigate/dashboard`:4, docs:4, `src/aigate/application`:3, launchers:2, deps:2, `Makefile`, CI | REUSE_WITH_CORRECTIONS | No | `38a9b56` (importa `application.{config,facade}` y `_compat`) | Deja `dashboard/{services,verification}.py` sin compilar y sin `python-multipart` la API no arranca |
| 3 | `38a9b56` | refactor(application): capa de aplicación extraída y adaptadores de compatibilidad | 15 (+1947/−1584) | `src/aigate/application`:12, `src/aigate/dashboard`:3 | REUSE_WITH_CORRECTIONS | No | `0828edb` (`api/**` lo consume, `_compat.py` lo importan los adaptadores) | Traslado fiel (1 584 líneas movidas); pareja indivisible con `0828edb` |
| 4 | `681eeb5` | feat(frontend): consola React con sistema de diseño burdeos y contrato tipado | 117 (+17475/−0) | frontend:116, `.gitignore` | REUSE_WITH_CORRECTIONS | No | `0828edb`+`38a9b56` (el contrato OpenAPI se genera de `create_app()`) | Mezcla 5 naturalezas (diseño, contrato, IA de 7 vistas, `dist`, docs): exige extracción por hunks |
| 5 | `e6338bc` | docs(refactor): estado real de la matriz tras el servidor único | 1 (+27/−1) | docs | REJECT | No | — | Declara `migrada` launchers y CI que fallan (REG02) |
| 6 | `f6f4909` | docs(refactor): informe final con lo ejecutado y lo no validado | 1 (+98/−0) | docs | REJECT | No | — | Superado por `fd27e10`, que endurece afirmaciones falsas; no importar |
| 7 | `6ee189f` | fix(api): evidencias por event_id y multipart en el cliente | 4 (+84/−3) | `src/aigate/api`:1, tests:1, frontend:2 | REUSE_WITH_CORRECTIONS | Parcial (2 ficheros backend+tests; los 2 de frontend van al lote B) | `0828edb` (ruta `/traffic/evidence`) | Corrige un 404 real; 7 líneas + prueba contra fixture real |
| 8 | `44c2d14` | docs(frontend): guía de la consola React y estado real del proyecto | 6 (+151/−3) | docs:5, `README.md` | REUSE_WITH_CORRECTIONS (parcial) | No | `681eeb5`…`67d3685` | Tomar `FRONTEND_GUIDE.md` y los hunks de `README.md`; descartar la tabla de `PROJECT_STATUS.md` |
| 9 | `e3022a6` | feat(tours): contenido declarativo migrado a JSON para el motor React | 3 (+2681/−1) | frontend:1, `scripts/export_tours.py`, `Makefile` | REUSE_WITH_CORRECTIONS | No (el contenido debe corregirse) | — | `tours.json` paritario (10/88/87/92) pero con 92 objetivos selectores de Streamlit |
| 10 | `a9ccec5` | feat(frontend): pantalla de tráfico contra la API real (#21) | 29 (+2415/−23) | frontend:29 | REUSE_WITH_CORRECTIONS | No | `681eeb5` | Capa de datos reutilizable; `DecisionsTable`/`TrafficPage` deben rehacerse (12 columnas, filtros, paginación) |
| 11 | `15cad9d` | feat(tours): motor de tutoriales con objetivos propios y contenido validado (#24) | 14 (+1026/−0) | frontend:14 | REUSE_WITH_CORRECTIONS | Parcial (motor y `body.tsx` sí; `TourOverlay.tsx`+CSS no) | `e3022a6`, `681eeb5` | El motor es puro y testeable; la tarjeta modal no reproduce el runtime del baseline |
| 12 | `325c976` | feat(frontend): enforcement, ejecución, verificación e historial (#23) | 43 (+4090/−0) | frontend:43 | REUSE_WITH_CORRECTIONS | Casi (atómico respecto de `frontend/src`) | `681eeb5` | Añade rutas `execution`/`verification`/`history` que hay que recalificar si se corrige REG04 |
| 13 | `6cd5047` | feat(frontend): reglas, revisiones y simulación contra la API real (#22) | 37 (+4542/−19) | frontend:37 | REUSE_WITH_CORRECTIONS | **Sí, el más cercano** | `681eeb5` | Corregir `presentCorrelation('diverged')` a los estados reales |
| 14 | `aedf3f3` | refactor(scripts): los scripts consumen la capa de aplicación | 16 (+3114/−10) | frontend:12, scripts:4 | REUSE_WITH_CORRECTIONS | No (mensaje ajeno al 75 % del diff) | `38a9b56` | Tomar solo los 4 hunks de scripts; los 12 ficheros de frontend (MSW/E2E) pertenecen a otros commits |
| 15 | `67d3685` | feat(frontend): modo simulado con MSW y desarrollo sin backend (#25) | 18 (+1528/−210) | frontend:18 | REUSE_WITH_CORRECTIONS | No | `681eeb5`, `aedf3f3` (mocks creados ahí) | Añadir aserción anti-MSW en el bundle antes de aceptarlo |
| 16 | `08a9697` | refactor!: retirar Streamlit y dejar el servidor único (#28) | 45 (+329/−9722) | `src/aigate/dashboard`:19, tests:8, scripts:6, docs:4, api:1, `.streamlit`:1, configs:4 | **REJECT** como commit (hunks: ver §6) | No | todo lo anterior | Borra consola operativa, `.streamlit`, 3 módulos de test y 4 scripts; los hunks de launcher/`pyproject`/`gitignore`/renombres de test sí son rescatables |
| 17 | `886a982` | test(e2e): recorrido real en Chromium contra el servidor único | 2 (+34/−5) | frontend:2 | REUSE_WITH_CORRECTIONS | No | `0828edb` (servidor y `/api/v1/system/health`) + `08a9697` (`-m aigate.api`); **nada de `9fca40c`**: el spec solo necesita el DOM de las 7 vistas, que se rehace según §6.4 y no se importa | Debilita dos aserciones (`[201,422]`) y su `webServer` no arranca en CI |
| 18 | `fd27e10` | docs+ci: informe final y job de end-to-end | 2 (+111/−55) | docs:1, CI:1 | REIMPLEMENT (job `e2e`) / **REJECT** (`FINAL_REPORT.md`) | No | `886a982` | El job es rescatable con correcciones; el informe afirma resultados falsos |
| 19 | `53dcbc5` | docs: alinear arquitectura y desarrollo con la retirada de Streamlit | 2 (+3/−3) | docs:2 | REUSE_WITH_CORRECTIONS | Sí (2 ficheros, 3 líneas) | `08a9697` | Ambas frases son ciertas en su SHA; invertir la coletilla de compatibilidad |
| 20 | `9fca40c` | feat(frontend): navegación completa con las siete vistas | 2 (+11/−1) | frontend:2 | REIMPLEMENT | No | `681eeb5`, `325c976` | 10 líneas que son exactamente la decisión de IA que REG04 cuestiona; solo cambia `built_at` del manifiesto |

Reproducción: `git log --reverse --format='%h %s' origin/main..HEAD`,
`git show --numstat --pretty=format: <sha>` y
`git show --pretty=format: --name-only <sha> | sed '/^$/d' | wc -l`.

## 3. Clasificación por área (331/331 ficheros)

Cada uno de los **331** paths cambiados aparece **exactamente una vez** en las tablas siguientes
(331 filas). Columnas: `Δ` = estado en `git diff --name-status origin/main...HEAD`
(A/M/D/R); `Cap.` = identificador de capacidad de `docs/refactor/{BASELINE,MIGRATION_MATRIX}.md`;
`Evidencia` = sección del fichero de lote que sostiene la decisión
(`A` = `batch-a-backend.md`, `B` = `batch-b-frontend.md`, `C` = `batch-c-infra.md`).

Decisiones: `REUSE_APPROVED` · `REUSE_WITH_CORRECTIONS` · `REIMPLEMENT` · `REJECT` ·
`NOT_APPLICABLE`. Una decisión de fila **no** autoriza la importación: ver §6 y §1 (revisión
independiente obligatoria).

**Histograma global de las 331 filas:**

| Decisión | Ficheros |
|---|---|
| REUSE_WITH_CORRECTIONS | 203 |
| REUSE_APPROVED | 90 |
| REJECT | 24 |
| REIMPLEMENT | 9 |
| NOT_APPLICABLE | 5 |
| **Total** | **331** |

### 3.1 backend/api (15 ficheros)

Backend nuevo sobre dominio congelado: `src/aigate/{policy,enforcement,capture,models,platform,execution}`
**no cambia en toda la PR** (`git diff --name-status origin/main...HEAD -- src/aigate/{policy,enforcement,capture,models,platform,execution}`
→ vacío), así que `/api/v1` es capacidad nueva (Q04) y no una segunda lógica de negocio.

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `src/aigate/api/__init__.py` | A | Q04 | REUSE_APPROVED | Docstring + export de la fábrica; sin lógica | A §2 #1 |
| `src/aigate/api/__main__.py` | A | F41 | REUSE_APPROVED | Reproduce las precondiciones de `aigate.dashboard`: loopback obligatorio, rechazo de ejecución elevada, puerto 8501 | A §2 #2 |
| `src/aigate/api/app.py` | A | Q04 | REUSE_WITH_CORRECTIONS | Fábrica inyectable correcta y único sitio de composición; `LocalRequestGuard` re-importa `ApiError` (código muerto) y `create_app` depende de `frontend_dist` | A §2 #3, §3.a |
| `src/aigate/api/domain_errors.py` | A | Q04 | REUSE_WITH_CORRECTIONS | Traduce errores por **nombre de clase**: un renombre degrada a `precondition_failed` 422 en silencio; el fallback `"execution" in module` es heurística de texto | A §2 #4 |
| `src/aigate/api/errors.py` | A | Q04 | REUSE_APPROVED | Códigos estables + manejadores únicos; `_unexpected` no filtra traza al cliente | A §2 #5 |
| `src/aigate/api/frontend.py` | A | Q08 | REUSE_WITH_CORRECTIONS | Manifiesto+hash y `relative_to` (sin traversal) correctos; el 503 manda al operador final a `npm ci && npm run build` y el fallback SPA sirve `index.html` a cualquier ruta | A §2 #6, §3.d |
| `src/aigate/api/routes/__init__.py` | A | Q04 | REUSE_APPROVED | Reexport de routers; sin lógica | A §2 #7 |
| `src/aigate/api/routes/enforcement.py` | A | F22 | REUSE_WITH_CORRECTIONS | Lectura ≠ refresco y `confirm` no reenvía con otro id; **pero** `POST /operations/{op_id}/resolve` es un stub que promete registrar y solo valida | A §2 #8, §3.b |
| `src/aigate/api/routes/rules.py` | A | F11 | REUSE_APPROVED | Traduce HTTP↔caso de uso, toda garantía en `RuleService` | A §2 #9 |
| `src/aigate/api/routes/system.py` | A | F34 | REUSE_APPROVED | `health`/`capabilities`/`session`; ninguno reconcilia ni toca el helper | A §2 #10 |
| `src/aigate/api/routes/traffic.py` | A | F01 | REUSE_WITH_CORRECTIONS | Revalida `source_id` contra `available_sources`; `/evidence` y `/replay` recalculan el MONITOR por petición con `use_model=True` ignorando la selección del operador (REG21) | A §2 #11, §4 |
| `src/aigate/api/schemas/__init__.py` | A | Q04 | REUSE_APPROVED | Reexport de esquemas | A §2 #12 |
| `src/aigate/api/schemas/rules.py` | A | F11 | REUSE_APPROVED | El cuerpo es `dict` y el dominio manda (`rules/schema`): no duplica el contrato de regla | A §2 #13 |
| `src/aigate/api/schemas/system.py` | A | F34 | REUSE_APPROVED | Estados de capacidad como `Literal` de los 5 del mandato | A §2 #14 |
| `src/aigate/api/security.py` | A | S02 | REUSE_APPROVED | Loopback por `ApiSettings.local`, `Host` allowlist, `Origin`+CSRF HMAC con `compare_digest`, sesiones ≤64, cookie HttpOnly/SameSite=strict; declara que loopback no aísla de procesos locales | A §2 #15, §3.c |

### 3.2 application (27 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `src/aigate/application/__init__.py` | A | Q02 | REUSE_APPROVED | Reglas de dependencia escritas (no importa FastAPI/Starlette/Streamlit) | A §2 #16 |
| `src/aigate/application/capabilities.py` | A | F34 | REUSE_APPROVED | Siete responsabilidades, cinco estados; Windows se declara `unvalidated` con motivo | A §2 #17 |
| `src/aigate/application/config.py` | A | F34 | REUSE_APPROVED | Config por entorno (6 variables de `BASELINE.md` §7.2), rutas relativas rechazadas, `userns-lab` exige `AIGATE_ENFORCER_LAB_CONFIG` | A §2 #18 |
| `src/aigate/application/facade.py` | A | S01 | REUSE_APPROVED | Composición con transporte inyectable; `confirm` invalida ante cambios de contexto y `dispatch` reenvía la petición persistida (mismo `request_id`) | A §2 #19 |
| `src/aigate/application/ports.py` | A | Q02 | REUSE_APPROVED | Declara explícitamente que **no** hay puertos propios y por qué (no inventa abstracción) | A §2 #20 |
| `src/aigate/application/services/__init__.py` | A | Q02 | REUSE_APPROVED | Mapa de responsabilidades del paquete | A §2 #21 |
| `src/aigate/application/services/execution.py` | A | F33 | REUSE_APPROVED | Solo lectura de `/proc` + registro 0600; degrada a `UNSUPPORTED` sin backend | A §2 #22 |
| `src/aigate/application/services/operations.py` | R | F25 | REUSE_APPROVED | R100: traslado de `dashboard/operations.py` con misma lógica (journal 0700, `consume` atómico, `sending` antes de enviar, `unknown` sin reintento) | A §2 #23 |
| `src/aigate/application/services/revisions.py` | A | F17 | REUSE_APPROVED | `correlate` exige id+digest+plan del mismo agente; `_NoTransport` garantiza cálculo local | A §2 #24 |
| `src/aigate/application/services/rules.py` | A | F11 | REUSE_APPROVED | Autoridad del almacén en la capa de aplicación: valida, exige ack, versión esperada, `id` de cuerpo == ruta | A §2 #25 |
| `src/aigate/application/services/simulation.py` | A | F20 | REUSE_APPROVED | Delega en `policy.api.run_simulate/run_plan/run_validate` (mismo código que la CLI) + `key` de obsolescencia | A §2 #26 |
| `src/aigate/application/services/sources.py` | A | F02 | REUSE_APPROVED | Sin globbing desde el cliente; subida por sha256, rechaza Joblib/código, `os.replace` atómico, tope 5 MiB | A §2 #27 |
| `src/aigate/application/services/traffic.py` | A | F04 | REUSE_APPROVED | No reimplementa E5: `monitor` → `policy.api.run_monitor`; añade huella y facetas | A §2 #28 |
| `src/aigate/application/services/verification.py` | R | F31 | REUSE_WITH_CORRECTIONS | R099: traslado fiel (sondas fijas, veredicto, `is_current`), pero mantiene estado global `_SERVERS` y arranca procesos fixture desde un `POST`, sin cuota | A §2 #29 |
| `src/aigate/dashboard/__init__.py` | M | Q02 | REUSE_WITH_CORRECTIONS | Adaptador de compatibilidad; mantener mientras Streamlit siga siendo la consola operativa | A §2 #31; C §1.1 |
| `src/aigate/dashboard/__main__.py` | M | F41 | REUSE_WITH_CORRECTIONS | Alias de `api.__main__.main` (fijado por `test_application_services.py`): la CLI histórica debe seguir existiendo hasta la sustitución | A §4 (REG08); C §1.1 |
| `src/aigate/dashboard/aigate.css` | D | V01 | REJECT | Lámina CSS del baseline (tokens, texturas por superficie); borrarla retira el diseño aprobado (REG01) | C §1.1 |
| `src/aigate/dashboard/app.py` | D | V04 | REJECT | Consola Streamlit operativa (`st.Page` ×2, sidebar, cabecera, pie); INVARIANTS exige mantenerla hasta demostrar sustitución (REG01) | C §1.1; B §5 |
| `src/aigate/dashboard/assets.json` | D | V01 | REJECT | Hashes registrados y nota de derechos de textura (D-059); borrarlo deja V01/V03 sin control | C §1.1, §3.1 |
| `src/aigate/dashboard/rules.py` | D | F11 | REJECT | 4 pestañas con `st.tabs(key="tab", bind="query-params")`: es el contrato de flujo (V13, F11-F19) | C §1.1; B §5 |
| `src/aigate/dashboard/services.py` | D | F01 | REJECT | Única medición automatizada del comportamiento de consola (12/13 aserciones renombradas); su contenido útil ya está en `application/` | C §1.1, §3.4 |
| `src/aigate/dashboard/state.py` | D | F04 | REJECT | Estado/caché por huella del baseline; se sustituye por hooks TanStack, no por borrado | C §1.1 |
| `src/aigate/dashboard/theme.py` | D | V06 | REJECT | Generador del diseño aprobado (`metrics`, `chip`, `table`, `esc`); REG03 compara contra él | C §1.1; B §4 |
| `src/aigate/dashboard/tour.py` | D | V15 | REJECT | Runtime del tutorial (`tour_runtime.js`); V15/F36 se miden contra él | C §1.1 |
| `src/aigate/dashboard/tour_content.py` | D | F35 | REJECT | Fuente de los 10 tutoriales/88 pasos/92 objetivos; su borrado deja la paridad de contenido no comprobable | C §1.1; B §8 |
| `src/aigate/dashboard/tour_runtime.js` | D | V15 | REJECT | Colocación por `position` (`:504`), `awaitAction` (`:858-868`), interactivos e ayuda (`:189`): el candidato no los reproduce (REG06/07) | C §1.1; B §8 |
| `src/aigate/dashboard/traffic.py` | D | F01 | REJECT | 12 columnas, filtros por faceta, paginación 25, tira de métricas y chips: contrato medido (F06-F10, V07/V11) | C §1.1; B §4/§5 |

### 3.3 scripts/config (14 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `.gitignore` | M | Q08 | REUSE_WITH_CORRECTIONS | Versionar `frontend/dist` es deliberado y documentado (`:14-16`, `:255-263`); falta `.gitattributes` (REG15) | B §6; C §1.1 |
| `.streamlit/config.toml` | D | S02 | REJECT | Retira la superficie de seguridad documentada (loopback/XSRF/CORS/`allowedHosts`/`enableAgentApi=false`/5 MiB) sin equivalencia línea a línea | C §1.1 |
| `Makefile` | M | F41 | REUSE_WITH_CORRECTIONS | Repunta `dashboard` a `python -m aigate.api`; conservar el target histórico hasta sustitución demostrada (F41 es contrato publicado) | A §2 #38; C §1.1 |
| `pyproject.toml` | M | Q01 | REUSE_WITH_CORRECTIONS | Adiciones legítimas y fijadas; la retirada de `streamlit` es prematura, y sin `python-multipart` (ausente hasta `08a9697`) `create_app()` no arranca | A §3.d; C §1.1 |
| `requirements-dev.txt` | M | Q01 | REUSE_APPROVED | `httpx`+`httpcore` para `TestClient` | A §2 #41 |
| `requirements.txt` | M | Q01 | REUSE_WITH_CORRECTIONS | Regenerado; coexistencia Streamlit 1.67 + FastAPI resoluble (`starlette>=0.46,<2`) | A §2 #40 |
| `scripts/build_interactive_demo.py` | D | Q06 | REJECT | Borrar el generador de la demo E8 deja Q06 sin su única herramienta | C §1.1 |
| `scripts/userns_lab.py` | M | S01 | REUSE_APPROVED | Imports a `aigate.application.*` y arranque `-m aigate.api`; resto del laboratorio intacto | A §2 #34 |
| `scripts/demo_walkthrough.py` | M | X04 | REUSE_APPROVED | `ConsoleConfig`/`available_sources` desde `aigate.application`; sin cambio de comportamiento | A §2 #35 |
| `scripts/extract_abrigo_assets.py` | D | V01 | REJECT | Su `--check` es el control de procedencia de texturas de V01/V03 | C §1.1 |
| `scripts/tour_browser_check.py` | D | Q05 | REJECT | 24 comprobaciones en navegador real (Q05/V15) borradas sin sustituto ejecutable | C §1.1, §2 |
| `scripts/tour_matrix.py` | D | F35 | REJECT | Generador de `docs/TOUR_COVERAGE.md`; sin él la cobertura no se puede regenerar ni comprobar | C §1.1, §6 |
| `scripts/windows/run.ps1` | M | F40 | REUSE_APPROVED | `-m aigate.dashboard` → `-m aigate.api` (una línea; Windows sin acreditar) | A §2 #36; C §5 |
| `scripts/windows/smoke-test.ps1` | M | F40 | REUSE_APPROVED | Ídem + `from aigate.application import facade`; el smoke sigue siendo `-WhatIf`/parseo | A §2 #37; C §5 |

### 3.4 launchers (2 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `linux-launcher.sh` | M | F39 | REUSE_WITH_CORRECTIONS | 4 líneas correctas (`HEALTH_PATH=/api/v1/system/health`, imports `aigate.application`, `is_our_console`, `exec … -m aigate.api`); **defecto bloqueante**: `env_is_complete()` en `:133` sigue importando `streamlit` (REG16) | C §5 |
| `windows-launcher.ps1` | M | F40 | REUSE_WITH_CORRECTIONS | Mismo defecto: `:125` importa `streamlit` y `:166`/`:194` abortan si no está; validación Windows sigue sin acreditar | C §5 |

### 3.5 CI (1 fichero)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `.github/workflows/tests.yml` | M | Q01 | REIMPLEMENT | Reimplementar los jobs `e2e` y `launcher`: separar `npm ci` del install de Chromium, imprimir `launcher.log`, afirmar `command -v node` falla en vez de recortar `PATH`, y ejecutar `check:bundle` **antes** de `build` | C §4, §7 |

### 3.6 frontend source (220 ficheros)

Configuración, contrato tipado, UI, mocks, features, páginas, estilos y pruebas de `frontend/**`
(salvo `frontend/src/features/tours/**`, §3.7, y `frontend/dist/**`, §3.9). Decisión por grupo
según el lote B, con la traza por fichero que sigue.

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `frontend/.gitignore` | A | Q08 | REUSE_WITH_CORRECTIONS | Versionado de `frontend/dist` documentado en `:14-16` y `:255-263` | B §6 |
| `frontend/.prettierignore` | A | Q03 | REUSE_WITH_CORRECTIONS | Formato del frontend | B §2 |
| `frontend/.prettierrc.json` | A | Q03 | REUSE_WITH_CORRECTIONS | Formato del frontend | B §2 |
| `frontend/AGENTS.md` | A | X07 | NOT_APPLICABLE | Documentación del candidato; no es capacidad del producto | B §2 |
| `frontend/README.md` | A | X07 | NOT_APPLICABLE | Documentación del candidato; no es capacidad del producto | B §2 |
| `frontend/e2e/console.spec.ts` | A | Q05 | REUSE_WITH_CORRECTIONS | 7 recorridos nunca ejecutados en CI y dos aserciones debilitadas (`[201,422]`) | C §1.2, §4 |
| `frontend/eslint.config.js` | A | Q03 | REUSE_WITH_CORRECTIONS | Prohíbe `fetch` fuera de `src/api`, `dangerouslySetInnerHTML`, y que `components/**` importe `api|hooks|app` | B §2 |
| `frontend/index.html` | A | Q03 | REUSE_WITH_CORRECTIONS | Host de la SPA estática servida por Python | B §2 |
| `frontend/openapi/openapi.json` | A | Q04 | REUSE_WITH_CORRECTIONS | Snapshot del contrato del backend candidato (30 rutas/25 esquemas): capacidad nueva, no migración | B §3 |
| `frontend/package-lock.json` | A | Q03 | REUSE_WITH_CORRECTIONS | Lockfile; regenerar al incorporar | B §2 |
| `frontend/package.json` | A | Q03 | REUSE_WITH_CORRECTIONS | Scripts de contrato/artefacto enganchados en CI; `msw` como devDependency | B §2, §3 |
| `frontend/playwright.config.ts` | A | Q05 | REUSE_WITH_CORRECTIONS | `webServer` apunta a un `.venv` que el job de CI no crea | C §1.2 |
| `frontend/scripts/build-manifest.mjs` | A | Q08 | REUSE_APPROVED | sha256 de todos los ficheros salvo el manifiesto | B §2, §6 |
| `frontend/scripts/check-api-drift.mjs` | A | Q04 | REUSE_APPROVED | Deriva de contrato dura (`process.exit(1)`) contra el contrato real | B §3 |
| `frontend/scripts/check-bundle.mjs` | A | Q08 | REUSE_APPROVED | Valida hashes del manifiesto; pasa también con un artefacto no reconstruible | B §6; C §4 |
| `frontend/scripts/gen-api.mjs` | A | Q04 | REUSE_APPROVED | Genera `schema.d.ts` desde el contrato | B §3 |
| `frontend/scripts/openapi-source.mjs` | A | Q04 | REUSE_APPROVED | Obtiene el contrato de `create_app().openapi()` en proceso nuevo; lanza si no puede | B §3 |
| `frontend/scripts/snapshot-openapi.mjs` | A | Q04 | REUSE_APPROVED | Congela el snapshot del contrato | B §3 |
| `frontend/src/api/client.test.ts` | A | Q04 | REUSE_APPROVED | Cliente HTTP derivado de OpenAPI, multipart, errores por código | B §2, §3 |
| `frontend/src/api/client.ts` | A | Q04 | REUSE_APPROVED | Cliente HTTP derivado de OpenAPI, con subida multipart | B §2, §3 |
| `frontend/src/api/errors.ts` | A | Q04 | REUSE_APPROVED | Errores por código estable del backend | B §2 |
| `frontend/src/api/generated/schema.d.ts` | A | Q04 | REUSE_APPROVED | Tipos generados (`components['schemas'][…]`) y comprobados contra el snapshot en CI | B §3 |
| `frontend/src/api/session.ts` | A | S02 | REUSE_APPROVED | Sesión en memoria con CSRF del backend (nunca `localStorage`), single-flight | B §2 |
| `frontend/src/api/system.ts` | A | Q04 | REUSE_APPROVED | Llamadas de `health`/`capabilities`/`session` | B §2 |
| `frontend/src/api/types.ts` | A | Q04 | REUSE_APPROVED | Tipos compartidos del contrato | B §2, §3 |
| `frontend/src/app/App.tsx` | A | V02 | REUSE_WITH_CORRECTIONS | Composición de rutas y layout; corregir el `import()` de mocks | B §2, §7 |
| `frontend/src/app/ErrorBoundary.module.css` | A | F38 | REUSE_WITH_CORRECTIONS | Estilos del límite de error | B §2 |
| `frontend/src/app/ErrorBoundary.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Límite de error real | B §2 |
| `frontend/src/app/providers.tsx` | A | V02 | REUSE_WITH_CORRECTIONS | Abre sesión sin bloquear el árbol | B §2 |
| `frontend/src/app/queryClient.ts` | A | Q03 | REUSE_WITH_CORRECTIONS | `retry:1`, `refetchOnWindowFocus:false` (la consola no refresca sola) | B §2 |
| `frontend/src/app/router.tsx` | A | V13 | REUSE_WITH_CORRECTIONS | 7 rutas hijas de `MainLayout`: es la IA que REG04 cuestiona | B §5 |
| `frontend/src/assets/README.md` | A | V01 | REUSE_WITH_CORRECTIONS | Documenta derechos no confirmados (D-059): mantener nota de no redistribución | B §2 |
| `frontend/src/assets/cloth.webp` | A | V01 | REUSE_WITH_CORRECTIONS | Textura del baseline, mismo sha256 que `assets.json` (`9fc5d6e2…`) | B §2; C §3.1 |
| `frontend/src/assets/metric-cloth.webp` | A | V01 | REUSE_WITH_CORRECTIONS | Textura del baseline, mismo sha256 que `assets.json` (`0915bd74…`) | B §2; C §3.1 |
| `frontend/src/assets/rose.webp` | A | V01 | REUSE_WITH_CORRECTIONS | Textura del baseline, mismo sha256 que `assets.json` (`d9fec285…`) | B §2; C §3.1 |
| `frontend/src/components/feedback/MockBadge/MockBadge.module.css` | A | S05 | REUSE_WITH_CORRECTIONS | `MockBadge` explícito y no cerrable; falta aserción anti-MSW en el bundle | B §7 |
| `frontend/src/components/feedback/MockBadge/MockBadge.tsx` | A | S05 | REUSE_WITH_CORRECTIONS | Banda `Alert` no cerrable: «Datos inventados: no hay backend detrás» | B §7 |
| `frontend/src/components/ui/Alert/Alert.module.css` | A | V12 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Alert/Alert.test.tsx` | A | V12 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Alert/Alert.tsx` | A | V12 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Badge/Badge.module.css` | A | V12 | REUSE_WITH_CORRECTIONS | Color, borde y posición de textura idénticos a `aigate.css:275-278` (V12) | B §4 |
| `frontend/src/components/ui/Badge/Badge.test.tsx` | A | V12 | REUSE_WITH_CORRECTIONS | Color, borde y posición de textura idénticos a `aigate.css:275-278` (V12) | B §4 |
| `frontend/src/components/ui/Badge/Badge.tsx` | A | V12 | REUSE_WITH_CORRECTIONS | Color, borde y posición de textura idénticos a `aigate.css:275-278` (V12) | B §4 |
| `frontend/src/components/ui/Button/Button.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Button/Button.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Button/Button.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Card/Card.module.css` | A | V03 | REUSE_WITH_CORRECTIONS | Consume `--texture-size/position-panel-side` idénticos a `aigate.css:208` | B §4 |
| `frontend/src/components/ui/Card/Card.test.tsx` | A | V03 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Card/Card.tsx` | A | V03 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/EmptyState/EmptyState.module.css` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/EmptyState/EmptyState.test.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/EmptyState/EmptyState.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ErrorMessage/ErrorMessage.module.css` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ErrorMessage/ErrorMessage.test.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ErrorMessage/ErrorMessage.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Icon/Icon.module.css` | A | V08 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Icon/Icon.test.tsx` | A | V08 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Icon/Icon.tsx` | A | V08 | REUSE_WITH_CORRECTIONS | Iconos de `theme.icon` transpuestos | B §2, §4 |
| `frontend/src/components/ui/Input/Input.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Input/Input.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Input/Input.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Loading/Loading.module.css` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Loading/Loading.test.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Loading/Loading.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Modal/Modal.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Modal/Modal.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Modal/Modal.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | `createPortal` + focus trap real (APG) | B §2 |
| `frontend/src/components/ui/MultiSelect/MultiSelect.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/MultiSelect/MultiSelect.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/MultiSelect/MultiSelect.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ProgressBar/ProgressBar.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ProgressBar/ProgressBar.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/ProgressBar/ProgressBar.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Select/Select.module.css` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Select/Select.test.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Select/Select.tsx` | A | V10 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Spinner/Spinner.module.css` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Spinner/Spinner.test.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Spinner/Spinner.tsx` | A | F38 | REUSE_WITH_CORRECTIONS | Componente APG real y fiel al baseline (tokens/overlay por estado); correcciones de composición antes de aceptar paridad | B §2, §4 |
| `frontend/src/components/ui/Table/Table.module.css` | A | V11 | REUSE_WITH_CORRECTIONS | Filas alternas con textura fiel (`--texture-position-row-alt: 80% 50%`), pero sin geometría medida: falta alto de fila 58 px y `th` 32 px | B §4 |
| `frontend/src/components/ui/Table/Table.test.tsx` | A | V11 | REUSE_WITH_CORRECTIONS | Filas alternas con textura fiel, pero sin geometría medida: falta alto de fila 58 px y `th` 32 px (V11) | B §4 |
| `frontend/src/components/ui/Table/Table.tsx` | A | V11 | REUSE_WITH_CORRECTIONS | `aria-selected` real; falta geometría medida (58/32 px) | B §4 |
| `frontend/src/components/ui/Tabs/Tabs.module.css` | A | V13 | REUSE_WITH_CORRECTIONS | Tabs controlable (`value`/`onValueChange`) con roving tabindex: base para recuperar `?tab=` (V13) | B §5 |
| `frontend/src/components/ui/Tabs/Tabs.test.tsx` | A | V13 | REUSE_WITH_CORRECTIONS | Tabs controlable (`value`/`onValueChange`) con roving tabindex: base para recuperar `?tab=` (V13) | B §5 |
| `frontend/src/components/ui/Tabs/Tabs.tsx` | A | V13 | REUSE_WITH_CORRECTIONS | Tabs controlable pero sin `useSearchParams`: la pestaña activa no sobrevive recarga | B §5 |
| `frontend/src/components/ui/Tooltip/Tooltip.module.css` | A | V14 | REUSE_WITH_CORRECTIONS | **Existe** desde `681eeb5` (usado en `MainLayout.tsx:167-183`): refuta la fila V14 de la matriz | B §9 |
| `frontend/src/components/ui/Tooltip/Tooltip.test.tsx` | A | V14 | REUSE_WITH_CORRECTIONS | **Existe** desde `681eeb5` (usado en `MainLayout.tsx:167-183`): refuta la fila V14 de la matriz | B §9 |
| `frontend/src/components/ui/Tooltip/Tooltip.tsx` | A | V14 | REUSE_WITH_CORRECTIONS | **Existe** desde `681eeb5`: la matriz V14 debe corregirse | B §9 |

| `frontend/src/features/enforcement/api.ts` | A | S01 | REUSE_APPROVED | Respeta las garantías duras: leer no refresca, confirmar consume una vez, `unknown` se resuelve y nunca se reenvía | B §2 |
| `frontend/src/features/enforcement/components/ConfirmDialog/ConfirmDialog.module.css` | A | F24 | REUSE_APPROVED | Diálogo de confirmación con ack explícito para borrado total | B §2 |
| `frontend/src/features/enforcement/components/ConfirmDialog/ConfirmDialog.tsx` | A | F24 | REUSE_APPROVED | Confirmación única con contexto revalidado; sin sustitución silenciosa | B §2 |
| `frontend/src/features/enforcement/components/EnforcementStatus/EnforcementStatus.module.css` | A | F23 | REUSE_APPROVED | Presentación del estado del helper | B §2 |
| `frontend/src/features/enforcement/components/EnforcementStatus/EnforcementStatus.tsx` | A | F23 | REUSE_APPROVED | Estado del helper tal cual, sin refresco automático | B §2 |
| `frontend/src/features/enforcement/components/OperationDetail/OperationDetail.module.css` | A | F30 | REUSE_APPROVED | Estilos del detalle de operación | B §2 |
| `frontend/src/features/enforcement/components/OperationDetail/OperationDetail.tsx` | A | F30 | REUSE_APPROVED | Estados de journal mapeados a tonos sin reinterpretarse | B §2 |
| `frontend/src/features/enforcement/components/OperationsJournal/OperationsJournal.module.css` | A | F30 | REUSE_APPROVED | Estilos del journal | B §2 |
| `frontend/src/features/enforcement/components/OperationsJournal/OperationsJournal.tsx` | A | F30 | REUSE_APPROVED | Journal como registro persistente, no forense | B §2 |
| `frontend/src/features/enforcement/components/PreparePanel/PreparePanel.module.css` | A | F22 | REUSE_APPROVED | Estilos de la previsualización de plan | B §2 |
| `frontend/src/features/enforcement/components/PreparePanel/PreparePanel.tsx` | A | F22 | REUSE_APPROVED | 4 tipos de operación desde el contrato, previa explícita | B §2 |
| `frontend/src/features/enforcement/components/RefreshStatusButton/RefreshStatusButton.module.css` | A | F23 | REUSE_APPROVED | Estilos del botón de refresco | B §2 |
| `frontend/src/features/enforcement/components/RefreshStatusButton/RefreshStatusButton.tsx` | A | F23 | REUSE_APPROVED | Refresco solo bajo acción explícita del operador | B §2 |
| `frontend/src/features/enforcement/hooks/useEnforcement.ts` | A | F23 | REUSE_APPROVED | Ningún hook dispara `POST /status/refresh` al montar | B §2 |
| `frontend/src/features/enforcement/present.ts` | A | F22 | REUSE_WITH_CORRECTIONS | Mapea un estado `diverged` que no existe ni en el baseline (`discrepancy`/`plan_differs`) ni en el backend (`mismatch`/`plan_mismatch`) | B §2 |
| `frontend/src/features/enforcement/types.ts` | A | F22 | REUSE_APPROVED | Tipos estrechados a mano con guardas sobre el contrato | B §2 |
| `frontend/src/features/execution/api.ts` | A | F33 | REUSE_WITH_CORRECTIONS | Consume el contexto de ejecución del backend; en el baseline era expander de Tráfico (REG04) | B §2, §5 |
| `frontend/src/features/execution/components/ExecutionContext/ExecutionContext.module.css` | A | F33 | REUSE_WITH_CORRECTIONS | Presentación del contexto de ejecución; recalificar si se corrige REG04 | B §2, §5 |
| `frontend/src/features/execution/components/ExecutionContext/ExecutionContext.tsx` | A | F33 | REUSE_WITH_CORRECTIONS | Presenta identidad/cgroup/namespace tal cual los declara el backend | B §2 |
| `frontend/src/features/execution/hooks/useExecution.ts` | A | F33 | REUSE_WITH_CORRECTIONS | Hook de solo lectura del contexto de ejecución | B §2 |
| `frontend/src/features/execution/types.ts` | A | F33 | REUSE_WITH_CORRECTIONS | Tipos del contexto de ejecución | B §2 |
| `frontend/src/features/history/HistoryView.module.css` | A | F18 | REUSE_APPROVED | Estilos de comparación de revisiones | B §2 |
| `frontend/src/features/history/HistoryView.tsx` | A | F18 | REUSE_APPROVED | Comparar/restaurar revisiones sin tocar la red | B §2 |
| `frontend/src/features/rules/api.ts` | A | F11 | REUSE_WITH_CORRECTIONS | Toda escritura lleva `expected_version`; corregir el mapeo `diverged` de `presentCorrelation` | B §2 |
| `frontend/src/features/rules/components/DeleteRuleDialog/DeleteRuleDialog.module.css` | A | F12 | REUSE_WITH_CORRECTIONS | Estilos del diálogo de borrado con confirmación | B §2 |
| `frontend/src/features/rules/components/DeleteRuleDialog/DeleteRuleDialog.tsx` | A | F12 | REUSE_WITH_CORRECTIONS | Eliminar exige confirmación explícita | B §2 |
| `frontend/src/features/rules/components/EmptySelectorAck/EmptySelectorAck.module.css` | A | F15 | REUSE_WITH_CORRECTIONS | Estilos del ack de reconocimiento sin selectores | B §2 |
| `frontend/src/features/rules/components/EmptySelectorAck/EmptySelectorAck.tsx` | A | F15 | REUSE_WITH_CORRECTIONS | Ack obligatorio replicado en el servidor | B §2 |
| `frontend/src/features/rules/components/RevisionsPanel/RevisionsPanel.module.css` | A | F17 | REUSE_WITH_CORRECTIONS | Estilos de guardar revisión | B §2 |
| `frontend/src/features/rules/components/RevisionsPanel/RevisionsPanel.tsx` | A | F17 | REUSE_WITH_CORRECTIONS | Guardar no toca la red | B §2 |
| `frontend/src/features/rules/components/RuleConflictDialog/RuleConflictDialog.module.css` | A | F16 | REUSE_WITH_CORRECTIONS | Estilos del conflicto 409 | B §2 |
| `frontend/src/features/rules/components/RuleConflictDialog/RuleConflictDialog.tsx` | A | F16 | REUSE_WITH_CORRECTIONS | El cambio del operador se conserva y solo se reaplica con clic explícito | B §2 |
| `frontend/src/features/rules/components/RuleEditor/RuleEditor.module.css` | A | F11 | REUSE_WITH_CORRECTIONS | Estilos del formulario de regla | B §2 |
| `frontend/src/features/rules/components/RuleEditor/RuleEditor.tsx` | A | F11 | REUSE_WITH_CORRECTIONS | Formulario (no YAML) con campos según tipo y validación por campo | B §2 |
| `frontend/src/features/rules/components/RuleFilters/RuleFilters.module.css` | A | F06 | REUSE_WITH_CORRECTIONS | Estilos de filtros; el componente existe pero Tráfico no lo cablea | B §2, §5 |
| `frontend/src/features/rules/components/RuleFilters/RuleFilters.tsx` | A | F06 | REUSE_WITH_CORRECTIONS | Filtros por dimensión: base reutilizable para recuperar F06 en Tráfico | B §5 |
| `frontend/src/features/rules/components/RulesBoard/RulesBoard.module.css` | A | F11 | REUSE_WITH_CORRECTIONS | Estilos del tablero de reglas | B §2 |
| `frontend/src/features/rules/components/RulesBoard/RulesBoard.tsx` | A | F11 | REUSE_WITH_CORRECTIONS | Tablero del borrador con estado por versión | B §2 |
| `frontend/src/features/rules/components/RulesTable/RulesTable.module.css` | A | F13 | REUSE_WITH_CORRECTIONS | Estilos de la tabla de reglas | B §2 |
| `frontend/src/features/rules/components/RulesTable/RulesTable.tsx` | A | F13 | REUSE_WITH_CORRECTIONS | Toggle enabled/disabled con versión esperada | B §2 |
| `frontend/src/features/rules/hooks/useRevisions.ts` | A | F17 | REUSE_WITH_CORRECTIONS | Hook de revisiones (guardar/comparar/restaurar) | B §2 |
| `frontend/src/features/rules/hooks/useRules.ts` | A | F11 | REUSE_WITH_CORRECTIONS | Hook del borrador con invalidación de caché por versión | B §2 |
| `frontend/src/features/rules/types.ts` | A | F14 | REUSE_WITH_CORRECTIONS | 509 líneas de tipos con guardas; los errores de campo se muestran junto al campo | B §2 |
| `frontend/src/features/simulation/api.ts` | A | F20 | REUSE_APPROVED | Simular es mutación explícita contra el mismo código que la CLI | B §2 |
| `frontend/src/features/simulation/components/SimulationPanel/SimulationPanel.module.css` | A | F20 | REUSE_APPROVED | Estilos del panel de simulación | B §2 |
| `frontend/src/features/simulation/components/SimulationPanel/SimulationPanel.tsx` | A | F20 | REUSE_APPROVED | Obsolescencia calculada (`:48`, `:154-157`) | B §2 |
| `frontend/src/features/simulation/hooks/useSimulation.ts` | A | F21 | REUSE_APPROVED | Nunca simula como efecto de cambiar un desplegable (`:30-36`) | B §2 |
| `frontend/src/features/simulation/types.ts` | A | F20 | REUSE_APPROVED | `stale_reasons` del backend sumadas, no sustituidas (`:306-309`) | B §2 |
| `frontend/src/features/traffic/api.ts` | A | F01 | REUSE_WITH_CORRECTIONS | Multipart con límite/sufijos declarados por el backend (`:24-25`) | B §2, §5 |
| `frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.module.css` | A | F08 | REIMPLEMENT | Geometría de 5 columnas; rehacer junto al componente | B §5 |
| `frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.test.tsx` | A | F08 | REIMPLEMENT | Prueba del componente a rehacer con la tabla de 12 columnas | B §5 |
| `frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.tsx` | A | F08 | REIMPLEMENT | 5 columnas frente a 12, sin filtros ni paginación (`:43-93` lo dice literalmente) | B §5 |
| `frontend/src/features/traffic/components/EventDetail/EventDetail.module.css` | A | F09 | REUSE_WITH_CORRECTIONS | Estilos del detalle por evento | B §2 |
| `frontend/src/features/traffic/components/EventDetail/EventDetail.tsx` | A | F09 | REUSE_WITH_CORRECTIONS | Detalle/procedencia por evento; el histórico no se correlaciona con filtro posterior | B §2 |
| `frontend/src/features/traffic/components/MonitorPanel/MonitorPanel.module.css` | A | F04 | REUSE_WITH_CORRECTIONS | Estilos del panel de monitor | B §2 |
| `frontend/src/features/traffic/components/MonitorPanel/MonitorPanel.tsx` | A | F04 | REUSE_WITH_CORRECTIONS | MONITOR contra la revisión guardada, con huella | B §2 |
| `frontend/src/features/traffic/components/ReplayControls/ReplayControls.module.css` | A | F10 | REUSE_WITH_CORRECTIONS | Estilos de los controles de replay | B §2 |
| `frontend/src/features/traffic/components/ReplayControls/ReplayControls.tsx` | A | F10 | REUSE_WITH_CORRECTIONS | Replay como consulta, sin bucle bloqueante ni instalación de reglas | B §2 |
| `frontend/src/features/traffic/components/SourcePicker/SourcePicker.module.css` | A | F01 | REUSE_WITH_CORRECTIONS | Estilos del selector de fuentes | B §2 |
| `frontend/src/features/traffic/components/SourcePicker/SourcePicker.test.tsx` | A | F01 | REUSE_WITH_CORRECTIONS | Prueba del selector (nivel mock) | B §2 |
| `frontend/src/features/traffic/components/SourcePicker/SourcePicker.tsx` | A | F01 | REUSE_WITH_CORRECTIONS | Solo lista fuentes que decide el servidor | B §2 |
| `frontend/src/features/traffic/components/TrafficSummary/TrafficSummary.module.css` | A | F07 | REUSE_WITH_CORRECTIONS | Estilos del resumen; no es la tira de 3 métricas del baseline (V07) | B §4, §5 |
| `frontend/src/features/traffic/components/TrafficSummary/TrafficSummary.tsx` | A | F07 | REUSE_WITH_CORRECTIONS | Lista recuentos por categoría y facetas, sin la tira de métricas (`:47-82`) | B §4 |
| `frontend/src/features/traffic/hooks/useTraffic.ts` | A | F01 | REUSE_WITH_CORRECTIONS | Clave por `sourceId`+`ref` (`:45-70`) y replay como consulta (`:86-96`) | B §2 |
| `frontend/src/features/traffic/types.ts` | A | F01 | REUSE_WITH_CORRECTIONS | Guardas manuales porque el backend tipa los cuerpos como `dict` (`:1-8`) | B §3 |
| `frontend/src/features/verification/api.ts` | A | F31 | REUSE_APPROVED | El `201` no se interpreta como «política funciona» (`:30-32`) | B §2 |
| `frontend/src/features/verification/components/EvidenceList/EvidenceList.module.css` | A | F32 | REUSE_APPROVED | Estilos de evidencias | B §2 |
| `frontend/src/features/verification/components/EvidenceList/EvidenceList.tsx` | A | F32 | REUSE_APPROVED | «Históricas ≠ vigentes» sin reinterpretar la vigencia | B §2 |
| `frontend/src/features/verification/components/VerificationPanel/VerificationPanel.module.css` | A | F31 | REUSE_APPROVED | Estilos del panel de verificación | B §2 |
| `frontend/src/features/verification/components/VerificationPanel/VerificationPanel.tsx` | A | F31 | REUSE_APPROVED | Sondas fijas del laboratorio; la web no elige host, puerto ni proceso | B §2 |
| `frontend/src/features/verification/hooks/useVerification.ts` | A | F31 | REUSE_APPROVED | Hook de verificación (mutación explícita) | B §2 |
| `frontend/src/features/verification/present.ts` | A | F32 | REUSE_APPROVED | Veredicto y vigencia los declara el backend | B §2 |
| `frontend/src/features/verification/types.ts` | A | F31 | REUSE_APPROVED | Tipos de verificación con guardas | B §2 |
| `frontend/src/hooks/useSystem.ts` | A | F34 | REUSE_WITH_CORRECTIONS | Hook de `system` sobre el contrato de capacidades | B §2 |
| `frontend/src/layouts/MainLayout.module.css` | A | V04 | REUSE_WITH_CORRECTIONS | Chapa CSS fiel: tres `@media` (1180/970/700 px) como `DESIGN_SYSTEM.md` §10 | B §2, §4 |
| `frontend/src/layouts/MainLayout.tsx` | A | V04 | REIMPLEMENT | IA de 7 destinos + pérdida de `?tab=` y de `sidebar-bottom`/pie de versión: reimplementar la navegación con el mapa corregido (REG04) | B §5 |
| `frontend/src/lib/capabilities.ts` | A | F34 | REUSE_APPROVED | Utilidad pura sobre los 5 estados de capacidad, con pruebas | B §2 |
| `frontend/src/lib/capabilities.test.ts` | A | F34 | REUSE_APPROVED | Utilidad pura sobre los 5 estados de capacidad, con pruebas | B §2 |
| `frontend/src/lib/cx.ts` | A | V09 | REUSE_APPROVED | Utilidad pura de clases CSS Modules | B §2 |
| `frontend/src/lib/format.ts` | A | V09 | REUSE_APPROVED | Formateadores puros (números/fechas) | B §2 |
| `frontend/src/lib/format.test.ts` | A | V09 | REUSE_APPROVED | Formateadores puros con pruebas | B §2 |
| `frontend/src/main.tsx` | A | V02 | REUSE_WITH_CORRECTIONS | Arranque con MSW detrás de `import.meta.env.DEV` (`:41-47`); falta prueba de regresión (S05) | B §7 |
| `frontend/src/mocks/browser.ts` | A | S05 | REUSE_WITH_CORRECTIONS | `setupWorker` dev-only; worker en ruta que no existe en producción | B §7 |
| `frontend/src/mocks/enforcement.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Fixtures etiquetados «Procesos de prueba… no agentes LLM reales» | B §7 |
| `frontend/src/mocks/env.d.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Tipos del modo simulado | B §7 |
| `frontend/src/mocks/handlers.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Declara que el mock no concede nada, pero sí responde `enforcement/confirm` y `verification` | B §7 |
| `frontend/src/mocks/json.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Utilidades del modo simulado | B §7 |
| `frontend/src/mocks/mode.ts` | A | S05 | REUSE_WITH_CORRECTIONS | `resolveMockMode` **lanza** en build con bandera de mock (`:64-75`) | B §7 |
| `frontend/src/mocks/rules.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Datos inventados de reglas para desarrollo | B §7 |
| `frontend/src/mocks/scenarios.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Escenarios nombrados del modo simulado | B §7 |
| `frontend/src/mocks/state.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Estado en memoria del mock | B §7 |
| `frontend/src/mocks/traffic.ts` | A | S05 | REUSE_WITH_CORRECTIONS | Datos inventados de tráfico para desarrollo | B §7 |

| `frontend/src/pages/enforcement/EnforcementPage.tsx` | A | F27 | REUSE_WITH_CORRECTIONS | Pestaña «Aplicación» promovida a ruta: misma funcionalidad F22-F30, otra navegación (REG04) | B §5 |
| `frontend/src/pages/enforcement/ExecutionPage.tsx` | A | F33 | REUSE_WITH_CORRECTIONS | Expander `exec-context` promovido a página (REG04) | B §5 |
| `frontend/src/pages/enforcement/HistoryPage.tsx` | A | F18 | REUSE_WITH_CORRECTIONS | Pestaña «Historial» promovida a página (REG04) | B §5 |
| `frontend/src/pages/enforcement/PageShell.module.css` | A | V05 | REUSE_WITH_CORRECTIONS | Chapa de cabecera de página; no incluye los chips de estado del baseline (V05) | B §4, §5 |
| `frontend/src/pages/enforcement/PageShell.tsx` | A | V05 | REUSE_WITH_CORRECTIONS | Envoltorio de las rutas nuevas; recalificar si se corrige REG04 | B §5 |
| `frontend/src/pages/enforcement/VerificationPage.tsx` | A | F31 | REUSE_WITH_CORRECTIONS | Panel `panel-side-verify` promovido a página (REG04) | B §5 |
| `frontend/src/pages/not-found/NotFoundPage.module.css` | A | F38 | REUSE_APPROVED | Estilos de la pantalla de vacío/404 | B §2 |
| `frontend/src/pages/not-found/NotFoundPage.tsx` | A | F38 | REUSE_APPROVED | Pantalla 404 sin equivalente que preservar | B §2 |
| `frontend/src/pages/rules/RulesPage.module.css` | A | F11 | REUSE_WITH_CORRECTIONS | Estilos de la página de reglas | B §5 |
| `frontend/src/pages/rules/RulesPage.tsx` | A | F11 | REUSE_WITH_CORRECTIONS | 3 pestañas (Borrador, Revisiones, Simulación) frente a 4 del baseline (Aplicación/Historial salen a rutas) | B §5 |
| `frontend/src/pages/system/SystemPage.module.css` | A | F34 | REUSE_WITH_CORRECTIONS | Estilos de la pantalla de sistema | B §5 |
| `frontend/src/pages/system/SystemPage.tsx` | A | F34 | REUSE_WITH_CORRECTIONS | Superficie nueva que consume `capabilities`; no sustituye a los nodos `sidebar-bottom` del baseline | B §5 |
| `frontend/src/pages/traffic/TrafficPage.module.css` | A | F01 | REUSE_WITH_CORRECTIONS | Estilos de la página; rehacer junto con la tabla y la tira de métricas | B §5 |
| `frontend/src/pages/traffic/TrafficPage.tsx` | A | F01 | REIMPLEMENT | Rehacer con la tabla de 12 columnas, filtros, paginación 25 y tira de 3 métricas | B §5 |
| `frontend/src/styles/globals.css` | A | V02 | REUSE_WITH_CORRECTIONS | Capas `--fabric/--scale/--pos/--shade` transpuestas; falta composición `.metric:nth-child(2/3)` | B §4 |
| `frontend/src/styles/themes/burgundy.css` | A | V01 | REUSE_WITH_CORRECTIONS | Único sitio con literales de color (`:1-18`); valores idénticos a `aigate.css` | B §4 |
| `frontend/src/styles/tokens.css` | A | V02 | REUSE_WITH_CORRECTIONS | `--texture-size/position-panel-side` idénticos a `aigate.css:208`; falta variante por hijo de métrica | B §4 |
| `frontend/src/styles/typography.css` | A | V09 | REUSE_WITH_CORRECTIONS | Tipografía/espaciado del prototipo (breakpoints en `tokens.css:15`) | B §4 |
| `frontend/src/vite-env.d.ts` | A | Q03 | REUSE_WITH_CORRECTIONS | Tipos de entorno Vite | B §2 |
| `frontend/tests/bundle.test.ts` | A | Q08 | REUSE_WITH_CORRECTIONS | Recomputa el manifiesto que el propio build acaba de escribir: tautológico para integridad; `describe.skipIf` si no hay `dist` | C §3.1, §7 |
| `frontend/tests/enforcement-confirm.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/enforcement-execution.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/enforcement-journal.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/enforcement-live.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/live-system.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/live-traffic.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/mocks-app.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba del modo simulado; mocks explícitos, no producción | B §7; C §2 |
| `frontend/tests/mocks-handlers.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de handlers MSW; no acredita comportamiento real | B §7 |
| `frontend/tests/mocks-mode.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de `resolveMockMode`/`resolveScenarioName`; no cubre el bundle | B §7 |
| `frontend/tests/openapi.test.ts` | A | Q04 | REUSE_WITH_CORRECTIONS | Comprueba snapshot ↔ `schema.d.ts` sin backend | B §3 |
| `frontend/tests/rules-board.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/rules-live.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/rules-revisions.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/setup.ts` | A | Q03 | REUSE_WITH_CORRECTIONS | Setup de jsdom | B §2 |
| `frontend/tests/simulation-panel.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/system-page.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/traffic-page.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tests/verification-evidence.test.tsx` | A | Q03 | REUSE_WITH_CORRECTIONS | Prueba de UI a nivel MOCK (`jsdom`, `css:false`); no sustituye a AppTest (REG10/REG17) | C §2, §3; B §9 |
| `frontend/tsconfig.json` | A | Q03 | REUSE_WITH_CORRECTIONS | `strict` + `noUncheckedIndexedAccess` + `noUnusedLocals` + `verbatimModuleSyntax` | B §2 |
| `frontend/vite.config.ts` | A | Q03 | REUSE_WITH_CORRECTIONS | `apply: 'serve'` para MSW y `css:false` en jsdom (`:90-96`): la suite no puede verificar V01–V15 (REG17) | B §7, §9 |

### 3.7 tours (14 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `frontend/src/features/tours/components/TourOverlay/TourOverlay.module.css` | A | V15 | REIMPLEMENT | Anillo `position: fixed` con `box-shadow: 0 0 0 9999px` que oscurece la pantalla; diseño a rehacer | B §8 |
| `frontend/src/features/tours/components/TourOverlay/TourOverlay.test.tsx` | A | V15 | REIMPLEMENT | Prueba del overlay a rehacer junto con el componente | B §8 |
| `frontend/src/features/tours/components/TourOverlay/TourOverlay.tsx` | A | V15 | REIMPLEMENT | Modal centrado sin anclaje: pierde `position`, navegación por vista, `await`, interactivos y centro de ayuda (REG05/06/07) | B §8 |
| `frontend/src/features/tours/components/TourOverlay/body.test.tsx` | A | F36 | REUSE_WITH_CORRECTIONS | Lista blanca sin `dangerouslySetInnerHTML` (6 casos) | B §8 |
| `frontend/src/features/tours/components/TourOverlay/body.tsx` | A | F36 | REUSE_WITH_CORRECTIONS | Render con lista blanca de etiquetas (`:16-70`) | B §8 |
| `frontend/src/features/tours/content.ts` | A | F35 | REUSE_WITH_CORRECTIONS | Validación en carga con lista negra de markup (`:18-19`); `coverage()` no comprueba objetivos resolubles | B §8 |
| `frontend/src/features/tours/content/tours.json` | A | F35 | REUSE_WITH_CORRECTIONS | Contenido paritario exacto (10 tutoriales/88 pasos/87 ítems/92 objetivos, verificado); `targets` son 92 selectores de Streamlit | B §8; C §3.5 |
| `frontend/src/features/tours/engine.test.ts` | A | F36 | REUSE_WITH_CORRECTIONS | Prueba del reductor puro y de la cobertura declarada (solo recuentos) | B §8; C §3.2 |
| `frontend/src/features/tours/engine.ts` | A | F36 | REUSE_WITH_CORRECTIONS | Reductor puro y testeable (`:26-56`); declara que un objetivo ausente no rompe el tutorial | B §8 |
| `frontend/src/features/tours/hooks/useTour.ts` | A | F36 | REUSE_WITH_CORRECTIONS | No usa `step.view`: un paso de otra vista se muestra igual, sin navegar | B §8 |
| `frontend/src/features/tours/registry.ts` | A | F36 | REUSE_WITH_CORRECTIONS | Resuelve `[data-tour-id="<id>"]` (`:13-17`); solo 12 ocurrencias de `data-tour-id` en 3 ficheros, 81 de 82 pasos quedan sin objetivo | B §8; C §3.5 |
| `frontend/src/features/tours/storage.test.ts` | A | F37 | REUSE_WITH_CORRECTIONS | Prueba de persistencia en `localStorage` (`aigate.tours.v1`) | C §3.2 |
| `frontend/src/features/tours/storage.ts` | A | F37 | REUSE_WITH_CORRECTIONS | Progreso en `localStorage`, solo en el navegador | B §8 |
| `frontend/src/features/tours/types.ts` | A | F35 | REUSE_WITH_CORRECTIONS | `TourStep` solo declara `id,title,body,note,target,click` (`:8-19`): no hay `position`/`tab`/`await`/`interactive`/`covers` | B §8 |

### 3.8 tests (13 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `tests/integration/test_demo_walkthrough.py` | M | X04 | REUSE_APPROVED | Solo cambia la ruta de import | C §2 |
| `tests/unit/test_api_frontend.py` | A | Q08 | REUSE_APPROVED | Traversal real, artefacto manipulado, fichero extra, versión distinta, `/api/*` no interceptado | A §2 #43 |
| `tests/unit/test_api_operations.py` | A | F25 | REUSE_APPROVED | CSRF en las 3 mutaciones privilegiadas, 404 estable, `GET /status` sin trabajo privilegiado; **no cubre** `/resolve` y usa aserciones vacuas (`{200,404}`, `{404,409,422}`) | A §2 #45, §5.6 |
| `tests/unit/test_api_rules.py` | A | F11 | REUSE_APPROVED | Ack obligatorio, 409 `revision_conflict`, `id`≠ruta → 422, save idempotente | A §2 #44 |
| `tests/unit/test_api_system.py` | A | S02 | REUSE_APPROVED | Host/Origin/CSRF/loopback y `/docs`,`/redoc` → 404 | A §2 #42 |
| `tests/unit/test_application_behavior.py` | R | Q07 | REUSE_WITH_CORRECTIONS | R061: 12 `def test_` por lado; 11 EQUIVALENT + 1 LOST (`test_dashboard_services.py:257` → `test_application_behavior.py:263`, neutralizada a `assert not hasattr(Console, "html")`) | C §3.4 |
| `tests/unit/test_application_services.py` | A | Q02 | REUSE_APPROVED | Prohíbe frameworks web en `application/` en proceso limpio | A §2 #46 |
| `tests/unit/test_architecture_boundaries.py` | A | Q02 | REUSE_APPROVED | Impone por AST una sola lógica, frontera de `api/routes` y ausencia de ciclos | A §2 #47 |
| `tests/unit/test_dashboard_execution.py` | D | Q07 | REJECT | **9 pruebas** (`grep -c '^def test_'` sobre `1f8e06b`): 8 PARTIAL + 1 LOST (mapeo de estado de ejecución y procedencia `LAB_DEMO`, REG10/S05); restaurar | C §3.3 |
| `tests/unit/test_dashboard_tour.py` | D | Q07 | REJECT | 12 defs (14 ítems con la parametrización `parametrize("level", [1,2,3])`): 1 EQUIVALENT + 3 PARTIAL + **8 LOST**; restaurar | C §3.2 |
| `tests/unit/test_dashboard_ui.py` | D | Q07 | REJECT | Único smoke AppTest de la app real (3 pruebas/9 aserciones): 2 PARTIAL + 1 LOST (hashes de textura); borrarlo es REG10; restaurar | C §3.1 |
| `tests/unit/test_operations_behavior.py` | R | Q07 | REUSE_APPROVED | R098: 8/8 aserciones idénticas (solo cambia la ruta de import, también en el subproceso) | C §3.4 |
| `tests/unit/test_platform_windows.py` | M | F40 | REUSE_WITH_CORRECTIONS | Puerto/loopback reescritos; `test_console_accepts_a_port_outside_the_allowed_range` está mal nombrada (afirma rechazo del puerto 80, exit 2) | C §2 |

### 3.9 dist (7 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `frontend/dist/aigate-build.json` | A | Q08 | REUSE_WITH_CORRECTIONS | 6/6 sha256 cuadran con los ficheros (verificado), pero el artefacto no se puede reconstruir desde su commit (REG12); añadir `.gitattributes` | B §6; C §3.1 |
| `frontend/dist/assets/cloth-LiVgzJpN.webp` | R | V01 | REUSE_WITH_CORRECTIONS | R100 desde `src/aigate/dashboard/static/cloth.webp`; binario, sobrevive a CRLF | C §3.1 |
| `frontend/dist/assets/index-Cqill_qr.css` | A | Q08 | REUSE_WITH_CORRECTIONS | Fichero de texto: es uno de los 3 que el runner Windows ve con hash distinto (REG15) | C §4 |
| `frontend/dist/assets/index-DnZBjbpf.js` | A | Q08 | REUSE_WITH_CORRECTIONS | Bundle con 7 entradas de nav ya en `67d3685`, cuando su fuente declaraba 2 (REG12) | B §6 |
| `frontend/dist/assets/metric-cloth-92uACMkq.webp` | R | V01 | REUSE_WITH_CORRECTIONS | R100 desde `src/aigate/dashboard/static/metric-cloth.webp`; binario | C §3.1 |
| `frontend/dist/assets/rose-PM7duIki.webp` | R | V01 | REUSE_WITH_CORRECTIONS | R100 desde `src/aigate/dashboard/static/rose.webp`; binario | C §3.1 |
| `frontend/dist/index.html` | A | Q08 | REUSE_WITH_CORRECTIONS | Fichero de texto: hash distinto en el runner Windows (REG15) | C §4 |

### 3.10 docs (18 ficheros)

| Path | Δ | Cap. | Decisión | Justificación | Evidencia |
|---|---|---|---|---|---|
| `AGENTS.md` | A | X07 | REUSE_APPROVED | Documentación de proceso verificable | C §1, §6 |
| `README.md` | M | X07 | REUSE_WITH_CORRECTIONS | Rutas de salud y tabla técnica correctas; la frase «paridad comprobada» no está respaldada | C §2, §6 |
| `docs/API_CONTRACT.md` | A | Q04 | REUSE_WITH_CORRECTIONS | Documenta `/api/v1`; debe derivarse del comportamiento real, no del candidato | A §2 #49 |
| `docs/ARCHITECTURE.md` | A | X07 | REUSE_WITH_CORRECTIONS | Alinea las reglas de frontera con `test_architecture_boundaries.py`; correcto en su SHA | C §1, §6 |
| `docs/BACKEND_GUIDE.md` | A | X07 | REUSE_WITH_CORRECTIONS | Guía del backend nuevo; útil como inventario de rutas | A §2 #51 |
| `docs/DASHBOARD.md` | M | X07 | REJECT | El contrato de la consola (fuentes, estados, seguridad, verificación, evidencias) se reduce de 315 a 34 líneas (REG01/REG02) | C §6 |
| `docs/DESIGN_SYSTEM.md` | M | X07 | NOT_APPLICABLE | Solo añade un banner de compatibilidad; la autoridad de diseño del baseline no se toca | C §2, §6 |
| `docs/DEVELOPMENT.md` | A | X07 | REUSE_WITH_CORRECTIONS | Alinea comandos; correcto, pero asume Streamlit ya retirada | C §1, §6 |
| `docs/FRONTEND_GUIDE.md` | A | X07 | REUSE_WITH_CORRECTIONS | Mapa de edición del frontend; todas las rutas que cita existen (verificado por el lote C) | C §2, §6 |
| `docs/PROJECT_STATUS.md` | M | X07 | REJECT | Declara «Cumplido» lo que la propia PR contradice después (604 pruebas verdes, launchers) | C §6 |
| `docs/TOURS.md` | M | X07 | REJECT | Reescritura que declara paridad del tutorial sin objetivos resolubles | C §1.1, §6 |
| `docs/TOUR_COVERAGE.md` | M | F35 | REJECT | Matriz «generada» cuyo generador (`scripts/tour_matrix.py`) se borró en el mismo commit (REG21) | C §6 |
| `docs/agents/domain.md` | A | X07 | REUSE_APPROVED | Documentación de proceso verificable | C §1, §6 |
| `docs/agents/issue-tracker.md` | A | X07 | REUSE_APPROVED | Documentación de proceso verificable | C §1, §6 |
| `docs/agents/triage-labels.md` | A | X07 | REUSE_APPROVED | Documentación de proceso verificable | C §1, §6 |
| `docs/refactor/BASELINE.md` | A | X07 | NOT_APPLICABLE | Baseline competidora del mismo producto: la campaña mantiene la suya congelada; no importar | C §1, §6 |
| `docs/refactor/FINAL_REPORT.md` | A | X07 | REJECT | Afirma `ruff` limpio, 7 e2e verdes y arranque real verificado: las tres cosas son falsas en este head (REG02/REG22) | C §6 |
| `docs/refactor/MIGRATION_MATRIX.md` | A | X07 | NOT_APPLICABLE | Matriz competidora; además declara `migrada` launchers y CI que fallan (REG02) | C §6; B §9 |

**Cierre del recuento:** 15 + 27 + 14 + 2 + 1 + 220 + 14 + 13 + 7 + 18 = **331**.

## 4. Apéndice legible por máquina (REGISTRY)

Una línea por cada path cambiado (331 líneas), separada por tabuladores, en la forma
`path<TAB>status<TAB>decision<TAB>capability<TAB>commit`, donde `commit` es el SHA corto que
introduce (A/M) o elimina (D) la ruta, o el que ejecuta el renombre (R), o `multi` si la ruta
aparece en varios commits del PR. `status` usa la letra de `git diff --name-status
origin/main...HEAD` y, para renombres, la ruta registrada es la **nueva** (la antigua figura en
la columna `Justificación` de §3).

Este bloque es lo que valida `candidate_inventory.py` (§9); si falta una línea, el script falla.

<!-- REGISTRY:BEGIN -->
```
.github/workflows/tests.yml	M	REIMPLEMENT	Q01	multi
.gitignore	M	REUSE_WITH_CORRECTIONS	Q08	multi
.streamlit/config.toml	D	REJECT	S02	08a9697
AGENTS.md	A	REUSE_APPROVED	X07	81c4307
Makefile	M	REUSE_WITH_CORRECTIONS	F41	multi
README.md	M	REUSE_WITH_CORRECTIONS	X07	multi
docs/API_CONTRACT.md	A	REUSE_WITH_CORRECTIONS	Q04	0828edb
docs/ARCHITECTURE.md	A	REUSE_WITH_CORRECTIONS	X07	multi
docs/BACKEND_GUIDE.md	A	REUSE_WITH_CORRECTIONS	X07	0828edb
docs/DASHBOARD.md	M	REJECT	X07	multi
docs/DESIGN_SYSTEM.md	M	NOT_APPLICABLE	X07	44c2d14
docs/DEVELOPMENT.md	A	REUSE_WITH_CORRECTIONS	X07	multi
docs/FRONTEND_GUIDE.md	A	REUSE_WITH_CORRECTIONS	X07	44c2d14
docs/PROJECT_STATUS.md	M	REJECT	X07	multi
docs/TOURS.md	M	REJECT	X07	multi
docs/TOUR_COVERAGE.md	M	REJECT	F35	08a9697
docs/agents/domain.md	A	REUSE_APPROVED	X07	81c4307
docs/agents/issue-tracker.md	A	REUSE_APPROVED	X07	81c4307
docs/agents/triage-labels.md	A	REUSE_APPROVED	X07	81c4307
docs/refactor/BASELINE.md	A	NOT_APPLICABLE	X07	81c4307
docs/refactor/FINAL_REPORT.md	A	REJECT	X07	multi
docs/refactor/MIGRATION_MATRIX.md	A	NOT_APPLICABLE	X07	multi
frontend/.gitignore	A	REUSE_WITH_CORRECTIONS	Q08	681eeb5
frontend/.prettierignore	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/.prettierrc.json	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/AGENTS.md	A	NOT_APPLICABLE	X07	681eeb5
frontend/README.md	A	NOT_APPLICABLE	X07	681eeb5
frontend/dist/aigate-build.json	A	REUSE_WITH_CORRECTIONS	Q08	multi
frontend/dist/assets/cloth-LiVgzJpN.webp	R	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/dist/assets/index-Cqill_qr.css	A	REUSE_WITH_CORRECTIONS	Q08	6cd5047
frontend/dist/assets/index-DnZBjbpf.js	A	REUSE_WITH_CORRECTIONS	Q08	67d3685
frontend/dist/assets/metric-cloth-92uACMkq.webp	R	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/dist/assets/rose-PM7duIki.webp	R	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/dist/index.html	A	REUSE_WITH_CORRECTIONS	Q08	multi
frontend/e2e/console.spec.ts	A	REUSE_WITH_CORRECTIONS	Q05	multi
frontend/eslint.config.js	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/index.html	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/openapi/openapi.json	A	REUSE_WITH_CORRECTIONS	Q04	681eeb5
frontend/package-lock.json	A	REUSE_WITH_CORRECTIONS	Q03	multi
frontend/package.json	A	REUSE_WITH_CORRECTIONS	Q03	multi
frontend/playwright.config.ts	A	REUSE_WITH_CORRECTIONS	Q05	multi
frontend/scripts/build-manifest.mjs	A	REUSE_APPROVED	Q08	681eeb5
frontend/scripts/check-api-drift.mjs	A	REUSE_APPROVED	Q04	681eeb5
frontend/scripts/check-bundle.mjs	A	REUSE_APPROVED	Q08	681eeb5
frontend/scripts/gen-api.mjs	A	REUSE_APPROVED	Q04	681eeb5
frontend/scripts/openapi-source.mjs	A	REUSE_APPROVED	Q04	681eeb5
frontend/scripts/snapshot-openapi.mjs	A	REUSE_APPROVED	Q04	681eeb5
frontend/src/api/client.test.ts	A	REUSE_APPROVED	Q04	multi
frontend/src/api/client.ts	A	REUSE_APPROVED	Q04	multi
frontend/src/api/errors.ts	A	REUSE_APPROVED	Q04	681eeb5
frontend/src/api/generated/schema.d.ts	A	REUSE_APPROVED	Q04	681eeb5
frontend/src/api/session.ts	A	REUSE_APPROVED	S02	681eeb5
frontend/src/api/system.ts	A	REUSE_APPROVED	Q04	681eeb5
frontend/src/api/types.ts	A	REUSE_APPROVED	Q04	681eeb5
frontend/src/app/App.tsx	A	REUSE_WITH_CORRECTIONS	V02	681eeb5
frontend/src/app/ErrorBoundary.module.css	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/app/ErrorBoundary.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/app/providers.tsx	A	REUSE_WITH_CORRECTIONS	V02	681eeb5
frontend/src/app/queryClient.ts	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/src/app/router.tsx	A	REUSE_WITH_CORRECTIONS	V13	multi
frontend/src/assets/README.md	A	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/src/assets/cloth.webp	A	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/src/assets/metric-cloth.webp	A	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/src/assets/rose.webp	A	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/src/components/feedback/MockBadge/MockBadge.module.css	A	REUSE_WITH_CORRECTIONS	S05	67d3685
frontend/src/components/feedback/MockBadge/MockBadge.tsx	A	REUSE_WITH_CORRECTIONS	S05	67d3685
frontend/src/components/ui/Alert/Alert.module.css	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Alert/Alert.test.tsx	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Alert/Alert.tsx	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Badge/Badge.module.css	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Badge/Badge.test.tsx	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Badge/Badge.tsx	A	REUSE_WITH_CORRECTIONS	V12	681eeb5
frontend/src/components/ui/Button/Button.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Button/Button.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Button/Button.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Card/Card.module.css	A	REUSE_WITH_CORRECTIONS	V03	681eeb5
frontend/src/components/ui/Card/Card.test.tsx	A	REUSE_WITH_CORRECTIONS	V03	681eeb5
frontend/src/components/ui/Card/Card.tsx	A	REUSE_WITH_CORRECTIONS	V03	681eeb5
frontend/src/components/ui/EmptyState/EmptyState.module.css	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/EmptyState/EmptyState.test.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/EmptyState/EmptyState.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/ErrorMessage/ErrorMessage.module.css	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/ErrorMessage/ErrorMessage.test.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/ErrorMessage/ErrorMessage.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Icon/Icon.module.css	A	REUSE_WITH_CORRECTIONS	V08	681eeb5
frontend/src/components/ui/Icon/Icon.test.tsx	A	REUSE_WITH_CORRECTIONS	V08	681eeb5
frontend/src/components/ui/Icon/Icon.tsx	A	REUSE_WITH_CORRECTIONS	V08	681eeb5
frontend/src/components/ui/Input/Input.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Input/Input.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Input/Input.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Loading/Loading.module.css	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Loading/Loading.test.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Loading/Loading.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Modal/Modal.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Modal/Modal.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Modal/Modal.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/MultiSelect/MultiSelect.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/MultiSelect/MultiSelect.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/MultiSelect/MultiSelect.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/ProgressBar/ProgressBar.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/ProgressBar/ProgressBar.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/ProgressBar/ProgressBar.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Select/Select.module.css	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Select/Select.test.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Select/Select.tsx	A	REUSE_WITH_CORRECTIONS	V10	681eeb5
frontend/src/components/ui/Spinner/Spinner.module.css	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Spinner/Spinner.test.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Spinner/Spinner.tsx	A	REUSE_WITH_CORRECTIONS	F38	681eeb5
frontend/src/components/ui/Table/Table.module.css	A	REUSE_WITH_CORRECTIONS	V11	681eeb5
frontend/src/components/ui/Table/Table.test.tsx	A	REUSE_WITH_CORRECTIONS	V11	681eeb5
frontend/src/components/ui/Table/Table.tsx	A	REUSE_WITH_CORRECTIONS	V11	681eeb5
frontend/src/components/ui/Tabs/Tabs.module.css	A	REUSE_WITH_CORRECTIONS	V13	681eeb5
frontend/src/components/ui/Tabs/Tabs.test.tsx	A	REUSE_WITH_CORRECTIONS	V13	681eeb5
frontend/src/components/ui/Tabs/Tabs.tsx	A	REUSE_WITH_CORRECTIONS	V13	681eeb5
frontend/src/components/ui/Tooltip/Tooltip.module.css	A	REUSE_WITH_CORRECTIONS	V14	681eeb5
frontend/src/components/ui/Tooltip/Tooltip.test.tsx	A	REUSE_WITH_CORRECTIONS	V14	681eeb5
frontend/src/components/ui/Tooltip/Tooltip.tsx	A	REUSE_WITH_CORRECTIONS	V14	681eeb5
frontend/src/features/enforcement/api.ts	A	REUSE_APPROVED	S01	325c976
frontend/src/features/enforcement/components/ConfirmDialog/ConfirmDialog.module.css	A	REUSE_APPROVED	F24	325c976
frontend/src/features/enforcement/components/ConfirmDialog/ConfirmDialog.tsx	A	REUSE_APPROVED	F24	325c976
frontend/src/features/enforcement/components/EnforcementStatus/EnforcementStatus.module.css	A	REUSE_APPROVED	F23	325c976
frontend/src/features/enforcement/components/EnforcementStatus/EnforcementStatus.tsx	A	REUSE_APPROVED	F23	325c976
frontend/src/features/enforcement/components/OperationDetail/OperationDetail.module.css	A	REUSE_APPROVED	F30	325c976
frontend/src/features/enforcement/components/OperationDetail/OperationDetail.tsx	A	REUSE_APPROVED	F30	325c976
frontend/src/features/enforcement/components/OperationsJournal/OperationsJournal.module.css	A	REUSE_APPROVED	F30	325c976
frontend/src/features/enforcement/components/OperationsJournal/OperationsJournal.tsx	A	REUSE_APPROVED	F30	325c976
frontend/src/features/enforcement/components/PreparePanel/PreparePanel.module.css	A	REUSE_APPROVED	F22	325c976
frontend/src/features/enforcement/components/PreparePanel/PreparePanel.tsx	A	REUSE_APPROVED	F22	325c976
frontend/src/features/enforcement/components/RefreshStatusButton/RefreshStatusButton.module.css	A	REUSE_APPROVED	F23	325c976
frontend/src/features/enforcement/components/RefreshStatusButton/RefreshStatusButton.tsx	A	REUSE_APPROVED	F23	325c976
frontend/src/features/enforcement/hooks/useEnforcement.ts	A	REUSE_APPROVED	F23	325c976
frontend/src/features/enforcement/present.ts	A	REUSE_WITH_CORRECTIONS	F22	325c976
frontend/src/features/enforcement/types.ts	A	REUSE_APPROVED	F22	325c976
frontend/src/features/execution/api.ts	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/features/execution/components/ExecutionContext/ExecutionContext.module.css	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/features/execution/components/ExecutionContext/ExecutionContext.tsx	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/features/execution/hooks/useExecution.ts	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/features/execution/types.ts	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/features/history/HistoryView.module.css	A	REUSE_APPROVED	F18	325c976
frontend/src/features/history/HistoryView.tsx	A	REUSE_APPROVED	F18	325c976
frontend/src/features/rules/api.ts	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/components/DeleteRuleDialog/DeleteRuleDialog.module.css	A	REUSE_WITH_CORRECTIONS	F12	6cd5047
frontend/src/features/rules/components/DeleteRuleDialog/DeleteRuleDialog.tsx	A	REUSE_WITH_CORRECTIONS	F12	6cd5047
frontend/src/features/rules/components/EmptySelectorAck/EmptySelectorAck.module.css	A	REUSE_WITH_CORRECTIONS	F15	6cd5047
frontend/src/features/rules/components/EmptySelectorAck/EmptySelectorAck.tsx	A	REUSE_WITH_CORRECTIONS	F15	6cd5047
frontend/src/features/rules/components/RevisionsPanel/RevisionsPanel.module.css	A	REUSE_WITH_CORRECTIONS	F17	6cd5047
frontend/src/features/rules/components/RevisionsPanel/RevisionsPanel.tsx	A	REUSE_WITH_CORRECTIONS	F17	6cd5047
frontend/src/features/rules/components/RuleConflictDialog/RuleConflictDialog.module.css	A	REUSE_WITH_CORRECTIONS	F16	6cd5047
frontend/src/features/rules/components/RuleConflictDialog/RuleConflictDialog.tsx	A	REUSE_WITH_CORRECTIONS	F16	6cd5047
frontend/src/features/rules/components/RuleEditor/RuleEditor.module.css	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/components/RuleEditor/RuleEditor.tsx	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/components/RuleFilters/RuleFilters.module.css	A	REUSE_WITH_CORRECTIONS	F06	6cd5047
frontend/src/features/rules/components/RuleFilters/RuleFilters.tsx	A	REUSE_WITH_CORRECTIONS	F06	6cd5047
frontend/src/features/rules/components/RulesBoard/RulesBoard.module.css	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/components/RulesBoard/RulesBoard.tsx	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/components/RulesTable/RulesTable.module.css	A	REUSE_WITH_CORRECTIONS	F13	6cd5047
frontend/src/features/rules/components/RulesTable/RulesTable.tsx	A	REUSE_WITH_CORRECTIONS	F13	6cd5047
frontend/src/features/rules/hooks/useRevisions.ts	A	REUSE_WITH_CORRECTIONS	F17	6cd5047
frontend/src/features/rules/hooks/useRules.ts	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/features/rules/types.ts	A	REUSE_WITH_CORRECTIONS	F14	6cd5047
frontend/src/features/simulation/api.ts	A	REUSE_APPROVED	F20	6cd5047
frontend/src/features/simulation/components/SimulationPanel/SimulationPanel.module.css	A	REUSE_APPROVED	F20	6cd5047
frontend/src/features/simulation/components/SimulationPanel/SimulationPanel.tsx	A	REUSE_APPROVED	F20	6cd5047
frontend/src/features/simulation/hooks/useSimulation.ts	A	REUSE_APPROVED	F21	6cd5047
frontend/src/features/simulation/types.ts	A	REUSE_APPROVED	F20	6cd5047
frontend/src/features/tours/components/TourOverlay/TourOverlay.module.css	A	REIMPLEMENT	V15	15cad9d
frontend/src/features/tours/components/TourOverlay/TourOverlay.test.tsx	A	REIMPLEMENT	V15	15cad9d
frontend/src/features/tours/components/TourOverlay/TourOverlay.tsx	A	REIMPLEMENT	V15	15cad9d
frontend/src/features/tours/components/TourOverlay/body.test.tsx	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/components/TourOverlay/body.tsx	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/content.ts	A	REUSE_WITH_CORRECTIONS	F35	15cad9d
frontend/src/features/tours/content/tours.json	A	REUSE_WITH_CORRECTIONS	F35	e3022a6
frontend/src/features/tours/engine.test.ts	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/engine.ts	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/hooks/useTour.ts	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/registry.ts	A	REUSE_WITH_CORRECTIONS	F36	15cad9d
frontend/src/features/tours/storage.test.ts	A	REUSE_WITH_CORRECTIONS	F37	15cad9d
frontend/src/features/tours/storage.ts	A	REUSE_WITH_CORRECTIONS	F37	15cad9d
frontend/src/features/tours/types.ts	A	REUSE_WITH_CORRECTIONS	F35	15cad9d
frontend/src/features/traffic/api.ts	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.module.css	A	REIMPLEMENT	F08	a9ccec5
frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.test.tsx	A	REIMPLEMENT	F08	a9ccec5
frontend/src/features/traffic/components/DecisionsTable/DecisionsTable.tsx	A	REIMPLEMENT	F08	a9ccec5
frontend/src/features/traffic/components/EventDetail/EventDetail.module.css	A	REUSE_WITH_CORRECTIONS	F09	a9ccec5
frontend/src/features/traffic/components/EventDetail/EventDetail.tsx	A	REUSE_WITH_CORRECTIONS	F09	a9ccec5
frontend/src/features/traffic/components/MonitorPanel/MonitorPanel.module.css	A	REUSE_WITH_CORRECTIONS	F04	a9ccec5
frontend/src/features/traffic/components/MonitorPanel/MonitorPanel.tsx	A	REUSE_WITH_CORRECTIONS	F04	a9ccec5
frontend/src/features/traffic/components/ReplayControls/ReplayControls.module.css	A	REUSE_WITH_CORRECTIONS	F10	a9ccec5
frontend/src/features/traffic/components/ReplayControls/ReplayControls.tsx	A	REUSE_WITH_CORRECTIONS	F10	a9ccec5
frontend/src/features/traffic/components/SourcePicker/SourcePicker.module.css	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/traffic/components/SourcePicker/SourcePicker.test.tsx	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/traffic/components/SourcePicker/SourcePicker.tsx	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/traffic/components/TrafficSummary/TrafficSummary.module.css	A	REUSE_WITH_CORRECTIONS	F07	a9ccec5
frontend/src/features/traffic/components/TrafficSummary/TrafficSummary.tsx	A	REUSE_WITH_CORRECTIONS	F07	a9ccec5
frontend/src/features/traffic/hooks/useTraffic.ts	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/traffic/types.ts	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/features/verification/api.ts	A	REUSE_APPROVED	F31	325c976
frontend/src/features/verification/components/EvidenceList/EvidenceList.module.css	A	REUSE_APPROVED	F32	325c976
frontend/src/features/verification/components/EvidenceList/EvidenceList.tsx	A	REUSE_APPROVED	F32	325c976
frontend/src/features/verification/components/VerificationPanel/VerificationPanel.module.css	A	REUSE_APPROVED	F31	325c976
frontend/src/features/verification/components/VerificationPanel/VerificationPanel.tsx	A	REUSE_APPROVED	F31	325c976
frontend/src/features/verification/hooks/useVerification.ts	A	REUSE_APPROVED	F31	325c976
frontend/src/features/verification/present.ts	A	REUSE_APPROVED	F32	325c976
frontend/src/features/verification/types.ts	A	REUSE_APPROVED	F31	325c976
frontend/src/hooks/useSystem.ts	A	REUSE_WITH_CORRECTIONS	F34	681eeb5
frontend/src/layouts/MainLayout.module.css	A	REUSE_WITH_CORRECTIONS	V04	681eeb5
frontend/src/layouts/MainLayout.tsx	A	REIMPLEMENT	V04	multi
frontend/src/lib/capabilities.test.ts	A	REUSE_APPROVED	F34	681eeb5
frontend/src/lib/capabilities.ts	A	REUSE_APPROVED	F34	681eeb5
frontend/src/lib/cx.ts	A	REUSE_APPROVED	V09	681eeb5
frontend/src/lib/format.test.ts	A	REUSE_APPROVED	V09	681eeb5
frontend/src/lib/format.ts	A	REUSE_APPROVED	V09	681eeb5
frontend/src/main.tsx	A	REUSE_WITH_CORRECTIONS	V02	multi
frontend/src/mocks/browser.ts	A	REUSE_WITH_CORRECTIONS	S05	multi
frontend/src/mocks/enforcement.ts	A	REUSE_WITH_CORRECTIONS	S05	multi
frontend/src/mocks/env.d.ts	A	REUSE_WITH_CORRECTIONS	S05	67d3685
frontend/src/mocks/handlers.ts	A	REUSE_WITH_CORRECTIONS	S05	multi
frontend/src/mocks/json.ts	A	REUSE_WITH_CORRECTIONS	S05	aedf3f3
frontend/src/mocks/mode.ts	A	REUSE_WITH_CORRECTIONS	S05	aedf3f3
frontend/src/mocks/rules.ts	A	REUSE_WITH_CORRECTIONS	S05	multi
frontend/src/mocks/scenarios.ts	A	REUSE_WITH_CORRECTIONS	S05	aedf3f3
frontend/src/mocks/state.ts	A	REUSE_WITH_CORRECTIONS	S05	aedf3f3
frontend/src/mocks/traffic.ts	A	REUSE_WITH_CORRECTIONS	S05	multi
frontend/src/pages/enforcement/EnforcementPage.tsx	A	REUSE_WITH_CORRECTIONS	F27	325c976
frontend/src/pages/enforcement/ExecutionPage.tsx	A	REUSE_WITH_CORRECTIONS	F33	325c976
frontend/src/pages/enforcement/HistoryPage.tsx	A	REUSE_WITH_CORRECTIONS	F18	325c976
frontend/src/pages/enforcement/PageShell.module.css	A	REUSE_WITH_CORRECTIONS	V05	325c976
frontend/src/pages/enforcement/PageShell.tsx	A	REUSE_WITH_CORRECTIONS	V05	325c976
frontend/src/pages/enforcement/VerificationPage.tsx	A	REUSE_WITH_CORRECTIONS	F31	325c976
frontend/src/pages/not-found/NotFoundPage.module.css	A	REUSE_APPROVED	F38	681eeb5
frontend/src/pages/not-found/NotFoundPage.tsx	A	REUSE_APPROVED	F38	681eeb5
frontend/src/pages/rules/RulesPage.module.css	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/pages/rules/RulesPage.tsx	A	REUSE_WITH_CORRECTIONS	F11	6cd5047
frontend/src/pages/system/SystemPage.module.css	A	REUSE_WITH_CORRECTIONS	F34	681eeb5
frontend/src/pages/system/SystemPage.tsx	A	REUSE_WITH_CORRECTIONS	F34	681eeb5
frontend/src/pages/traffic/TrafficPage.module.css	A	REUSE_WITH_CORRECTIONS	F01	a9ccec5
frontend/src/pages/traffic/TrafficPage.tsx	A	REIMPLEMENT	F01	a9ccec5
frontend/src/styles/globals.css	A	REUSE_WITH_CORRECTIONS	V02	681eeb5
frontend/src/styles/themes/burgundy.css	A	REUSE_WITH_CORRECTIONS	V01	681eeb5
frontend/src/styles/tokens.css	A	REUSE_WITH_CORRECTIONS	V02	681eeb5
frontend/src/styles/typography.css	A	REUSE_WITH_CORRECTIONS	V09	681eeb5
frontend/src/vite-env.d.ts	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/tests/bundle.test.ts	A	REUSE_WITH_CORRECTIONS	Q08	681eeb5
frontend/tests/enforcement-confirm.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	325c976
frontend/tests/enforcement-execution.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	325c976
frontend/tests/enforcement-journal.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	325c976
frontend/tests/enforcement-live.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	325c976
frontend/tests/live-system.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/tests/live-traffic.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	a9ccec5
frontend/tests/mocks-app.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	67d3685
frontend/tests/mocks-handlers.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	67d3685
frontend/tests/mocks-mode.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	67d3685
frontend/tests/openapi.test.ts	A	REUSE_WITH_CORRECTIONS	Q04	681eeb5
frontend/tests/rules-board.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	6cd5047
frontend/tests/rules-live.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	6cd5047
frontend/tests/rules-revisions.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	6cd5047
frontend/tests/setup.ts	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/tests/simulation-panel.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	6cd5047
frontend/tests/system-page.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/tests/traffic-page.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	a9ccec5
frontend/tests/verification-evidence.test.tsx	A	REUSE_WITH_CORRECTIONS	Q03	325c976
frontend/tsconfig.json	A	REUSE_WITH_CORRECTIONS	Q03	681eeb5
frontend/vite.config.ts	A	REUSE_WITH_CORRECTIONS	Q03	multi
linux-launcher.sh	M	REUSE_WITH_CORRECTIONS	F39	multi
pyproject.toml	M	REUSE_WITH_CORRECTIONS	Q01	multi
requirements-dev.txt	M	REUSE_APPROVED	Q01	0828edb
requirements.txt	M	REUSE_WITH_CORRECTIONS	Q01	multi
scripts/build_interactive_demo.py	D	REJECT	Q06	08a9697
scripts/userns_lab.py	M	REUSE_APPROVED	S01	multi
scripts/demo_walkthrough.py	M	REUSE_APPROVED	X04	aedf3f3
scripts/extract_abrigo_assets.py	D	REJECT	V01	08a9697
scripts/tour_browser_check.py	D	REJECT	Q05	08a9697
scripts/tour_matrix.py	D	REJECT	F35	08a9697
scripts/windows/run.ps1	M	REUSE_APPROVED	F40	multi
scripts/windows/smoke-test.ps1	M	REUSE_APPROVED	F40	aedf3f3
src/aigate/api/__init__.py	A	REUSE_APPROVED	Q04	0828edb
src/aigate/api/__main__.py	A	REUSE_APPROVED	F41	0828edb
src/aigate/api/app.py	A	REUSE_WITH_CORRECTIONS	Q04	0828edb
src/aigate/api/domain_errors.py	A	REUSE_WITH_CORRECTIONS	Q04	0828edb
src/aigate/api/errors.py	A	REUSE_APPROVED	Q04	0828edb
src/aigate/api/frontend.py	A	REUSE_WITH_CORRECTIONS	Q08	multi
src/aigate/api/routes/__init__.py	A	REUSE_APPROVED	Q04	0828edb
src/aigate/api/routes/enforcement.py	A	REUSE_WITH_CORRECTIONS	F22	0828edb
src/aigate/api/routes/rules.py	A	REUSE_APPROVED	F11	0828edb
src/aigate/api/routes/system.py	A	REUSE_APPROVED	F34	0828edb
src/aigate/api/routes/traffic.py	A	REUSE_WITH_CORRECTIONS	F01	multi
src/aigate/api/schemas/__init__.py	A	REUSE_APPROVED	Q04	0828edb
src/aigate/api/schemas/rules.py	A	REUSE_APPROVED	F11	0828edb
src/aigate/api/schemas/system.py	A	REUSE_APPROVED	F34	0828edb
src/aigate/api/security.py	A	REUSE_APPROVED	S02	0828edb
src/aigate/application/__init__.py	A	REUSE_APPROVED	Q02	0828edb
src/aigate/application/capabilities.py	A	REUSE_APPROVED	F34	multi
src/aigate/application/config.py	A	REUSE_APPROVED	F34	38a9b56
src/aigate/application/facade.py	A	REUSE_APPROVED	S01	38a9b56
src/aigate/application/ports.py	A	REUSE_APPROVED	Q02	38a9b56
src/aigate/application/services/__init__.py	A	REUSE_APPROVED	Q02	38a9b56
src/aigate/application/services/execution.py	A	REUSE_APPROVED	F33	38a9b56
src/aigate/application/services/operations.py	R	REUSE_APPROVED	F25	38a9b56
src/aigate/application/services/revisions.py	A	REUSE_APPROVED	F17	38a9b56
src/aigate/application/services/rules.py	A	REUSE_APPROVED	F11	0828edb
src/aigate/application/services/simulation.py	A	REUSE_APPROVED	F20	38a9b56
src/aigate/application/services/sources.py	A	REUSE_APPROVED	F02	38a9b56
src/aigate/application/services/traffic.py	A	REUSE_APPROVED	F04	38a9b56
src/aigate/application/services/verification.py	R	REUSE_WITH_CORRECTIONS	F31	38a9b56
src/aigate/dashboard/__init__.py	M	REUSE_WITH_CORRECTIONS	Q02	08a9697
src/aigate/dashboard/__main__.py	M	REUSE_WITH_CORRECTIONS	F41	08a9697
src/aigate/dashboard/aigate.css	D	REJECT	V01	08a9697
src/aigate/dashboard/app.py	D	REJECT	V04	08a9697
src/aigate/dashboard/assets.json	D	REJECT	V01	08a9697
src/aigate/dashboard/rules.py	D	REJECT	F11	08a9697
src/aigate/dashboard/services.py	D	REJECT	F01	multi
src/aigate/dashboard/state.py	D	REJECT	F04	08a9697
src/aigate/dashboard/theme.py	D	REJECT	V06	08a9697
src/aigate/dashboard/tour.py	D	REJECT	V15	08a9697
src/aigate/dashboard/tour_content.py	D	REJECT	F35	08a9697
src/aigate/dashboard/tour_runtime.js	D	REJECT	V15	08a9697
src/aigate/dashboard/traffic.py	D	REJECT	F01	08a9697
tests/integration/test_demo_walkthrough.py	M	REUSE_APPROVED	X04	08a9697
tests/unit/test_api_frontend.py	A	REUSE_APPROVED	Q08	0828edb
tests/unit/test_api_operations.py	A	REUSE_APPROVED	F25	multi
tests/unit/test_api_rules.py	A	REUSE_APPROVED	F11	0828edb
tests/unit/test_api_system.py	A	REUSE_APPROVED	S02	0828edb
tests/unit/test_application_behavior.py	R	REUSE_WITH_CORRECTIONS	Q07	08a9697
tests/unit/test_application_services.py	A	REUSE_APPROVED	Q02	multi
tests/unit/test_architecture_boundaries.py	A	REUSE_APPROVED	Q02	0828edb
tests/unit/test_dashboard_execution.py	D	REJECT	Q07	08a9697
tests/unit/test_dashboard_tour.py	D	REJECT	Q07	08a9697
tests/unit/test_dashboard_ui.py	D	REJECT	Q07	08a9697
tests/unit/test_operations_behavior.py	R	REUSE_APPROVED	Q07	08a9697
tests/unit/test_platform_windows.py	M	REUSE_WITH_CORRECTIONS	F40	08a9697
windows-launcher.ps1	M	REUSE_WITH_CORRECTIONS	F40	0828edb
```
<!-- REGISTRY:END -->

## 5. Hallazgos (consolidación de REG01–REG22)

Esquema obligatorio de `reference/pr29.md` (última línea): *ID · gravedad · estado · SHA y
archivo/símbolo/líneas original y candidato · evidencia · comportamiento original/actual · causa ·
impacto · corrección · dependencias · ticket · prueba/criterio · cierre*.
Estados: **CONFIRMADO** · **POTENCIAL** · **DESCARTADO**. Gravedad: **CRÍTICO** (bloquea trabajo
dependiente) · **ALTO** (bloquea fase/cierre) · **MEDIO** · **BAJO**.

Resumen: **22/22** códigos evaluados — CONFIRMADO **16**, POTENCIAL **3** (REG18, REG21 y REG03
en su parte de composición), DESCARTADO **2** (REG07, y la formulación «paleta en vez de diseño»
de REG03), y REG14 clasificado como riesgo (no vulnerabilidad). REG15 va partido: síntoma y causa
de bytes CONFIRMADOS por reproducción, ajuste `core.autocrlf` POTENCIAL (§REG15). **13 hallazgos
bloqueantes** (2 CRÍTICOS: REG01, REG16; 11 ALTOS: REG02, REG04, REG05, REG06, REG09, REG10,
REG11, REG12, REG15, REG20, REG22).

### REG01 — Retirada prematura de Streamlit
- **Gravedad / estado:** CRÍTICO · CONFIRMADO
- **SHA:** `08a9697`
- **Original:** `src/aigate/dashboard/{app.py,traffic.py,rules.py,theme.py,tour.py,tour_content.py,tour_runtime.js,aigate.css,assets.json,static/*.webp,state.py,services.py,operations.py,verification.py}` (17 ficheros), `.streamlit/config.toml`, `tests/unit/test_dashboard_{ui,tour,execution}.py`, `scripts/{tour_browser_check,tour_matrix,extract_abrigo_assets,build_interactive_demo}.py` — todos existentes en `1f8e06b`.
- **Candidato:** esos paths `D` en `9fca40c`; la consola pasa a `python -m aigate.api` (`Makefile:45-47`, `linux-launcher.sh`, `scripts/windows/run.ps1`).
- **Evidencia:** `batch-c-infra.md` §1.1 y §3; T01: `git diff --name-status origin/main...HEAD` (19 D), `ruff check` (16 errores en el head).
- **Comportamiento original:** consola Streamlit operativa, con AppTest, 4 pestañas y runtime de tutorial. **Actual:** consola única React servida por FastAPI, sin AppTest y con objetivos de tutorial muertos.
- **Causa:** se declara paridad («equivalentes en React con paridad comprobada») sin evidencia, y en el mismo commit se borran los tres módulos de prueba que la medían.
- **Impacto:** se pierde la única medición automatizada de la consola real; INVARIANTS exige mantener Streamlit operativa hasta demostrar la sustitución. Bloquea cualquier ticket que dependa de paridad.
- **Corrección:** **no importar** el commit. Mantener Streamlit; reimplementar sus mediciones (`test_dashboard_ui`, `test_dashboard_tour`, `test_dashboard_execution`, `tour_browser_check.py`) contra la nueva pila antes de retirar nada.
- **Dependencias:** REG05, REG09, REG10, REG12, REG16 (todos son síntomas o consecuencias).
- **Ticket:** `por asignar` (ticket de retirada de Streamlit).
- **Prueba/criterio:** equivalencia de aserciones de los 3 módulos borrados + recorrido en navegador real verde contra la nueva pila; cierre solo con revisión separada.
- **Cierre:** abierto.

### REG02 — Matriz incoherente y cierre sin evidencia
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `e6338bc`, `f6f4909`, `fd27e10`, `44c2d14`, `81c4307`, `08a9697`
- **Original:** `docs/refactor/MIGRATION_MATRIX.md` §0 (en `1f8e06b` no existe), `docs/refactor/FINAL_REPORT.md` §7/§9/§10, `docs/PROJECT_STATUS.md`, `README.md`.
- **Candidato:** las mismas rutas en `9fca40c`; p. ej. `MIGRATION_MATRIX.md`:«Launchers y `make` … `migrada`», `FINAL_REPORT.md` §10:«`ruff check src tests` … limpio».
- **Evidencia:** `batch-c-infra.md` §6; T01 reprodujo `ruff check src tests scripts fixtures` → `Found 16 errors` con `ruff 0.17.5`, y `linux-launcher.sh:133`/`windows-launcher.ps1:125` siguen importando `streamlit`.
- **Comportamiento original:** la matriz de la campaña sólo marca estados con `[PENDIENTE]` y evidencia. **Actual:** los documentos del PR declaran `migrada`/`Cumplido` áreas que fallan en su propio head.
- **Causa:** evidencia auto-referencial (el YAML se cita como prueba de que los jobs funcionan) y actualización de documentos sin volver a ejecutar.
- **Impacto:** cualquier decisión de campaña basada en esos documentos es falsa. Bloquea el cierre de fase.
- **Corrección:** no importar `docs/refactor/**` del PR; corregir `MIGRATION_MATRIX.md` de la campaña según §7 de este documento.
- **Dependencias:** regla de aceptación (INVARIANTS: aceptación = evidencia reproducible).
- **Ticket:** `por asignar` (coordinación).
- **Prueba/criterio:** cada fila con estado `migrada` cita un comando y su salida reproducible en el SHA declarado.
- **Cierre:** abierto.

### REG03 — «Paleta en vez de diseño»
- **Gravedad / estado:** MEDIO · **CONFIRMADO en composición** / descartada la formulación literal («sólo paleta»)
- **SHA:** `681eeb5`, `a9ccec5`, `325c976`
- **Original:** `src/aigate/dashboard/aigate.css:54-56,151,208,254,275-278`; `theme.py:122-133,143,205`.
- **Candidato:** `frontend/src/styles/tokens.css:128-129,135,149`, `styles/themes/burgundy.css:84-91,116`, `components/ui/Badge/Badge.module.css:39-61`, `Table/Table.module.css:58-65`, `layouts/MainLayout.module.css` (3 breakpoints).
- **Evidencia:** `batch-b-frontend.md` §4 (valores idénticos: `--texture-position-panel-side: 83% 75%`, `--color-allow:#cfe8d1`, fila alterna `80% 50%`), T01 verificó la presencia de `Tooltip` y de los tokens.
- **Comportamiento original:** sistema visual con textura por superficie y estado, tira de 3 métricas, chips de cabecera, pie de versión, tabla de 58/32 px. **Actual:** tokens y overlays fieles, pero faltan la tira de métricas, los chips, el pie y la geometría de tabla; `surface="metric"` no existe.
- **Causa:** se transcribió el sistema de tokens y componentes, no la composición de pantalla.
- **Impacto:** pérdida de garantías de lectura del operador (`MODO MONITOR`, `LOOPBACK · SIN PRIVILEGIOS`, procedencia de fuente) que sólo viven en los chips.
- **Corrección:** reutilizar tokens/tema/componentes con correcciones y rehacer composición (métricas, chips, pie, geometría) antes de aceptar paridad V01–V15.
- **Dependencias:** REG04 (la composición depende de la IA).
- **Ticket:** `por asignar` (ticket de paridad visual).
- **Prueba/criterio:** captura 1024×768 contra `docs/evidence/e8/` y prueba de geometría de tabla.
- **Cierre:** abierto.

### REG04 — Siete vistas y fragmentación respecto de Tráfico/Reglas
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `681eeb5`, `9fca40c`, `325c976`
- **Original:** `src/aigate/dashboard/app.py:74-79` (2 páginas: `trafico`, `reglas`), `rules.py:1726-1730` (4 pestañas), `rules.py:1824` (`st.tabs(key="tab", bind="query-params")`).
- **Candidato:** `frontend/src/app/router.tsx:16-29` (7 rutas), `layouts/MainLayout.tsx:26-45` (7 destinos), `pages/rules/RulesPage.tsx:30-38` (3 pestañas).
- **Evidencia:** `batch-b-frontend.md` §5; T01: `grep -rn useSearchParams frontend/src` → **0** resultados.
- **Comportamiento original:** 2 páginas + 4 pestañas con `?tab=` persistente y recorrido «previsualizar → confirmar → verificar» en una sola pestaña. **Actual:** 7 rutas de primer nivel, sin `?tab=`, con confirmar y verificar en rutas distintas y sin redirecciones.
- **Causa:** se promovieron pestañas/expanders/nodos de sidebar a rutas de primer nivel sin decisión registrada en `VISUAL_PROTOCOL.md`.
- **Impacto:** cambio de flujo (no estético) en la pantalla principal; el operador pierde la pestaña activa al recargar.
- **Corrección:** volver a 2 páginas + 4 pestañas ligadas a `?tab=` (preferible, `Tabs` ya es controlable) o justificar la nueva IA por escrito y mantener Aplicación→Verificación en una pantalla.
- **Dependencias:** REG03, REG05 (los objetivos del tutorial apuntan a la IA antigua).
- **Ticket:** `por asignar` (ticket de navegación).
- **Prueba/criterio:** prueba de navegador con `?tab=` que sobrevive recarga y recorrido completo previsualizar→confirmar→verificar en una pantalla.
- **Cierre:** abierto.

### REG05 — Objetivos de tutorial sin resolver (selectores de Streamlit)
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `e3022a6`, `15cad9d`
- **Original:** `src/aigate/dashboard/tour_content.py` (`TARGETS`, 92 objetivos, `SAFE_CLICKS`), `tour_runtime.js:504`.
- **Candidato:** `frontend/src/features/tours/content/tours.json` (92 `targets` con selectores `[data-testid='st…']`/`[class*='st-key-…']`), `registry.ts:13-17` (resuelve `[data-tour-id]`), `MainLayout.tsx:91,185`, `TourOverlay.tsx:66,73,79`.
- **Evidencia:** `batch-b-frontend.md` §8; `batch-c-infra.md` §3.5. T01 verificó: 10 tutoriales, 88 pasos, 87 ítems de inventario, 92 objetivos, **82 pasos con `target`**, y **12** ocurrencias de `data-tour-id` en 3 ficheros (`MainLayout.tsx`, `TourOverlay.tsx`, `TourOverlay.test.tsx`) más `registry.ts`/`types.ts` como literales.
- **Comportamiento original:** cada paso resalta un objetivo real del DOM. **Actual:** 81 de 82 pasos no resuelven; el motor pinta el paso sin anillo («se muestra sin resaltado»), el CI pasa y `FINAL_REPORT.md` §7 declara la paridad.
- **Causa:** el contenido se migró como texto pero los objetivos siguen siendo selectores del árbol Streamlit; el generador (`scripts/export_tours.py`) se borró después, así que ya no se puede verificar.
- **Impacto:** el tutorial no guía nada. Bloquea V15/F35/F36.
- **Corrección:** sustituir los 92 `targets` por los `data-tour-id` que emita el árbol nuevo y reintroducir un verificador de cobertura que falle si un ítem del inventario queda sin objetivo resoluble.
- **Dependencias:** REG04 (la IA define los objetivos), REG01 (fuente del contenido borrada).
- **Ticket:** `por asignar` (ticket de tours).
- **Prueba/criterio:** prueba que, para cada paso con `target`, `registry.resolve()` devuelve un elemento en la vista declarada.
- **Cierre:** abierto.

### REG06 — Modal estático: el motor pierde las capacidades del runtime
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `15cad9d`
- **Original:** `src/aigate/dashboard/tour_runtime.js:504` (colocación por `position`), `:827-831` (pasos interactivos), `:858-868` (`awaitAction`), `:189,274-285` (centro de ayuda).
- **Candidato:** `features/tours/components/TourOverlay/TourOverlay.tsx:63-88` (Modal centrado), `features/tours/types.ts:8-19` (`TourStep` sin `position`/`tab`/`await`/`interactive`/`covers`).
- **Evidencia:** `batch-b-frontend.md` §8 (92 apariciones de `position` en el JSON, 0 pasos interactivos, 1 `await` no interpretado).
- **Comportamiento original:** tarjeta anclada al objetivo, con pasos interactivos y espera de acción. **Actual:** modal centrado en portal; el JSON conserva campos que el motor ignora.
- **Causa:** se reimplementó la presentación como modal en vez de portar el motor de anclaje.
- **Impacto:** tutorial no interactivo; F36/V15 incompletos.
- **Corrección:** ampliar `TourStep` y reimplementar `TourOverlay` (anclaje, navegación por vista, `await`/`interactive`, ayuda).
- **Dependencias:** REG05.
- **Ticket:** `por asignar`.
- **Prueba/criterio:** prueba de colocación por `position` y de un paso `await`/interactivo en navegador real.
- **Cierre:** abierto.

### REG07 — Tooltip de tutorial recortado
- **Gravedad / estado:** BAJO · **DESCARTADO** (no reproducible en el candidato)
- **SHA:** `15cad9d`
- **Original:** tarjeta anclada que se recortaba contra el borde del viewport (`tour_runtime.js`, colocación por `position`).
- **Candidato:** `TourOverlay.tsx:63-88` (Modal centrado con `createPortal`, `position: fixed`) y `TourOverlay.module.css:1-10` (anillo `fixed`, `box-shadow: 0 0 0 9999px`).
- **Evidencia:** `batch-b-frontend.md` §8.
- **Comportamiento original:** recorte visible. **Actual:** no puede ocurrir porque no hay tarjeta anclada.
- **Causa:** el defecto desapareció al desaparecer el diseño, no al corregirse.
- **Impacto:** ninguno hoy; el riesgo es declarar V15 corregido cuando el diseño se sustituyó.
- **Corrección:** al reimplementar el anclaje (REG06), incluir prueba de colocación con el objetivo en el borde derecho/inferior.
- **Dependencias:** REG06.
- **Ticket:** `por asignar`.
- **Prueba/criterio:** captura con objetivo junto al borde y tarjeta completamente visible.
- **Cierre:** abierto (como criterio de la corrección de REG06).

### REG08 — Funcionalidad sólo por API
- **Gravedad / estado:** MEDIO · CONFIRMADO (con matiz)
- **SHA:** `0828edb`, `08a9697`
- **Original:** `dashboard/app.py` (Streamlit como interfaz y único punto de entrada).
- **Candidato:** `Makefile:45-47`, `linux-launcher.sh` (`exec "$PY" -m aigate.api`), `scripts/windows/{run,smoke-test}.ps1`, `src/aigate/dashboard/__main__.py` (alias de `api.__main__`).
- **Evidencia:** `batch-a-backend.md` §4; `test_application_services.py:161-166` fija el alias.
- **Comportamiento original:** la consola existía sin API HTTP. **Actual:** el único camino es `/api/v1` servido por FastAPI; toda la funcionalidad depende de la API.
- **Causa:** decisión de arquitectura de la PR (desacoplar frontend/backend).
- **Impacto:** si la API no se acepta, el frontend no arranca; es la dependencia estructural de todo el lote B.
- **Corrección:** tratar Q04 como capacidad nueva: auditar y aceptar primero el backend (§6), y sólo después el frontend.
- **Dependencias:** `0828edb`, `38a9b56`.
- **Ticket:** `por asignar` (ticket de backend/API).
- **Prueba/criterio:** contrato OpenAPI derivado del comportamiento real y pruebas de API verdes con revisión separada.
- **Cierre:** abierto.

### REG09 — E2E parcial
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `886a982`, `fd27e10`, `aedf3f3`
- **Original:** `scripts/tour_browser_check.py` (24 comprobaciones en Chromium real) y recorrido manual H.1.
- **Candidato:** `frontend/e2e/console.spec.ts` (7 recorridos), `frontend/playwright.config.ts` (`webServer` con `.venv`), `.github/workflows/tests.yml` (job `e2e`).
- **Evidencia:** `batch-c-infra.md` §1.2, §4; T01: `grep -c "^\s*test(" frontend/e2e/console.spec.ts` → **7**; el job falla en `Install frontend and browser` antes de ejecutar cualquier prueba.
- **Comportamiento original:** 24 comprobaciones en navegador real ejecutadas. **Actual:** 7 recorridos que nunca se ejecutaron en CI, uno con `expect([201,422]).toContain(status)` (acepta ambos resultados) y sin la aserción de «guardar una revisión» (F17).
- **Causa:** se sustituyó un verificador ejecutado por otro no ejecutado y se relajaron aserciones.
- **Impacto:** ninguna afirmación de paridad puede apoyarse en el e2e. Bloquea el cierre de fase.
- **Corrección:** separar `npm ci` del install de Chromium, arreglar `webServer`/`AIGATE_E2E_BASE_URL`, restaurar la aserción de revisión y hacer determinista la creación de regla.
- **Dependencias:** REG12, REG15, REG17.
- **Ticket:** `por asignar` (ticket de e2e/CI).
- **Prueba/criterio:** job `e2e` verde en CI con log adjunto al SHA.
- **Cierre:** abierto.

### REG10 — Pérdida de AppTest (consola real)
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `08a9697`
- **Original:** `tests/unit/test_dashboard_ui.py` (3 pruebas/9 aserciones), `test_dashboard_execution.py` (9 pruebas), `test_dashboard_tour.py` (12 defs / 14 ítems con la parametrización).
- **Candidato:** `frontend/tests/*` (19 ficheros, nivel MSW, `jsdom`, `css:false`) + el e2e que no se ejecuta.
- **Evidencia:** `batch-c-infra.md` §3.1–§3.4, reconciliado por módulo en §8.1: **11 ítems LOST** y 13 PARTIAL sobre 44 ítems del baseline inventariados.
- **Comportamiento original:** la app real se renderizaba en cada prueba (`AppTest`). **Actual:** sólo mocks o un e2e no ejecutado; INVARIANTS prohíbe declarar comportamiento real desde mocks.
- **Causa:** borrar los módulos junto con Streamlit en lugar de portarlos.
- **Impacto:** se pierde la medición de la consola real, del escapado de texto y de la procedencia `LAB_DEMO`.
- **Corrección:** restaurar los módulos y reimplementarlos contra la nueva pila antes de retirar Streamlit.
- **Dependencias:** REG01.
- **Ticket:** `por asignar` (ticket de pruebas).
- **Prueba/criterio:** los **11** ítems LOST de §8.1 vuelven a tener una aserción que falla si se rompen (los 13 PARTIAL, además, una aserción con la fuerza del original).
- **Cierre:** abierto.

### REG11 — Helper real no revalidado
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `0828edb`, `38a9b56`
- **Original:** `src/aigate/enforcement/**` + `client.{SudoTransport,PipeTransport,LocalTransport}` (sin cambios en la PR).
- **Candidato:** `src/aigate/api/routes/enforcement.py`, `application/facade.py`, `application/services/operations.py`; pruebas con dobles inyectados (`test_api_operations.py:37-44`).
- **Evidencia:** `batch-a-backend.md` §0 y §4 (dominio tocado por la PR: **0 ficheros**); el único endpoint de recuperación (`/operations/{id}/resolve`) es un stub.
- **Comportamiento original:** el helper real se ejercitaba desde la consola (`dashboard/rules.py` `net-resolve` → `cons.dispatch`). **Actual:** misma lógica de journal/cliente, sin evidencia nueva de helper real y sin endpoint funcional equivalente.
- **Causa:** la PR reutiliza el dominio sin revalidarlo y sustituye la consola sin prueba de extremo a extremo.
- **Impacto:** ninguna capacidad F27–F33 puede declararse validada por esta vía.
- **Corrección:** implementar `/resolve` (o eliminar el endpoint y su cliente) y exigir prueba ENFORCEMENT_REAL del ticket correspondiente.
- **Dependencias:** REG08.
- **Ticket:** `por asignar` (ticket de enforcement).
- **Prueba/criterio:** prueba con helper real (userns/sudo) y estado `unknown` sin reenvío.
- **Cierre:** abierto.

### REG12 — Artefacto íntegro ≠ vigente
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `67d3685`, `9fca40c`
- **Original:** no aplica (el baseline no tiene `dist`).
- **Candidato:** `frontend/dist/aigate-build.json`, `frontend/dist/assets/index-DnZBjbpf.js` (2 líneas de `built_at` en `9fca40c`).
- **Evidencia:** `batch-b-frontend.md` §6; `batch-c-infra.md` §4; T01: los **6** sha256 del manifiesto coinciden con los ficheros y no hay ficheros extra, y `git show 9fca40c` toca sólo 2 ficheros cambiando `built_at` `16:21:42Z → 16:25:03Z` sin tocar ningún asset.
- **Comportamiento original:** sin artefacto. **Actual:** el `dist` de `67d3685` ya contiene 7 entradas de nav mientras su fuente declara 2; `325c976`, `e3022a6` y `15cad9d` no recompilan; `9fca40c` «recompila» sólo el manifiesto.
- **Causa:** `check:bundle` valida hashes internos y `built_at` sale del reloj de la máquina, así que un artefacto no reconstruible pasa la comprobación.
- **Impacto:** el artefacto distribuido no corresponde a su fuente; cualquier verificación visual o de comportamiento hecha sobre el clon mide algo distinto del código.
- **Corrección:** reconstruir y commitear `dist` desde el árbol, derivar `built_at` de `SOURCE_DATE_EPOCH`, y hacer que CI reconstruya y compares hashes contra el `dist` commiteado.
- **Dependencias:** REG15 (el mismo artefacto no sobrevive a CRLF).
- **Ticket:** `por asignar` (ticket de build/artefacto).
- **Prueba/criterio:** `npm run build` reproducible (mismos hashes) en dos ejecuciones y diff vacío contra el `dist` commiteado.
- **Cierre:** abierto.

### REG13 — `PATH` no demuestra ausencia de Node
- **Gravedad / estado:** MEDIO · CONFIRMADO
- **SHA:** `fd27e10`
- **Original:** consola Streamlit servida por Python (sin Node).
- **Candidato:** job `Arranque real (ubuntu-latest)` (recorta `PATH` a `dirname(python):/usr/bin:/bin:…`) y `linux-launcher.sh` `require_frontend`.
- **Evidencia:** `batch-c-infra.md` §4, §5.
- **Comportamiento original:** n/a. **Actual:** el paso nunca afirma `command -v node` falla y ni siquiera llega a la aserción; la garantía real descansa en el `dist` versionado (que está desfasado, REG12).
- **Causa:** el paso verifica el entorno, no la propiedad.
- **Impacto:** no hay prueba de que el usuario final no necesite Node.
- **Corrección:** aserción explícita de ausencia de `node`/`npm` y arranque del servidor sirviendo los 6 ficheros del manifiesto.
- **Dependencias:** REG12.
- **Ticket:** `por asignar` (ticket de launchers/CI).
- **Prueba/criterio:** job que arranca la consola en un entorno sin Node y obtiene `GET /` + los 6 ficheros.
- **Cierre:** abierto.

### REG14 — Seguridad HTTP nueva: riesgo, no vulnerabilidad confirmada
- **Gravedad / estado:** MEDIO · CONFIRMADO (como riesgo)
- **SHA:** `0828edb`, `08a9697`
- **Original:** `.streamlit/config.toml` (loopback, XSRF, CORS, `allowedHosts`, `enableAgentApi=false`, `maxUploadSize=5`) y `docs/evidence/e8/web-security.txt`.
- **Candidato:** `src/aigate/api/security.py:85-174`, `api/app.py:27-33,95-113,152-155`, `api/frontend.py:129-135`; pruebas `tests/unit/test_api_system.py:96-237`.
- **Evidencia:** `batch-a-backend.md` §3.c.
- **Comportamiento original:** superficie declarada y evidenciada por E8. **Actual:** controles reales y probados en unitario (Host/Origin/CSRF/loopback/traversal/cabeceras/`/docs` 404), con riesgos abiertos: `allows_origin` acepta cualquier puerto local, cookie sin `Secure`, sin límite de cuerpo JSON, procesos fixture desde `POST /verification`, sin prueba de navegador real ni CORS.
- **Causa:** superficie nueva sin mapeo directiva-a-directiva contra la anterior.
- **Impacto:** no hay explotación demostrada; hay riesgo y una pérdida de trazabilidad con la evidencia E8.
- **Corrección:** mapear cada directiva de `.streamlit/config.toml` a un control equivalente con prueba, y añadir prueba de navegador real.
- **Dependencias:** REG01 (borrado del `.streamlit`), REG08.
- **Ticket:** `por asignar` (ticket de seguridad).
- **Prueba/criterio:** tabla directiva→control→prueba; sin directivas sin cubrir.
- **Cierre:** abierto.

### REG15 — Hashes de Windows (LF/CRLF)
- **Gravedad / estado:** ALTO · **síntoma CONFIRMADO** · **causa de bytes CONFIRMADA por reproducción** · **ajuste `core.autocrlf` POTENCIAL** (ningún log del runner lo muestra)
- **SHA:** `681eeb5`, `a9ccec5`, `6cd5047`, `67d3685`, `9fca40c`, `08a9697` (`.gitignore`)
- **Original:** n/a.
- **Candidato:** `frontend/dist/{index.html,assets/index-Cqill_qr.css,assets/index-DnZBjbpf.js}` vs `frontend/dist/aigate-build.json`; ausencia de `.gitattributes`.
- **Evidencia del síntoma:** `batch-c-infra.md` §4 — job `Arranque real (windows-latest)`, paso `Compiled artifact is present and coherent`: `3 problema(s) … sha256 distinto` en los tres ficheros **de texto**, con el valor «real» de cada uno, mientras los tres `.webp` coinciden. T01: `ls -a | grep -c gitattributes` → **0**.
- **Evidencia de la causa (reproducción, T01):** recalculando el sha256 del contenido del `dist` commiteado **con finales de línea convertidos LF→CRLF** se obtienen exactamente los tres hashes que el runner declaró «reales»:

  | Fichero | Manifiesto | Recomendado por T01 con LF (real en Linux) | Recomendado por T01 con CRLF | «Real» del runner Windows |
  |---|---|---|---|---|
  | `assets/index-Cqill_qr.css` | `fe1fbe99…` | `fe1fbe99…` (coincide) | `e09dcf05…` | `e09dcf05…` |
  | `assets/index-DnZBjbpf.js` | `346a10bd…` | `346a10bd…` (coincide) | `86fe890f…` | `86fe890f…` |
  | `index.html` | `97729aa9…` | `97729aa9…` (coincide) | `679b9be4…` | `679b9be4…` |

  Comando: `python3 -c` sobre `frontend/dist/**` en el worktree candidato, `hashlib.sha256(raw)` y `hashlib.sha256(raw.replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'))` comparados con `frontend/dist/aigate-build.json` y con los hashes del log. Tres coincidencias de 8 hex son prueba de la transformación.
- **Comportamiento original:** n/a. **Actual:** en un checkout Windows el artefacto versionado no satisface su propio manifiesto; los binarios sí.
- **Causa:** los ficheros de texto del artefacto llegan al checkout Windows con finales CRLF (conversión de EOL en checkout) y no hay `.gitattributes` que la impida. El **ajuste concreto** que la produce (`core.autocrlf=true` global del runner, o un `eol` heredado) no está en ningún log disponible: queda **POTENCIAL**.
- **Qué probaría el ajuste:** un log del job Windows con `git config --get core.autocrlf`, `git config --get core.eol` y `git ls-files --eol frontend/dist/index.html` (mostraría `w/crlf`), o el `od -c` del fichero del workspace. Con eso el ajuste pasaría de POTENCIAL a CONFIRMADO; **la causa de bytes ya está probada** y no depende de esos logs.
- **Impacto:** el launcher Windows no puede arrancar en un clon limpio (junto con REG16).
- **Corrección:** añadir `.gitattributes` (`frontend/dist/** -text` o `eol=lf` para `*.js`, `*.css`, `*.html`) y reconstruir `dist`.
- **Dependencias:** REG12.
- **Ticket:** `por asignar` (ticket de artefacto).
- **Prueba/criterio:** `check:bundle` verde en `windows-latest` con el mismo commit, y `git ls-files --eol` sin `w/crlf` en `frontend/dist/**`.
- **Cierre:** abierto.

### REG16 — Launcher Linux fallido
- **Gravedad / estado:** CRÍTICO · CONFIRMADO (causa nombrada desde el código)
- **SHA:** `08a9697`
- **Original:** `linux-launcher.sh` (347 líneas) con `streamlit` declarado en `requirements.txt`.
- **Candidato:** `linux-launcher.sh:133` (`env_is_complete()` → `"$PY" -c 'import joblib, numpy, pandas, sklearn, streamlit, yaml, aigate'`), `:179` (mensaje de error que exige `streamlit`), `:295-303` (`require_frontend`), y el mismo defecto en `windows-launcher.ps1:125,166,194`.
- **Evidencia:** `batch-c-infra.md` §4, §5; T01: `grep -n streamlit linux-launcher.sh windows-launcher.ps1` → 4 coincidencias (import + mensajes); `pyproject.toml` de `08a9697` ya no declara `streamlit`; el job `Start console without Node.js (Linux)` recibe 60 `curl: (7)`.
- **Comportamiento original:** el launcher arranca en clon limpio. **Actual:** `env_is_complete()` falla siempre tras un `pip install` limpio; el launcher muere antes de arrancar el servidor.
- **Causa:** hunk olvidado de `08a9697`: se retira `streamlit` de las dependencias y no del chequeo de entorno de ambos launchers.
- **Impacto:** F39/F40 inoperantes; contradice la promesa «un comando, sin Node, sin privilegios». Bloquea la fase.
- **Corrección:** sustituir el import por el conjunto real de runtime en ambos launchers y añadir una prueba que ejecute el chequeo de entorno contra los requisitos fijados.
- **Dependencias:** `08a9697` (retirada de `streamlit`); REG15 para Windows.
- **Ticket:** `por asignar` (ticket de launchers).
- **Prueba/criterio:** clon limpio + `bash linux-launcher.sh --no-demo` → `GET /api/v1/system/health` 200; ídem PowerShell en Windows con `-WhatIf` y ejecución real cuando esté acreditada.
- **Cierre:** abierto.

### REG17 — CI de frontend verde sin detectar lo visual
- **Gravedad / estado:** MEDIO · CONFIRMADO
- **SHA:** `681eeb5`, `fd27e10`
- **Original:** `docs/evidence/e8/*.webp` (21 capturas) + recorrido manual H.1.
- **Candidato:** `.github/workflows/tests.yml:94-116` (job `frontend`: `check:api`, `lint`, `typecheck`, `test`, `build`, `check:bundle`), `frontend/vite.config.ts:90-96` (`jsdom`, `css:false`).
- **Evidencia:** `batch-b-frontend.md` §9; `batch-c-infra.md` §4 (el job hace `build` **antes** de `check:bundle`).
- **Comportamiento original:** validación visual manual sobre capturas. **Actual:** ninguna aserción puede detectar geometría, textura, recorte ni el modal estático, y el artefacto se valida tras reconstruirlo.
- **Causa:** no existe Q06 (regresión visual) y la suite corre sin CSS.
- **Impacto:** el verde del frontend no acredita paridad visual.
- **Corrección:** ejecutar `check:bundle` antes de `build` y añadir comparación visual (Q06) o capturas fijas por vista.
- **Dependencias:** REG12.
- **Ticket:** `por asignar` (ticket de pruebas visuales).
- **Prueba/criterio:** diff de captura 1024×768 por vista contra `docs/evidence/e8/`.
- **Cierre:** abierto.

### REG18 — Mocks confundidos con real
- **Gravedad / estado:** MEDIO · **POTENCIAL** (backend: DESCARTADO; frontend: riesgo residual mitigado)
- **SHA:** `aedf3f3`, `67d3685`
- **Original:** `fixtures/{agent_probe.py,fixture_server.py}` con procedencia `LAB_DEMO` distinguida en la consola (`test_dashboard_execution.py::test_demo_source_renders_with_lab_chip`).
- **Candidato:** `frontend/src/mocks/**` (MSW), `components/feedback/MockBadge/MockBadge.tsx:22-36`, `main.tsx:41-47`, `vite.config.ts:37-67`.
- **Evidencia:** `batch-a-backend.md` §4 (dobles explícitos por constructor, ningún módulo de `src/` importa `frontend/src/mocks/**`); `batch-b-frontend.md` §7 (6 mecanismos dev-only, **0** rastro de `msw`/`setupWorker` en `dist/assets/*.js`).
- **Comportamiento original:** mocks explícitos y `LAB_DEMO` distinguido. **Actual:** el mock no puede llegar a producción por construcción, pero no hay ninguna prueba que lo garantice, y los handlers responden `enforcement/confirm` y `verification`; además `LAB_DEMO` (procedencia de datos) se confunde con «modo simulado».
- **Causa:** garantía por construcción sin aserción de regresión; `MockBadge` sustituye conceptualmente al chip `LAB_DEMO`.
- **Impacto:** cualquier captura hecha en `dev:mock` parece evidencia de enforcement; la procedencia `LAB_DEMO` se pierde en la consola.
- **Corrección:** aserción en `tests/bundle.test.ts` (el bundle no contiene `setupWorker`/`mockServiceWorker` y no existe `public/mockServiceWorker.js`) + regla: ninguna evidencia F27–F33 en modo simulado; reimplementar el chip `LAB_DEMO`.
- **Dependencias:** REG10.
- **Ticket:** `por asignar` (ticket de mocks/S05).
- **Prueba/criterio:** prueba de bundle verde y captura de una fuente `LAB_DEMO` con su chip.
- **Cierre:** abierto.

### REG19 — Funciones omitidas
- **Gravedad / estado:** MEDIO · CONFIRMADO
- **SHA:** `08a9697`, `fd27e10`
- **Original:** recorrido E2E manual + `tour_browser_check.py` (24 comprobaciones).
- **Candidato:** `frontend/tests/bundle.test.ts` (`describe.skipIf(!existsSync(dist))`), `tests/unit/test_dashboard_userns.py`/`test_enforcement_userns.py` (skip sin `unshare`+`nft`), e2e 0 ejecutado.
- **Evidencia:** `batch-c-infra.md` §7; `FINAL_REPORT.md` §10 («4 omitidos por diseño»).
- **Comportamiento original:** validaciones ejecutadas. **Actual:** pruebas omitidas que se cuentan como verdes.
- **Causa:** omisiones sin causa documentada por prueba.
- **Impacto:** el recuento de pruebas verdes no mide lo que dice medir.
- **Corrección:** cada `skip` con causa y ticket, y recuento separado de omitidas en el informe.
- **Dependencias:** REG09, REG17.
- **Ticket:** `por asignar` (ticket de pruebas).
- **Prueba/criterio:** informe que liste ejecutadas/omitidas por módulo y motivo.
- **Cierre:** abierto.

### REG20 — Agentes pisan contratos
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `0828edb`, `38a9b56`, `08a9697`
- **Original:** `dashboard/{services,verification}.py` válidos en `1f8e06b`; target `dashboard` de `Makefile`; `pyproject.toml` con `streamlit`.
- **Candidato:** `git show 0828edb:src/aigate/dashboard/services.py` (`IndentationError` l.52) y `…verification.py` (`SyntaxError` l.37); `Makefile` en `0828edb` apunta a `aigate.api` sin que `application.{config,facade}` existan; el target se renombra dos veces (`dashboard-streamlit` en `0828edb`, `dashboard-compat` en `08a9697`).
- **Evidencia:** `batch-a-backend.md` §4 (REG20) con `ast.parse` sobre `git show`; §3.a.
- **Comportamiento original:** el SHA era ejecutable. **Actual:** hay SHA intermedios que no importan ni arrancan, y contratos públicos renombrados sin nota.
- **Causa:** commits con mensaje que no cubre el diff y verificación por lotes, no por commit.
- **Impacto:** `git bisect` inútil en ese tramo; cualquier cherry-pick por commit arrastra un estado roto.
- **Corrección:** sólo hunks verificados (§6); cada incorporación con `make`/pruebas en su propio commit.
- **Dependencias:** REG01, REG16.
- **Ticket:** `por asignar` (coordinación).
- **Prueba/criterio:** cada commit incorporado deja el árbol importable y con la suite verde.
- **Cierre:** abierto.

### REG21 — Datos obsoletos
- **Gravedad / estado:** MEDIO · **POTENCIAL**
- **SHA:** `0828edb`, `6ee189f`, `08a9697`
- **Original:** `dashboard/state.py` (caché por huella, `f_time_<fingerprint>`), `docs/TOUR_COVERAGE.md` regenerable con `scripts/tour_matrix.py`.
- **Candidato:** `api/routes/traffic.py:184-207` (`/evidence` y `/replay` recalculan el MONITOR con `ref="head"` y `use_model=True`), `services/simulation.py:19-40`, `services/verification.py:283-289`, `services/revisions.py:41-90`.
- **Evidencia:** `batch-a-backend.md` §4 (REG21); `batch-c-infra.md` §6 (`TOUR_COVERAGE.md` sin generador).
- **Comportamiento original:** el operador veía la revisión seleccionada y los datos obsoletos se marcaban. **Actual:** el backend modela obsolescencia (`key`, `stale_reasons`, `is_current`, `correlate`), pero las pruebas de API no verifican que un `key` viejo se rechace y `/evidence` puede devolver evidencias de una revisión distinta a la que el operador está viendo.
- **Causa:** la obsolescencia se publica pero el cliente decide; no hay aserción de servidor.
- **Impacto:** riesgo de leer evidencias de otra revisión; la matriz de cobertura de tutoriales ya no es regenerable.
- **Corrección:** no forzar `use_model`/`manifest_agent` ni recalcular sin comprobar la `key` de sesión; añadir prueba de rechazo de `key` obsoleta; reintroducir el generador de cobertura.
- **Dependencias:** REG05, REG08.
- **Ticket:** `por asignar`.
- **Prueba/criterio:** prueba de API que envíe una `key` vieja y reciba conflicto.
- **Cierre:** abierto.

### REG22 — Cierre basado en declaraciones
- **Gravedad / estado:** ALTO · CONFIRMADO
- **SHA:** `08a9697`, `fd27e10`
- **Original:** n/a (proceso).
- **Candidato:** `docs/refactor/FINAL_REPORT.md` §1/§5/§7/§9/§10, `README.md` («Streamlit retirado **tras comprobar la paridad**»), mensaje de `08a9697` («equivalentes en React con paridad comprobada»).
- **Evidencia:** `batch-c-infra.md` §6; T01: `ruff` 16 errores, launchers rotos, 81/82 objetivos muertos, e2e nunca ejecutado.
- **Comportamiento original:** cierre por evidencia. **Actual:** cierre por afirmación en documentos y mensajes de commit.
- **Causa:** no hay puerta de aceptación que exija comando+salida en el SHA.
- **Impacto:** toda afirmación del PR sobre estado es no fiable; es la causa raíz de REG02.
- **Corrección:** aceptación = evidencia reproducible adjunta al SHA + revisión separada; ningún estado `migrada` sin comando y salida.
- **Dependencias:** REG01, REG02.
- **Ticket:** `por asignar` (coordinación).
- **Prueba/criterio:** revisión de los documentos contra los logs de CI y la ejecución local.
- **Cierre:** abierto.

## 6. Plan de reutilización por área

**Nada se importa en T01.** Las filas siguientes son instrucciones para el ticket propietario, que
ejecuta la incorporación y la somete a revisión independiente. Regla general: `git cherry-pick -x`
sólo cuando el commit sea atómico y no arrastre hunks rechazados; en caso contrario, extracción de
hunks nombrada; y reimplementación cuando la decisión sea `REIMPLEMENT`.

### 6.1 backend/api y application — REUSE_WITH_CORRECTIONS, sin commit atómico

- **Ninguno de `0828edb`/`38a9b56` es atómico por separado** (se necesitan mutuamente y
  `0828edb` deja dos módulos sin compilar). Recomendación: **un único commit reconstruido** por
  hunk-extract de la pareja, en el orden `38a9b56` → `0828edb`.
- **Incluir completos:** `src/aigate/api/**` (15), `src/aigate/application/**` (14),
  `tests/unit/test_api_{system,frontend,rules,operations}.py`,
  `tests/unit/test_application_services.py`, `tests/unit/test_architecture_boundaries.py`.
- **Incluir con corrección:** `pyproject.toml` (añadir `python-multipart==0.0.33`, requisito de
  `POST /sources/upload`), `requirements.txt`, `requirements-dev.txt`, `Makefile` (mantener el
  target histórico junto al nuevo).
- **Hunk-extract de `6ee189f`:** `src/aigate/api/routes/traffic.py` (+7/−1) +
  `tests/unit/test_api_operations.py` (+33). Los 2 ficheros de `frontend/src/api/` de ese commit
  van al lote frontend.
- **Excluir:** hunks de `0828edb` sobre `src/aigate/dashboard/{services,verification}.py`
  (sintaxis inválida) y `dashboard/_compat.py` (monkeypatch de `sys.modules`); los launchers y el
  workflow (otros lotes).
- **Correcciones obligatorias antes de reutilizar:** implementar `POST /operations/{id}/resolve`
  con `console.dispatch(op_id)` (mismo `request_id`) o eliminar endpoint y cliente; prueba de
  timeout ⇒ `unknown` sin reenvío; no forzar `use_model`/`manifest_agent` en `/traffic/evidence`
  ni `/replay` sin comprobar la `key`; sustituir las aserciones `{200,404}`/`{404,409,422}` de
  `test_api_operations.py:96-118` por el código concreto.

### 6.2 scripts/config — REUSE_APPROVED por hunks

- `aedf3f3`: **hunk-extract de 4 ficheros** (`scripts/userns_lab.py`, `scripts/demo_walkthrough.py`,
  `scripts/windows/run.ps1`, `scripts/windows/smoke-test.ps1`). Sus 12 ficheros de
  `frontend/**` (mocks MSW + Playwright) se enrutan al lote frontend.
- `requirements-dev.txt`: tomar completo.
- `requirements.txt`, `pyproject.toml`, `.gitignore`, `Makefile`: tomar con las correcciones de
  §6.1/§7 (no retirar `streamlit`; `!frontend/dist` sí, más `.gitattributes` nuevo).
- `scripts/{tour_browser_check,tour_matrix,extract_abrigo_assets,build_interactive_demo}.py`:
  **no borrar**; son las mediciones de referencia a reimplementar contra React.

### 6.3 launchers y CI — REUSE_WITH_CORRECTIONS / REIMPLEMENT

- `linux-launcher.sh` / `windows-launcher.ps1`: tomar los hunks de health-path, imports
  `aigate.application`, `is_our_console` y `exec … -m aigate.api`, **corrigiendo**
  `linux-launcher.sh:133` y `windows-launcher.ps1:125,166,194` para que no exijan `streamlit`.
- `.github/workflows/tests.yml`: **reimplementar** los jobs `e2e` y `launcher` (§8.2). Mantener la
  forma de `quality` y `frontend`, moviendo `check:bundle` antes de `build`.

### 6.4 frontend source — hunk-extract + reimplementación

| Origen | Decisión de incorporación |
|---|---|
| `681eeb5` (117 ficheros) | **No atómico.** Tomar `styles/**`, `assets/**`, `components/ui/**`, `api/**`, `app/**`, `lib/**`, `scripts/*.mjs`, `openapi/openapi.json`, `tsconfig.json`, `eslint.config.js`, `.prettierrc.json`, `frontend/index.html`, `frontend/.gitignore`. Regenerar `frontend/dist/**` (no tomarlo a ciegas). Reconstruir `layouts/MainLayout.tsx` (IA, REG04) y decidir `pages/system/SystemPage.tsx`. |
| `6cd5047` | El más cercano a atómico (solo `frontend/src`). Extraer antes el hunk de `presentCorrelation` con `'diverged'` y corregirlo a `reconciled|external|mismatch|plan_mismatch|none|unknown`. |
| `325c976` | Atómico respecto de `frontend/src`; quitar/reetiquetar las rutas `execution`/`verification`/`history` si se corrige REG04. |
| `a9ccec5` | Tomar `features/traffic/{api,types,hooks}`, `SourcePicker`, `MonitorPanel`, `EventDetail`, `ReplayControls`, `TrafficSummary` como base. **Extraer fuera** `DecisionsTable/**` y `pages/traffic/TrafficPage.tsx` para rehacerlos (12 columnas, filtros, paginación 25, tira de métricas). |
| `67d3685` | Tomar `mocks/**` + `MockBadge` + plugin de `vite.config.ts` + `import()` de `main.tsx`, **añadiendo** la aserción anti-MSW en `tests/bundle.test.ts` y el `grep -L` en CI. |
| `9fca40c` | **No incorporar como commit**: son las 10 líneas de IA que REG04 cuestiona. Reescribir la navegación con el mapa corregido. |
| `886a982` | Tomar con correcciones: restaurar «guardar una revisión» (F17), aserción determinista de creación de regla, `webServer` sobre un venv que CI cree, separar `npm ci` del install de Chromium. |
| `e3022a6` | Tomar `tours.json` **con corrección obligatoria** de los 92 `targets` + verificador de cobertura. |

**Reimplementar desde cero (no portar):** `TourOverlay.tsx` + `TourOverlay.module.css` (anclaje,
navegación por `step.view`, `await`/`interactive`, ayuda), `DecisionsTable` (12 columnas +
selección + paginación), la tira de 3 métricas de Tráfico, la cabecera/pie del marco común
(chips + `AIGATE · E8 · LABORATORIO LOCAL`) y la IA de navegación (2 páginas + 4 pestañas con
`?tab=`). Sin esto, V05/V07/V11/V13/V15 no pueden declararse paritarios.

**Dependencia que condiciona todo el lote:** ningún fichero de frontend es incorporable antes de
que `src/aigate/api/**` + `src/aigate/application/**` estén auditados y aceptados (§6.1), porque
el contrato `/api/v1` **no existe en `main`**.

### 6.5 tours — REUSE_WITH_CORRECTIONS parcial

Tomar de `15cad9d`: `engine.ts`, `storage.ts`, `content.ts`, `types.ts`, `registry.ts`,
`TourOverlay/body.tsx` (+ sus pruebas). **Excluir** `TourOverlay.tsx`, su CSS y su prueba (REG06).

### 6.6 tests — restaurar antes de sustituir

- **No importar** el borrado de `tests/unit/test_dashboard_{ui,tour,execution}.py`: son los **11
  ítems LOST** y 13 PARTIAL de §8.1 y la referencia para reimplementarlos.
- Tomar los renombres con corrección: `test_dashboard_operations.py → test_operations_behavior.py`
  (R098, limpio) y `test_dashboard_services.py → test_application_behavior.py` (R061) restaurando
  la semántica de `test_html_from_data_is_escaped` (alimentar datos hostiles por el renderizador
  real, backend y frontend).
- Tomar completos: `test_api_*.py` (4), `test_application_services.py`,
  `test_architecture_boundaries.py`, `tests/integration/test_demo_walkthrough.py`.
- `tests/unit/test_platform_windows.py`: renombrar la prueba mal nombrada.

### 6.7 dist — REUSE_WITH_CORRECTIONS (regenerar, no copiar)

Mantener `frontend/dist/**` versionado (decisión deliberada y documentada), pero **regenerarlo
desde el árbol** del commit que lo incorpore, añadir `.gitattributes` y un control de
correspondencia fuente↔artefacto en CI. No copiar el bundle actual: es el de `67d3685` (REG12).

### 6.8 docs — tomar cuatro, rechazar el resto

Tomar: `docs/FRONTEND_GUIDE.md`, los hunks de `README.md` (rutas de salud/tabla técnica),
`docs/{ARCHITECTURE,DEVELOPMENT}.md` (`53dcbc5`, con la coletilla de compatibilidad invertida),
`AGENTS.md` + `docs/agents/*`. No importar: `docs/refactor/**` (BASELINE/MIGRATION_MATRIX/
FINAL_REPORT), `docs/PROJECT_STATUS.md` (tabla), `docs/DASHBOARD.md`, `docs/TOURS.md`,
`docs/TOUR_COVERAGE.md`. `docs/DESIGN_SYSTEM.md` no necesita cambios.

## 7. Correcciones pendientes a los documentos de campaña

Detectadas por esta auditoría. **No se corrigen aquí** porque el ámbito de escritura de T01 es
exclusivamente este documento (una escritura por worktree, un solo fichero).

| # | Documento de campaña | Afirmación actual | Corrección necesaria | Evidencia | Ticket |
|---|---|---|---|---|---|
| C-01 | `docs/refactor/MIGRATION_MATRIX.md` fila **V14** | «No se ha encontrado componente de tooltip en el candidato» | **Falso**: `frontend/src/components/ui/Tooltip/{Tooltip.tsx,Tooltip.module.css,Tooltip.test.tsx}` existe desde `681eeb5` (verificado) y se usa en `MainLayout.tsx:167-183`. Fila V14 debe pasar a «existe, pendiente de paridad de posición/texto» | B §9; T01 `ls frontend/src/components/ui/Tooltip/` | `por asignar` (paridad visual) |
| C-02 | `MIGRATION_MATRIX.md` fila V04 | «Dos vistas reales; la PR #29 declara siete vistas en su último commit» | Debe registrar la decisión: la IA aprobada son 2 páginas + 4 pestañas con `?tab=`; las 7 rutas del candidato son `REIMPLEMENT` | B §5; §5 REG04 | `por asignar` (navegación) |
| C-03 | `MIGRATION_MATRIX.md` filas V05/V07/V11/V13/V15 | Estado indefinido | Deben declarar explícitamente lo ausente en el candidato: tira de 3 métricas (V07), chips de cabecera y pie (V05/V06), geometría 58/32 px (V11), `?tab=` (V13), anclaje del tutorial (V15) | B §4, §5, §8 | `por asignar` (paridad visual) |
| C-04 | `MIGRATION_MATRIX.md`/`BASELINE.md` | No mencionan que `.streamlit/config.toml` es evidencia de S02 | Añadir que el candidato **borra** esa superficie y que la sustitución (`api/security.py`) es una superficie distinta sin mapeo directiva a directiva | C §1.1; A §3.c; §5 REG14 | `por asignar` (seguridad) |
| C-05 | `docs/refactor/BASELINE.md` §6.5 | «10 tutoriales / 88 pasos / 87 ítems / 92 objetivos» | Correcto y verificado, pero debe añadirse que **82 pasos declaran `target`** y que en el candidato **81 no resuelven**; el número de objetivos no mide paridad | B §8; T01 `json.load(tours.json)` | `por asignar` (tours) |
| C-06 | `TEST_COVERAGE_MAPPING.md` (si lista módulos de test) | Inventario de pruebas | Debe reflejar los 3 módulos borrados y los **11 ítems LOST / 13 PARTIAL** de §8.1 (cifra computada, no los «15» del resumen del lote C), y que `frontend/tests/**` es nivel MOCK (no sustituye AppTest) | C §3; §8.1 | `por asignar` (pruebas) |
| C-07 | `VISUAL_PROTOCOL.md` | Protocolo visual | Debe incorporar la exigencia de `.gitattributes` y de artefacto reproducible antes de cualquier comparación visual, y la regla «ninguna captura en modo simulado para F27–F33» | B §6, §7; C §4 | `por asignar` (protocolo visual) |
| C-08 | `DECISIONS.md` | Registro de decisiones | Debe registrar: (a) se rechaza `docs/refactor/**` del PR como baseline competidora; (b) `dist` versionado sí, copiado no; (c) React frontend = capacidad nueva (Q03/Q04), no migración | §1, §6; A §3.a | `por asignar` (coordinación) |

## 8. Resumen de pérdida de pruebas y de CI

### 8.1 Pérdida de aserciones del baseline

Reconciliación módulo a módulo contra `batch-c-infra.md` §3.1–§3.4 (una fila por ítem del
baseline con su veredicto) y, donde el lote es ambiguo, contra el propio baseline:

```
git -C /home/kali/Development/wt/aigate-candidate show 1f8e06b:tests/unit/test_dashboard_ui.py        | grep -c '^def test_'   # 3
git -C … show 1f8e06b:tests/unit/test_dashboard_tour.py      | grep -n '^def test_|parametrize'      # 12 defs + 1 parametrize(3)
git -C … show 1f8e06b:tests/unit/test_dashboard_execution.py | grep -c '^def test_'                   # 9  (el lote C decía «10»)
git -C … show 1f8e06b:tests/unit/test_dashboard_services.py  | grep -c '^def test_'                   # 12
git -C … show 1f8e06b:tests/unit/test_dashboard_operations.py| grep -c '^def test_'                   # 8
```

| Módulo del baseline | Ítems | EQUIVALENT | PARTIAL | LOST | Filas en `batch-c-infra.md` |
|---|---|---|---|---|---|
| `tests/unit/test_dashboard_ui.py` (D, 3 defs / 9 aserciones) | 3 | 0 | 2 | **1** (hashes de textura registrados) | §3.1, 3 filas |
| `tests/unit/test_dashboard_tour.py` (D, 12 defs; 14 ítems con `parametrize("level", [1,2,3])`) | 12 | 1 (`ids` únicos) | 3 (`no_problems`, `inventory_covered`, `console_renders`) | **8** | §3.2, 12 filas |
| `tests/unit/test_dashboard_execution.py` (D, 9 defs) | 9 | 0 | 8 | **1** (`demo_source_renders_with_lab_chip`) | §3.3, 9 filas |
| `test_dashboard_services.py → test_application_behavior.py` (R061) | 12 | 11 | 0 | **1** (`test_html_from_data_is_escaped`) | §3.4 |
| `test_dashboard_operations.py → test_operations_behavior.py` (R098) | 8 | 8 | 0 | 0 | §3.4 |
| **Total computado** | **44** | **20** | **13** | **11** | 24 + 20 filas |

**Totales computados: 11 LOST · 13 PARTIAL · 20 EQUIVALENT sobre 44 ítems** (24 de módulos
borrados + 20 de renombrados).

Cómo se obtiene: 3+12+9+12+8 = 44 filas; 0+1+0+11+8 = 20 EQUIVALENT; 2+3+8+0+0 = 13 PARTIAL;
1+8+1+1+0 = **11 LOST**. Los **11 LOST** son: 8 propiedades del tutorial (niveles/secciones,
`MAX_STEPS`, `SAFE_CLICKS` seguros, serialización, validación de `covers`, validación de clic
inseguro, frescura de `TOUR_COVERAGE.md`, `section`/`summary` por tour), 1 propiedad de texturas
registradas, 1 de procedencia `LAB_DEMO` en consola y 1 de escapado de HTML (V12/S02).

Notas de reconciliación, porque el lote C no cuadra consigo mismo:

1. El lote C resume «EQUIVALENT 1 · PARTIAL 10 · LOST 14» sobre 25 ítems borrados y «Total LOST:
   15»; su **matriz por aserción** da 3+12+9 = **24** filas para los módulos borrados, con
   **1 EQUIVALENT · 13 PARTIAL · 10 LOST**. Se usa la matriz (evidencia primaria), no el resumen.
2. `test_dashboard_execution.py` tiene **9** `def test_`, no 10 (verificado con `git show`). El
   lote C decía «10 tests» en la cabecera y lista 9 filas.
3. `test_dashboard_tour.py` tiene 12 defs; la última es `parametrize("level", [1,2,3])`, es decir
   14 ítems ejecutables. El lote C la cuenta como una fila (`[1|2|3]` → niveles 1, 2 y 3): se contabiliza **una vez**
   (12 filas) para no inflar el total, y se anota aquí la diferencia.
4. `test_dashboard_execution.py::test_record_without_support_is_stale_not_verified` aparece como
   «PARTIAL / LOST» en el lote C: se cuenta **PARTIAL** (la aserción de `STALE` sobrevive en el
   dominio; se pierde el mensaje específico de consola).
5. `test_dashboard_tour.py::test_configuration_published_to_the_browser_is_serialisable` aparece
   como «LOST (mecanismo obsoleto) / EQUIVALENT (persistencia)»: se cuenta **LOST** (el mecanismo
   `st.iframe` desaparece y la persistencia la cubre `storage.test.ts`, que no mide esa
   propiedad).
6. `R061`: el lote C habla de «12 de 13 test functions», pero **ambos lados tienen 12
   `def test_`**: `git show 1f8e06b:tests/unit/test_dashboard_services.py | grep -c '^def test_'`
   → **12** y `grep -c '^def test_' tests/unit/test_application_behavior.py` (candidato) → **12**.
   La correspondencia es 1:1 salvo `test_html_from_data_is_escaped`
   (`tests/unit/test_dashboard_services.py:257`), sustituida por
   `tests/unit/test_application_behavior.py:263 test_the_presentation_layer_no_longer_escapes_html`,
   cuyo cuerpo es `assert not hasattr(Console, "html")` (neutralizada). Por tanto
   **11 EQUIVALENT + 1 LOST = 12 ítems**; no existe un ítem 13 ni un «bloque de escapado»
   adicional: el 13 del lote C era un recuento inflado (contaba el sustituto como ítem extra).

Detalle por aserción y sustituto: `batch-c-infra.md` §3.1–§3.4. Las cifras de este apartado son
las que usan REG10, C-06 y §6.6.

### 8.2 Veredicto de CI en el head auditado (`run 48105943322`, 6 jobs)

| Job | Resultado | Diagnóstico | ¿Defecto de producto? |
|---|---|---|---|
| `Frontend (lint, tipos, pruebas, contrato y artefacto)` | success | Reconstruye **antes** de `check:bundle`: no puede ver el `dist` commiteado (REG17) | No (cobertura insuficiente) |
| `Lint, format and tests (ubuntu-latest)` | failure | **16 errores genuinos de Ruff** — T01 los reprodujo: `ruff check src tests scripts fixtures` → `Found 16 errors` con `ruff 0.17.5`: 13× `E501` (12 líneas de `test_application_behavior.py` + `scripts/userns_lab.py:149`) y 3× `I001` | **Sí** |
| `Lint, format and tests (windows-latest)` | failure | mismos 16 errores (matriz) | **Sí** |
| `End-to-end en navegador real` | failure | **Único fallo de arnés**: `npx playwright install --with-deps chromium` → «Playwright does not support chromium on ubuntu26.04-x64»; `npm ci` sí funciona (446 paquetes). El paso mezcla `npm ci` y el install del navegador | No (arnés mal diseñado) |
| `Arranque real (ubuntu-latest)` | failure | `Start console without Node.js (Linux)`: 60 × `curl: (7)`; causa en código: `linux-launcher.sh:133` exige `streamlit`, retirado por el mismo commit (REG16) | **Sí (CRÍTICO)** |
| `Arranque real (windows-latest)` | failure | `Compiled artifact is present and coherent`: `3 problema(s) … sha256 distinto` en los 3 ficheros de texto; los `.webp` coinciden; no hay `.gitattributes` (REG15) | **Sí** |

Conclusión: **el CI previo no acredita equivalencia**; cinco de seis jobs fallan en el head y sólo
uno de los fallos es del arnés. Warnings de acciones Node20 no son fallos y no se computan aquí.

## 9. Reproducibilidad y recibo `candidate_inventory`

El recibo del ticket se ejecuta con:

```
python3 /home/kali/Development/.aigate-evidence/T01/candidate_inventory.py \
  --repo /home/kali/Development/wt/aigate-candidate \
  --audit /home/kali/Development/wt/aigate-impl/docs/refactor/REUSE_AUDIT.md
```

El script (biblioteca estándar) parsea §4, compara contra el worktree candidato y falla con lista
explícita si: falta o sobra un path, el estado no coincide, un commit de
`git rev-list origin/main..HEAD` no aparece en la tabla de §2 ni en la columna `commit` del
registro, los recuentos no son 20/331 o el HEAD no es el SHA auditado. Salida y códigos: ver
`report-T01.md` §2. Recuentos de este documento, todos reproducibles:
**331 paths = 15 backend/api + 27 application + 14 scripts/config + 2 launchers + 1 CI + 220
frontend source + 14 tours + 13 tests + 7 dist + 18 docs**; decisiones **203 / 90 / 24 / 9 / 5**.

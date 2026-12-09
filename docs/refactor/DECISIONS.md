# DECISIONS — registro de decisiones de la migración (ADR-lite)

> Registro **de la campaña de migración**, no del producto. El registro de producto sigue siendo
> `docs/DECISIONS.md` (`D-001`…`D-080`) y **no** se toca desde aquí. Para evitar colisión de
> identificadores, este documento usa `ADR-nn`.
>
> Contenido: solo decisiones **ya fijadas** por `INVARIANTS.md` o por el handoff del coordinador en
> T00, más las de proceso necesarias para que este índice sea utilizable. No se inventan decisiones
> de producto: lo que sigue abierto está en §2 como abierto.
>
> Estados: `FIRME` (no se reabre sin autorización del coordinador), `ABIERTA` (pendiente de
> decisión en un ticket posterior).

## 1. Decisiones firmes

### ADR-01 — La rama de trabajo nace de `origin/main` congelado

- **Contexto.** Existe una PR #29 abierta con 331 ficheros de delta y un árbol de usuario en esa rama.
- **Decisión.** La migración se desarrolla en la rama `refactor/react-controlled-migration`, creada
  desde `origin/main` en `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c`. No se parte de la rama de la PR.
- **Consecuencias.** El baseline es reproducible y la comparación es contra `main`, no contra una
  rama con historia ajena. Cualquier fragmento de la PR #29 debe volver a entrar como cambio
  revisado, no como merge.
- **Fuente.** `INVARIANTS.md` («Rama nueva desde main»); handoff T00; `BASELINE.md` §1. Estado: FIRME.

### ADR-02 — La PR #29 es solo fuente de candidatos

- **Contexto.** La PR #29 (`9fca40c1…`, rama `refactor/desacoplamiento-frontend-backend`) contiene un
  desacoplamiento y un frontend React ya escritos.
- **Decisión.** Se usa **únicamente** como fuente de commits/fragmentos revisables. Nunca es
  referencia visual ni funcional, nunca se fusiona completa, nunca se modifica.
- **Consecuencias.** `MIGRATION_MATRIX.md` cita sus rutas marcadas `[candidato]` como localización,
  no como comportamiento aceptado. La paridad se mide contra el baseline y contra
  `docs/demo/AIGate-e8-interactive.html`, no contra la PR.
- **Fuente.** `INVARIANTS.md`; handoff T00; `BASELINE.md` §2. Estado: FIRME.

### ADR-03 — El baseline es inmutable

- **Contexto.** Hay que medir paridad visual, funcional y de seguridad contra un punto fijo.
- **Decisión.** `/home/kali/Development/wt/aigate-baseline` es un checkout **detached** del SHA
  congelado, de solo lectura. No se modifica, no se reescribe, no se actualiza.
- **Consecuencias.** Las capturas y las pruebas de paridad son reproducibles en el tiempo. Toda
  corrección de defectos preexistentes se hace en la rama nueva y se demuestra contra el baseline,
  no editando el baseline.
- **Fuente.** `INVARIANTS.md` («Baseline inmutable»); handoff T00. Estado: FIRME.

### ADR-04 — Modo de escritura: un escritor por worktree y ámbito por ticket

- **Contexto.** Coexisten cuatro árboles (usuario, baseline, candidato, implementación) y varios
  workers.
- **Decisión.** Un solo escritor por worktree y en el tiempo. Cada ticket declara su ámbito de
  escritura; cualquier cambio fuera de él exige autorización registrada por el coordinador. El
  coordinador controla Git y las compuertas de ticket; un reviewer independiente inspecciona el diff
  y las evidencias.
- **Consecuencias.** T00 escribe **solo** `docs/refactor/**` en el worktree de implementación, más
  evidencias bajo `.aigate-evidence/T00` (fuera del repositorio). Sin push, sin merge, sin `--amend`.
- **Fuente.** `INVARIANTS.md` («Un escritor por worktree»); handoff T00. Estado: FIRME.

### ADR-05 — Streamlit sigue operativo hasta demostrar la sustitución

- **Contexto.** La consola real del baseline es Streamlit (`src/aigate/dashboard/**`), con 6 868
  líneas de Python más `aigate.css` (713 líneas) y `tour_runtime.js` (1 025 líneas).
- **Decisión.** Streamlit permanece operativo y probado mientras la sustitución React no esté
  demostrada por evidencia de navegador y de enforcement. La retirada de `src/aigate/dashboard/**`
  es el último paso, no el primero.
- **Consecuencias.** Durante la migración existen dos superficies; la de referencia sigue siendo
  Streamlit. La PR #29 elimina `dashboard/*` en su primer commit de desacoplamiento: ese orden **no**
  se adopta.
- **Fuente.** `INVARIANTS.md` («Streamlit permanece operativo hasta demostrar sustitución; retirada
  al final»); `BASELINE.md` §3, §6. Estado: FIRME.

### ADR-06 — Frontend y API en el mismo origen

- **Contexto.** El baseline sirve UI y datos desde un único proceso Streamlit en loopback.
- **Decisión.** El frontend React y la API se sirven desde el mismo origen. No se introduce un
  servidor de desarrollo ni un proxy como parte del modo de ejecución entregado.
- **Consecuencias.** Sin CORS entre UI y API; la política de seguridad HTTP se define una vez
  (`BASELINE.md` §7.3 como referencia de partida). El artefacto React se sirve estático.
- **Fuente.** `INVARIANTS.md` («Frontend/API mismo origen»). Estado: FIRME.

### ADR-07 — Sin infraestructura externa nueva

- **Contexto.** El baseline no tiene dependencias de runtime remotas: la consola escucha en loopback
  y sirve sus texturas localmente (`.streamlit/config.toml`, `gatherUsageStats = false`).
- **Decisión.** No se introduce infraestructura externa, MCP, servicios innecesarios ni dependencias
  remotas de runtime.
- **Consecuencias.** Nada de CDN para assets, ni telemetría, ni servicios gestionados. La build de
  React se sirve desde el propio artefacto.
- **Fuente.** `INVARIANTS.md`. Estado: FIRME.

### ADR-08 — Una sola lógica de negocio y un solo almacén de políticas

- **Contexto.** El baseline ya tiene una única integración con E5/E6/E7.1 en
  `dashboard/services.py` + `dashboard/operations.py`, y un único almacén `PolicyStore`.
- **Decisión.** La migración no duplica lógica: no habrá dos evaluadores de política, dos almacenes
  ni dos journals. `policy.*`, `enforcement.*`, `execution.*`, `features.*` y `models.*` son el
  núcleo; la UI consume.
- **Consecuencias.** `dashboard/services.py` se sustituye por una capa de aplicación, no por una
  copia paralela. La CLI (`python -m aigate.policy`) y la UI deben seguir compartiendo el mismo
  código (lo afirma `test_cli_matches_api_and_simulation_does_not_touch_the_store`).
- **Fuente.** `INVARIANTS.md` («una sola lógica de negocio y policy store»); `BASELINE.md` §5.
  Estado: FIRME.

### ADR-09 — Pila objetivo del frontend

- **Contexto.** El baseline no tiene frontend; el objetivo está fijado por las reglas comunes.
- **Decisión.** React + TypeScript estricto, Vite, Router, TanStack Query y CSS Modules; backend
  FastAPI/Pydantic/Uvicorn. El dominio se mantiene independiente de UI y transporte.
- **Consecuencias.** El baseline **no** declara FastAPI ni Pydantic (`BASELINE.md` §4): añadirlos es
  capacidad nueva y debe justificarse con su propio ticket, no como «equivalente» de algo existente.
- **Fuente.** `INVARIANTS.md`. Estado: FIRME (pila); la forma concreta de servir la API es `ABIERTA`
  (§2).

### ADR-10 — La referencia de diseño es la demo aprobada, no el prototipo externo

- **Contexto.** `docs/DESIGN_SYSTEM.md` cita como fuente estética un prototipo externo
  (`AIGate-Abrigo-v3.html`) que no está en el repositorio.
- **Decisión.** La referencia visual y funcional es `docs/demo/AIGate-e8-interactive.html` más
  `docs/evidence/e8/`. Se preservan diseño, geometría, flujos, textos, estados y garantías, no solo
  colores. Se conservan las evoluciones legítimas posteriores a E8.
- **Consecuencias.** Las capturas de paridad se comparan contra esos activos con condiciones fijas
  (fuentes, DPR, zoom, datos, animaciones) y tolerancias estrictas; las máscaras solo cubren lo
  dinámico. Los derechos de las texturas siguen sin confirmar (D-059): uso local, no redistribución.
- **Transferencia (T17/T18).** La demo interactiva se retiró con la consola heredada; la autoridad
  de diseño pasan a ser las capturas **congeladas** de `T00/visual` (tomadas del baseline ejecutable),
  `docs/evidence/e8/` y `docs/DESIGN_SYSTEM.md`. La retirada y su equivalente superviviente están
  registrados en `DEFERRED.md` y en `FINAL_REPORT.md` §16; el protocolo de captura
  (`VISUAL_PROTOCOL.md`) ya no invoca el motor retirado.
- **Fuente.** `INVARIANTS.md` («Fuente de verdad»); `BASELINE.md` §9. Estado: FIRME.

### ADR-11 — La autoridad es el backend/helper

- **Contexto.** El baseline tiene una frontera privilegiada explícita (`enforcement/helper.py`,
  `SudoTransport`/`PipeTransport`, token `{epoch,generation,revision,digest}`).
- **Decisión.** Backend y helper son la autoridad. La UI no decide comandos, ejecutables, argumentos
  privilegiados, rutas, namespaces, destinos de sonda ni procesos. Sin mutaciones privilegiadas en
  lecturas ni montajes. Sin reenvíos automáticos con otro `request_id` ante resultado desconocido.
- **Consecuencias.** Un endpoint nuevo nunca puede ampliar la superficie privilegiada; toda lectura
  privilegiada sigue siendo explícita y a petición (`ap_status`). La deduplicación y la
  reconciliación se mantienen en el helper, no en la UI.
- **Fuente.** `INVARIANTS.md`; `docs/DASHBOARD.md` §6.3, §8; `docs/POLICY.md` §10. Estado: FIRME.

### ADR-12 — Linux y Windows se preservan; el usuario final no usa Node ni privilegios

- **Contexto.** El SHA congelado incluye portabilidad Windows (`platform/`, `wfp.py`, `winpipe.py`,
  `scripts/windows/*.ps1`), aunque lo privilegiado de Windows está sin acreditar.
- **Decisión.** Se preserva el comportamiento en ambas plataformas, los datos y los launchers de un
  comando, **sin** Node/npm ni privilegios para el usuario final. No se declara plataforma ni
  enforcement real validados por mocks o por compilación.
- **Consecuencias.** La build de React es de desarrollo, no de ejecución. La validación Linux y
  Windows se reporta por separado. Todo lo privilegiado de Windows permanece `UNVERIFIED` hasta
  evidencia en Windows real (`WINDOWS_HANDOFF.md` §6).
- **Fuente.** `INVARIANTS.md`; `BASELINE.md` §3.2, §8. Estado: FIRME.

### ADR-13 — No se debilitan pruebas ni expectativas

- **Contexto.** La PR #29 renombra y elimina módulos de test del baseline
  (`test_dashboard_{services→application_behavior}`, `test_dashboard_operations→test_operations_behavior`,
  y elimina `test_dashboard_{ui,tour,execution}.py`).
- **Decisión.** No se quitan ni debilitan tests, ni se cambian expectativas para encubrir regresiones.
  Las pruebas tecnológicas originales se sustituyen solo con equivalencia de aserciones aplicables.
  Ninguna omisión sin causa documentada. Los controles de aceptación no se tocan para aprobar código.
- **Consecuencias.** Cada renombrado debe justificar, por aserción, dónde vive ahora. Las filas Q07 y
  Q02 de `MIGRATION_MATRIX.md` quedan explícitamente señaladas como riesgo.
- **Fuente.** `INVARIANTS.md`; `MIGRATION_MATRIX.md` Q02/Q07. Estado: FIRME.

### ADR-14 — La aceptación es evidencia reproducible por SHA, con estados separados

- **Contexto.** El repositorio tiene historial de declarar cierres sin evidencia del SHA entregado.
- **Decisión.** Aceptación = evidencia reproducible asociada al SHA, pruebas reales y revisión
  independiente. No se acepta texto, número de tests ni código escrito. Los estados de validación se
  registran separados: unitario, mock, integración, navegador, paridad, enforcement real y plataforma.
  Hallazgos críticos y altos bloquean el trabajo dependiente y el cierre.
- **Consecuencias.** `MIGRATION_MATRIX.md` no agrega un porcentaje de paridad: cada fila tiene su
  tipo de verificación. Las validaciones externas pendientes siguen `BLOCKED`, nunca «aprobadas».
- **Fuente.** `INVARIANTS.md`. Estado: FIRME.

### ADR-15 — Este registro y la matriz viven en `docs/refactor/` y son documentos vivos

- **Contexto.** T00 exige documentos iniciales medibles antes de cualquier cambio de producto.
- **Decisión.** `docs/refactor/{BASELINE,MIGRATION_MATRIX,DECISIONS,TEST_COVERAGE_MAPPING}.md` son
  documentos vivos. `MIGRATION_MATRIX.md` usa los IDs de `reference/parity.md` como eje y **no
  elimina filas**; añade descubrimientos con prefijo `X`. Las atribuciones de ticket quedan
  `por asignar` hasta que un ticket las reclame.
- **Consecuencias.** Cada ticket que cierre una capacidad actualiza su fila (estado + evidencia). Un
  documento que contradiga el código se corrige contra el código, no al revés.
- **Fuente.** Ticket T00; `reference/parity.md`. Estado: FIRME.

## 2. Abiertas (no decididas aquí)

| # | Pregunta abierta | Quién decide | Qué la desbloquea |
|---|---|---|---|
| A-01 | Forma exacta de servir la API (proceso propio en el mismo origen vs. montaje de estáticos) y su contrato OpenAPI | ticket de backend/API | inventario de endpoints derivado del comportamiento real, no de la PR #29 |
| A-02 | Estrategia de retirada de `src/aigate/dashboard/**` y del tour `st.iframe`/`st-key-*` | ticket de retirada | sustitución demostrada (ADR-05) y equivalencia de los 88 pasos del tour |
| A-03 | Cómo se valida Windows real (host, cuenta, alcance) | coordinador + usuario | decisión de alcance; hoy todo lo privilegiado es `UNVERIFIED` |
| A-04 | Derechos de distribución de `static/{cloth,rose,metric-cloth}.webp` (D-059) | usuario/propietario | confirmación de derechos; hasta entonces uso local |
| A-05 | Qué módulos de test se conservan, renombran o sustituyen, aserción por aserción | ticket de calidad (Q02/Q07) | equivalencia documentada (ADR-13) |
| A-06 | Umbrales de tolerancia visual y conjunto de máscaras dinámicas | ticket de paridad visual (Q06) | condiciones fijas de captura y línea base aprobada |
| A-07 | Alcance de la validación con un cliente de IA real dentro del perímetro | usuario | decisión de egreso (`PROJECT_STATUS.md` §5 #20) |

## ADR-09 — La consola heredada se retira y `aigate.dashboard` desaparece

- **Contexto.** T16 acreditó la paridad con ejecución real (matriz 68 VALIDATED / 4 IMPLEMENTED /
  4 BLOCKED, CI de 8 jobs verde en `9326c76`, E2E con Chromium real). La directiva de aceleración
  (§3, T17) autoriza la retirada tras T16 y aplaza las demostraciones artificiales de
  mantenibilidad cuando las fronteras ya están cubiertas por pruebas.
- **Decisión.**
  1. La ejecución ordinaria (`bash linux-launcher.sh`, `pwsh -File windows-launcher.ps1`,
     `make up`, `make dashboard`, `python -m aigate.api`) arranca **un solo servidor**: API
     versionada + SPA compilada, mismo origen y puerto. `make dashboard-lab` sigue apuntando al
     laboratorio userns (`scripts/e8_userns_lab.py serve`), que ahora sirve también el servidor
     único dentro del namespace.
  2. El paquete `aigate.dashboard` (adaptadores `services`/`operations`/`verification`, `_compat`,
     `__main__`) **se elimina**. Sus consumidores importan los casos de uso de
     `aigate.application` directamente; el reenvío de escrituras (`install_forwarding`) se retira
     con él, y las pruebas que lo usaban parchean el módulo dueño real
     (`aigate.application.services.execution`, `aigate.application.facade`).
  3. `python -m aigate.dashboard` **deja de existir** (ya no hay módulo) y `make dashboard-compat`
     se conserva como **error explícito** con el sustituto: exit 2 y mensaje que señala
     `make dashboard` / `make up`. Nada rompe en silencio.
  4. La superficie pública de los casos de uso es `aigate.application.services`
     (`services/__init__.py` re-exporta símbolos de sus propios módulos; no importa `facade`,
     para no crear ciclo).
- **Consecuencias.** Una sola interfaz y una sola puerta a la API; `application/**` sigue sin
  conocer FastAPI/Starlette/Uvicorn ni `aigate.api`; el cliente llega al servidor solo por
  `frontend/src/api`. Las pruebas que medían el HTML o el motor de la consola heredada se sustituyen
  por su equivalente React/Chromium o se retiran con la justificación de su fila en
  `TEST_COVERAGE_MAPPING.md` §13.
- **Riesgo residual.** Los documentos del baseline (este registro de la migración, las capturas
  congeladas y las notas de diseño/entrega de E8) siguen nombrando la consola retirada como
  historia: nombrar lo retirado es su propósito. Ninguna orden ejecutable de la consola retirada
  queda en documentación viva, launchers, dependencias, configuración ni código (gate
  `no_streamlit`).
- **Fuente.** Directiva §3 (T17), ticket T17, `INVARIANTS.md` (retirada tras acreditar sustitución),
  `DEFERRED.md`.

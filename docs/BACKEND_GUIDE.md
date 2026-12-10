# GUÍA DEL BACKEND — el servidor único de AIGate

> Documento de trabajo para quien cambia el backend. Describe **lo que hay hoy** en `src/aigate`:
> dónde vive cada decisión, qué frontera no se puede cruzar, qué prueba lo cubre y qué códigos de
> salida tiene el arranque. No es una promesa de diseño: es el mapa del código.
>
> Contexto y estado: [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`refactor/FINAL_REPORT.md`](refactor/FINAL_REPORT.md).
> Servidor y contrato: `python -m aigate.api` sirve `/api/v1/**` **y** la SPA compilada desde
> `frontend/dist/`, mismo origen y puerto (`127.0.0.1:8501` por defecto), como usuario ordinario.

## 1. Mapa de capas

```text
navegador
   │  HTTP (mismo origen)
   ▼
src/aigate/api/            transporte y presentación: rutas, esquemas, seguridad, errores, SPA
   │  llama a casos de uso (Console) — nunca al revés
   ▼
src/aigate/application/    casos de uso, configuración del servidor, capacidades
   │  dominio + costura de plataforma
   ▼
src/aigate/{policy,features,models}   reglas, motor, eventos, almacén, dataset, modelo
src/aigate/{enforcement,execution,capture,platform}   infraestructura y plataforma
```

| Capa | Qué decide | Qué **no** puede hacer |
|---|---|---|
| `aigate.api` | forma HTTP, códigos, esquemas, cabeceras, servido del artefacto | no contiene reglas de negocio ni escribe el almacén ni el journal |
| `aigate.application` | precondiciones, autoridad sobre el almacén, idempotencia, composición | no importa `fastapi`, `starlette`, `uvicorn`, `pydantic` ni `aigate.api` |
| `aigate.policy` / `features` / `models` | dominio puro: validación, evaluación, persistencia, dataset, puntuación | no conoce la interfaz ni el servidor |
| `aigate.enforcement` / `execution` / `capture` / `platform` | kernel, privilegios, transporte al helper, identidad, captura | no importa la interfaz |

La composición es **una sola costura**: `create_app()` (`api/app.py`) construye
`application.facade.Console(cfg, transport)`; todo entra por constructor. Ninguna ruta instancia
servicios ni lee variables de entorno: la configuración vive en `application/config.py`.

## 2. Fronteras prohibidas (y la prueba que las sostiene)

| Frontera | Regla | Prueba |
|---|---|---|
| `application/**` sin frameworks de interfaz | nada de `fastapi`, `starlette`, `uvicorn`, `pydantic`, ni `aigate.api` | `tests/unit/test_application_boundaries.py`, `tests/unit/test_architecture_dependencies.py` |
| Dirección de dependencias y ciclos | `api → application → dominio`; sin ciclos de import | `tests/unit/test_application_boundaries.py` |
| Los routers no deciden | la ruta solo traduce HTTP ↔ caso de uso; validación de dominio, versión esperada y conflictos los decide el servicio | `tests/unit/test_application_rules.py`, `tests/unit/test_api_rules.py` |
| Nada fuera de `application` escribe el almacén | el borrador y las revisiones solo se publican por `application.services.rules` (que usa `policy.store.PolicyStore`) | `tests/unit/test_application_rules.py`, `tests/unit/test_policy_store.py` |
| El journal es la única fuente del estado de una operación | el estado de una operación de red sale de disco (`var/console/`), nunca de un botón deshabilitado ni de una vista repetida | `tests/unit/test_application_journal.py`, `tests/unit/test_application_operations.py` |
| El cliente no elige rutas del sistema | la fuente de tráfico se identifica por el id que publica `GET /sources`; el servidor lo revalida | `tests/unit/test_application_traffic.py`, `tests/unit/test_architecture_dependencies.py` |
| Contrato versionado | la API real y `api/openapi-v1.json` no pueden divergir | `tests/unit/test_api_contract_snapshot.py`, `tests/unit/test_api_contract.py` |
| Distribución | un servidor, mismo origen y puerto, salud en `/api/v1`, Node fuera del arranque | `tests/unit/test_distribution_bundle.py` |

## 3. «Quiero cambiar X → archivo Y»

Rutas relativas a la raíz del repositorio. La columna *Prueba* nombra el módulo real que falla si
el cambio rompe el comportamiento.

| Quiero cambiar… | Archivo | Prueba que lo cubre |
|---|---|---|
| un caso de uso (qué hace una operación) | `src/aigate/application/services/<responsabilidad>.py` (`rules`, `traffic`, `simulation`, `operations`, `verification`, `revisions`, `sources`, `execution`) | `tests/unit/test_application_rules.py`, `…_traffic.py`, `…_simulation.py`, `…_operations.py`, `…_verification.py`, `…_execution_view.py` |
| la superficie que consume la interfaz | `src/aigate/application/facade.py` (`Console`) y `src/aigate/application/services/__init__.py` | `tests/unit/test_application_facade.py`, `tests/unit/test_application_seam.py` |
| un endpoint nuevo o su forma | `src/aigate/api/routes/{traffic,rules,enforcement,system}.py` + `src/aigate/api/schemas/{rules,system}.py` | `tests/unit/test_api_traffic.py`, `test_api_rules.py`, `test_api_enforcement.py`, `test_api_system.py` |
| el contrato publicado (OpenAPI) | `src/aigate/api/contract.py` y, tras revisar el diff, `src/aigate/api/openapi-v1.json` (`python -m aigate.api.contract --update`) | `tests/unit/test_api_contract_snapshot.py`, `tests/unit/test_api_contract.py` |
| la validación de un campo de regla | `src/aigate/policy/rules.py` (constantes, normalización, `Issue`) | `tests/unit/test_policy_engine.py`, `tests/unit/test_application_rules.py` |
| la precedencia y la evaluación MONITOR | `src/aigate/policy/engine.py` (+ `src/aigate/policy/api.py` como entrada de CLI/consola) | `tests/unit/test_policy_engine.py`, `tests/unit/test_policy_ml_events.py` |
| la simulación entre revisiones (SIMULATE) | `src/aigate/application/services/simulation.py` + `policy/engine.py` | `tests/unit/test_application_simulation.py`, `tests/unit/test_api_simulation.py` |
| el plan de traducibilidad (qué se puede instalar) | `src/aigate/enforcement/nft.py` (planificador compartido) | `tests/unit/test_enforcement_nft.py`, `tests/unit/test_policy_engine.py` |
| la persistencia del borrador y de las revisiones | `src/aigate/policy/store.py` (`state.json`, `revisions/rNNNN.json`, bloqueo) | `tests/unit/test_policy_store.py`, `tests/unit/test_application_rules.py` |
| el journal de operaciones (confirmaciones, operaciones, evidencias) | `src/aigate/application/services/operations.py` (`Journal`, raíz `AIGATE_CONSOLE_DIR` → `var/console/`) | `tests/unit/test_application_journal.py`, `tests/unit/test_application_operations.py` |
| la preparación y la confirmación de APPLY | `Console.prepare`/`confirm`/`dispatch` en `src/aigate/application/facade.py` + `routes/enforcement.py` | `tests/unit/test_application_operations.py`, `tests/unit/test_api_enforcement.py` |
| la correlación con la revisión efectiva | `src/aigate/application/services/revisions.py` | `tests/unit/test_application_facade.py`, `tests/unit/test_application_verification.py` |
| el enforcement nftables (script, verificación, digest) | `src/aigate/enforcement/engine_nft.py` (`nft -c -f -` antes de aplicar) y `src/aigate/enforcement/nft.py` | `tests/unit/test_enforcement_nft.py`, `tests/unit/test_enforcement_userns.py` |
| el enforcement WFP (Windows) | `src/aigate/enforcement/wfp.py` | `tests/unit/test_enforcement_wfp.py`, `tests/unit/test_enforcement_engine.py` |
| el contrato cliente ↔ helper y su transporte | `src/aigate/enforcement/client.py`, `helper.py`, `winhelper.py`, `winpipe.py` | `tests/unit/test_enforcement_contract.py`, `tests/unit/test_enforcement_winhelper.py` |
| la verificación independiente de un bloqueo | `src/aigate/application/services/verification.py` (+ sondas de `src/aigate/enforcement/demo.py`, fixture `fixtures/agent_probe.py`) | `tests/unit/test_application_verification.py`, `tests/unit/test_dashboard_userns.py` |
| la compatibilidad de datos (manifiestos v1 → v2) | `src/aigate/capture/manifest.py`, `src/aigate/capture/migrate.py`, esquemas `manifest-v1.schema.json`/`manifest-v2.schema.json` | `tests/unit/test_manifest.py`, `tests/unit/test_manifest_v2.py` |
| las capacidades de plataforma | `src/aigate/application/capabilities.py`, `src/aigate/platform/`, `src/aigate/application/config.py` | `tests/unit/test_api_system.py`, `tests/unit/test_platform_windows.py` |
| la seguridad HTTP (Host, Origin, CSRF, sesión, cabeceras) | `src/aigate/api/security.py` | `tests/unit/test_api_security.py` |
| los errores y su vocabulario | `src/aigate/api/errors.py` (código estable, `fields`) y `src/aigate/api/domain_errors.py` (traducción por tipo y `code`) | `tests/unit/test_api_errors.py`, `tests/unit/test_api_contract.py` |
| la redacción de secretos y rutas en mensajes | `src/aigate/api/redaction.py` (filtro de fuga) + las tablas curadas de `domain_errors.py` | `tests/unit/test_api_errors.py` |
| el servido del artefacto y la salud | `src/aigate/api/frontend.py`, `src/aigate/api/app.py`, `src/aigate/api/__main__.py` | `tests/unit/test_api_frontend.py`, `tests/unit/test_distribution_bundle.py` |
| los arranques y las CLI | `src/aigate/api/__main__.py`, `src/aigate/policy/__main__.py`, `src/aigate/execution/__main__.py`, `scripts/linux-launcher.sh`, `windows-launcher.ps1` | `tests/unit/test_distribution_bundle.py`, `tests/unit/test_platform_windows.py`, `tests/integration/test_demo_walkthrough.py` |
| la frontera entre capas | ninguna: la regla es de arquitectura | `tests/unit/test_application_boundaries.py`, `tests/unit/test_architecture_dependencies.py` |

Verificación global: `make check` (`ruff check` + `ruff format --check` + `pytest`). El arnés de la
consola con kernel real, sin sudo: `make dashboard-lab` / `tests/unit/test_dashboard_userns.py`.

## 4. Arranque y códigos de salida

Un solo comando de producto: `sudo ./linux-aigate.sh up --user NOMBRE`, que coordina copia
protegida, dependencias, artefacto, helper, laboratorio y consola (`docs/OPERATIONS.md`). Para
desarrollo, `make up` = `bash scripts/linux-launcher.sh` (crea `.venv`, instala, siembra el demo y arranca).
El servidor solo, ya con el artefacto construido: `make dashboard`
(`python -m aigate.api [--port N] [--address …] [--frontend-dist …]`).

`python -m aigate.api` inspecciona el artefacto **antes** de escuchar (`inspect_bundle`):
recalcula hashes y compara con `frontend/dist/aigate-build.json`. Los mismos códigos valen para el
diagnóstico sin arrancar nada (`make bundle-check`, o `.venv/bin/python -m aigate.api --check-bundle`;
solo lee ficheros y no depende de la elevación).

| Código | Significado |
|---|---|
| `0` | artefacto íntegro y vigente (con `--check-bundle`) o servidor terminado por señal |
| `2` | dirección no loopback, puerto fuera de `1024-65535`, o proceso elevado fuera de un sandbox autorizado: el servidor no arranca |
| `3` | artefacto **ausente** (`--check-bundle`). Sin `--check-bundle` el proceso arranca **solo la API**, avisa por `stderr` y las rutas de la consola contestan `503 frontend_missing`; el launcher es quien se niega a arrancar sin consola |
| `4` | artefacto **incoherente** (hashes, formato o `api_version` que no cuadran): no se sirve; recuperación `make bundle` o la versión empaquetada |
| `5` | artefacto **obsoleto** (una fuente del frontend es más nueva): se sirve, avisando por `stderr` |
| `6` | el puerto ya tiene un listener: no se toca a nadie, se explica y se sugiere `--port N+1` |

Otros códigos de las CLI del producto: `python -m aigate.api.contract` devuelve `1` si la
instantánea OpenAPI deriva; `python -m aigate.execution verify` devuelve `0` acreditado, `1` no
acreditado, `2` falta el registro y `3` entorno sin soporte.

## 5. Superficie HTTP (v1)

| Familia | Rutas | Responsabilidad |
|---|---|---|
| Sistema | `GET /api/v1/system/health`, `/system/capabilities`, `/session` | salud (incluye `instance_id`), capacidades normalizadas, cookie de sesión |
| Tráfico | `GET /sources`, `POST /sources/upload`, `POST /traffic/monitor`, `POST /simulation`, `GET /traffic/evidence`, `/traffic/replay` | fuentes declaradas por el servidor, MONITOR, simulación y lecturas derivadas con control de obsolescencia |
| Reglas | `GET /rules/schema`, `/rules/draft`, `POST /rules`, `PUT|DELETE /rules/{id}`, `POST /rules/{id}/enabled`, `/rules/validate`, `/rules/import` | borrador: alta, edición, validación por campo |
| Revisiones | `GET /revisions`, `/revisions/diff`, `/revisions/{id}`, `POST /revisions`, `POST /revisions/{id}/restore` | publicar, comparar y restaurar; exige `expected_head` |
| Enforcement | `GET /enforcement/status`, `POST /enforcement/status/refresh`, `POST /enforcement/prepare`, `POST /enforcement/confirm`, `GET /confirmations/{id}`, `GET /operations`, `/operations/recoveries`, `/operations/{id}`, `POST /operations/{id}/resolve`, `GET /execution/status`, `GET /verification/evidence`, `POST /verification` | preparar/confirmar una aplicación, journal, resolución idempotente, evidencia de verificación |

Consulta ≠ mutación: leer estado, salud o capacidades no reconcilia nada ni habla con el helper; el
refresco es siempre un `POST` explícito. Toda mutación pasa por la guarda de admisión de
`api/security.py` (Host local, `Origin` local, token CSRF ligado a la sesión).

## 6. Configuración del servidor (solo entorno, nunca el navegador)

| Variable | Efecto |
|---|---|
| `AIGATE_CONSOLE_DIR` | raíz del journal y del estado de la consola (por defecto `var/console/`, `0700`) |
| `AIGATE_ENFORCER_TRANSPORT` (`AIGATE_TRANSPORT`) | `sudo`, `userns-lab` o `pipe` |
| `AIGATE_ENFORCER_LAB_CONFIG` | configuración del laboratorio userns; obligatoria con `userns-lab` |
| `AIGATE_LAB_RUN_DIR` | directorio de ejecución del laboratorio |
| `AIGATE_EXECUTION_RECORD` | registro de identidad de ejecución que lee la vista Tráfico |
| `AIGATE_POLICY_STORE` | raíz del almacén de políticas (por defecto `var/policy/`) |

## 7. Límites: lo que **no** está acreditado

| Área | Estado |
|---|---|
| Helper root instalado por `root` y frontera `sudo`/`sudoers` | implementado, **no acreditado** con el helper instalado por root; el laboratorio userns sin sudo sí está acreditado (20 comprobaciones) |
| Windows / WFP por Named Pipe | implementado y con suite en el runner de Windows, **no acreditado funcionalmente** (se escribe desde Linux y se ejercita con dobles) |
| `systemd-run` real (identidad de ejecución) | **pendiente**; la identidad por cgroups v2 está acreditada en el laboratorio userns |

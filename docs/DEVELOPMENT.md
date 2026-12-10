# DEVELOPMENT — trabajar en AIGate

> Guía real del entorno de desarrollo: requisitos, comandos que existen, cómo construir y
> verificar el artefacto, el arnés E2E, la advertencia de este montaje y las convenciones de
> commit. Arquitectura y capas: `docs/ARCHITECTURE.md`. Contrato HTTP: `docs/API_CONTRACT.md`.
> Relevo de la migración: `docs/refactor/HANDOFF.md`.

## 1. Requisitos

| Herramienta | Versión / condición | Para qué |
|---|---|---|
| Python | ≥ 3.14 (`pyproject.toml` → `requires-python = ">=3.14"`, `target-version = "py314"`) | Todo el producto |
| venv | `.venv` en la raíz, creado por `python -m venv .venv` o por `scripts/linux-launcher.sh` | Aísla dependencias; `make` lo espera en `.venv/bin` |
| Node + npm | Sólo para **construir** el SPA y para las suites del cliente; nunca en ejecución ordinaria | `frontend/` |
| Chromium (Playwright) | `npx playwright install --with-deps chromium` | Arnés E2E |
| nftables / Zeek / tcpdump / ip | Opcionales; el launcher los comprueba y avisa con instrucciones | Laboratorio |

Node no participa en el arranque: `frontend/dist` se sirve ya compilado.

## 2. Instalación

| Comando | Qué hace |
|---|---|
| `make install-dev` | `pip install -r requirements-dev.txt` + `pip install -e .` (con `.venv/bin/python`) |
| `make install` | Sólo el paquete en modo editable (sin dependencias de desarrollo) |
| `sudo ./linux-aigate.sh up --user NOMBRE` | Ciclo de vida completo del producto (incluye helper y laboratorio); `docs/OPERATIONS.md` |
| `bash scripts/linux-launcher.sh` (= `make up`) | Crea `.venv`, instala lo que falte, siembra la demo y arranca; opciones `--port N`, `--no-demo`, `--force-demo`, `--prepare` |
| `cd frontend && npm ci` | Dependencias del cliente (reproducibles; es lo que usa CI) |

## 3. Calidad y pruebas

| Comando | Efecto |
|---|---|
| `make check` | `ruff check` + `ruff format --check` + `pytest` — el gate de Python |
| `make lint` | `ruff check src tests scripts fixtures` |
| `make format` | `ruff format src tests scripts fixtures` |
| `make format-check` | Sólo la comprobación de formato |
| `make test` | `python -m pytest` (config en `pyproject.toml`: `testpaths = ["tests"]`, `pythonpath = ["src"]`) |
| `cd frontend && npm run lint` | ESLint |
| `cd frontend && npm run format:check` | Prettier en modo comprobación |
| `cd frontend && npm run typecheck` | `tsc --noEmit` |
| `cd frontend && npm test` | Vitest: `src/**/*.test.{ts,tsx}` + `tests/**/*.test.{ts,tsx}` |
| `cd frontend && npm run test:integration` | Sólo `frontend/tests/integration` (arranca la API **real**) |

`ruff` está configurado a `line-length = 100`, `select = ["E","F","I","B","UP"]` y
`target-version = "py314"` (`pyproject.toml`).

### 3.1. Advertencia real de este montaje: el venv editable apunta a otro checkout

En este workstation el `.venv` puede tener `aigate` instalado en modo editable desde **otro**
checkout. Entonces `python -m aigate.api`, `python -m aigate.api.contract` o cualquier script que
use el intérprete del venv servirían *otro* árbol —y otro `frontend/dist`— mientras se valida
este. Por eso los scripts y las pruebas **fijan** `PYTHONPATH=<repo>/src`:

| Sitio | Línea | Qué garantiza |
|---|---|---|
| `frontend/e2e/stack.mjs` | `PYTHONPATH: path.join(ROOT, 'src')` al arrancar la API del arnés | La API bajo prueba es la de **este** árbol |
| `frontend/scripts/openapi-source.mjs` | `env: { ...process.env, PYTHONPATH: 'src' }` | La comprobación de contrato la hace este código |
| `frontend/tests/integration/server.ts` | `AIGATE_PYTHON` o `.venv/bin/python` para arrancar la API real | Intérprete explícito, no el del `PATH` |
| `tests/unit/test_application_{console,rules,simulation}.py`, `test_api_contract_snapshot.py`, `test_distribution_bundle.py`, `test_policy_store.py`, `test_model_inference.py` | `PYTHONPATH` en el entorno del subproceso | Las pruebas que lanzan procesos ven este árbol |
| `scripts/capture_session.sh` | `PYTHONPATH="$REPO_ROOT/src…"` | Captura con las herramientas de este checkout |

Si un resultado parece de otro código, comprueba primero
`.venv/bin/python -c "import aigate; print(aigate.__file__)"`. La corrección de esta trampa está en
`frontend/e2e/stack.mjs` (commit `9326c76`, «la API de los arneses es la de este árbol (PYTHONPATH),
no la instalada en el venv») y la repiten los arneses en cada arranque.

## 4. Construir y verificar el artefacto

| Comando | Qué hace |
|---|---|
| `make bundle` = `cd frontend && npm run build` | `tsc --noEmit` + `vite build` + `node scripts/build-manifest.mjs`. Escribe `frontend/dist/aigate-build.json` con el hash de cada fichero y la huella de las fuentes (`sources_sha256`) |
| `make bundle-check` = `.venv/bin/python -m aigate.api --check-bundle` (con el `.venv` del proyecto) | Integridad y vigencia **sin Node**: `0` íntegro y vigente · `3` ausente · `4` incoherente · `5` obsoleto |

El manifiesto es la fuente de verdad de lo que se compiló: la API recalcula sus hashes antes de
servir nada y rechaza con `503 frontend_incompatible` un artefacto incoherente
(`src/aigate/api/frontend.py`). `built_at` es el único campo no reproducible; se puede fijar con
`SOURCE_DATE_EPOCH`. `frontend/dist/` no se versiona: lo construye el job `bundle` del CI y los
demás jobs lo descargan como artefacto.

## 5. Arnés E2E (navegador real)

Requisitos: `frontend/dist` construido, `var/demo/policy` sembrado y Chromium instalado. Cada
arnés arranca su **propio** stack (`python -m aigate.api` sobre una copia del almacén demo) en un
puerto libre y **no** escribe en el árbol del repositorio.

| Comando (`cd frontend`) | Arnés | Cubre |
|---|---|---|
| `npm run e2e:traffic` | `node e2e/traffic.mjs` | Monitor, selección, evidencia y replay |
| `npm run e2e:trafico` | `node e2e/trafico-detalle.mjs` | Filtros, paginación, detalle y replay |
| `npm run e2e:reglas` | `node e2e/reglas.mjs` | Editor, borrador, revisiones |
| `npm run e2e:simulacion` | `node e2e/simulacion.mjs` | Simulación y plan |
| `npm run e2e:enforcement` | `node e2e/enforcement.mjs` | Preparar/confirmar, journal y recuperación |
| `npm run e2e:tours` | `node e2e/tours.mjs` | Tutoriales: 87 de 88 pasos declarados (`r-conflict` exige un `409` real y está declarado) |
| `npm run e2e:visual` | `node e2e/run.mjs` | Paridad visual: 11 estados × 4 viewports contra las capturas congeladas, criterio estructural/geométrico |

Estado previo necesario:

```bash
python scripts/seed_demo_state.py      # fixture versionado de tests/fixtures/demo/ (no sobrescribe)
python scripts/demo_walkthrough.py prepare      # alternativa: demo real desde una captura del laboratorio
```

Sin `var/demo/policy` el arnés aborta con el motivo exacto (`prepareState`). Los arneses aceptan
`--evidence-dir <ruta>` para publicar capturas y manifiestos; por defecto escriben fuera del
repositorio. `e2e/run.mjs` además compila el frontend si el artefacto es anterior a las fuentes.

## 6. Convenciones de commit y pre-commit

Hook instalado con `make pre-commit-install` (`pre-commit install`); se ejecuta a mano en todo el
árbol con `make pre-commit`.

| Hook | Efecto |
|---|---|
| `ruff` (`--fix`) + `ruff-format` | Lint y formato Python |
| `check-yaml`, `check-json`, `check-toml` | Sintaxis de configuración |
| `end-of-file-fixer`, `trailing-whitespace` | Ruido de diff |
| `detect-private-key` | Nunca commitear claves |
| `check-added-large-files --maxkb=1024` | Nada mayor de 1 MiB (por eso las texturas se recodifican) |
| `pytest` (local, `always_run`) | La suite completa antes de cada commit |

Convención de mensajes (observada en el historial): `tipo(alcance): resumen en imperativo y en
español`, con `feat`, `fix`, `test`, `docs`, `chore`, `ci` y `refactor`; `!` cuando rompe
compatibilidad (`refactor!: retirar la consola heredada…`, `04a1258`). El cuerpo va en viñetas y
explica qué se retira, qué se sustituye y qué prueba lo cubre. Los cambios de contrato van en el
**mismo** commit que la instantánea regenerada.

## 7. Cambiar el contrato HTTP

El orden real es: código → instantánea → tipos → comprobación.

```bash
.venv/bin/python -m aigate.api.contract --update   # reescribe src/aigate/api/openapi-v1.json (revisa el diff)
cd frontend && npm run gen:api                     # regenera src/api/generated/schema.d.ts
cd frontend && npm run check:api                   # deriva: instantánea ↔ aplicación y tipos ↔ instantánea
```

`npm run check:api` son dos comprobaciones separadas (`frontend/scripts/check-api-drift.mjs`): la
instantánea describe la aplicación (la resuelve `python -m aigate.api.contract`) y los tipos
corresponden a la instantánea. Si no hay intérprete disponible, **falla**: una deriva no se da por
buena por no poder mirarla. Detalle en `docs/API_CONTRACT.md`.

## 8. Dónde vive cada prueba

| Nivel | Ubicación |
|---|---|
| Python unitario | `tests/unit/test_{application,api,policy,enforcement,execution,platform,manifest,…}.py` |
| Python de integración | `tests/integration/test_demo_walkthrough.py` (demo de extremo a extremo) |
| Fixtures de Python | `tests/fixtures/` (incluye `tests/fixtures/demo/` para el estado demo) |
| Cliente: módulo | `frontend/src/**/*.test.{ts,tsx}` (junto al módulo que prueban) |
| Cliente: componente y contrato de DOM | `frontend/tests/*.test.tsx`, `frontend/tests/*.test.ts` |
| Cliente contra API real | `frontend/tests/integration/*.test.tsx` (+ `server.ts`) |
| Navegador real | `frontend/e2e/*.mjs` |

## 9. Relevo

El punto de reanudación de la migración —lo que queda, cómo retomarlo, advertencias de entorno y
dueños— está en `docs/refactor/HANDOFF.md`; el informe de lo entregado, en
`docs/refactor/FINAL_REPORT.md`. El mapa de qué prueba cubre qué requisito del baseline está en
`docs/refactor/TEST_COVERAGE_MAPPING.md`, los aplazamientos y riesgos en
`/home/kali/Development/.aigate-control/DEFERRED.md`, y el traspaso histórico de la demo de extremo a extremo en
`docs/HANDOFF.md`.

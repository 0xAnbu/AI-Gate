# ARCHITECTURE — AIGate (estado vigente)

> Qué es hoy el producto, cómo están separadas sus capas, por dónde pasa una petición y qué
> prueba vigila cada frontera. Contrato HTTP: `docs/API_CONTRACT.md`. Entorno de desarrollo:
> `docs/DEVELOPMENT.md`. Decisiones de la migración: `docs/refactor/DECISIONS.md`. Informe final
> del refactor: `docs/refactor/FINAL_REPORT.md`. Lo que queda, en `docs/refactor/HANDOFF.md`.

## 1. Qué es hoy

| Hecho | Estado | Acreditación |
|---|---|---|
| PoC de seguridad de red para Linux: gateway experimental que observa tráfico, lo evalúa con un motor de políticas y aplica decisiones con nftables dentro de un perímetro de laboratorio | Vigente | `docs/POLICY.md`, `docs/VALIDATION.md` |
| Interfaz **única**: un servidor sirve la API versionada `/api/v1/**` y el SPA compilado en el mismo origen y puerto `127.0.0.1:8501` | Vigente | `src/aigate/api/app.py`, `src/aigate/api/frontend.py`; `tests/unit/test_api_frontend.py` |
| Ejecución ordinaria: usuario normal, sólo loopback, sin Node en runtime | Vigente | `scripts/linux-launcher.sh`, `tests/unit/test_distribution_bundle.py` |
| La consola heredada (motor anterior con selectores internos) se retiró en la migración al cliente React | Histórico | ADR-09 en `docs/refactor/DECISIONS.md`; `tests/unit/test_architecture_dependencies.py` |
| Enforcement real acreditado dentro de un laboratorio userns sin sudo (kernel y nftables reales) | Vigente | `scripts/userns_lab.py`, `tests/unit/test_dashboard_userns.py` |
| Matriz de paridad V/F/Q/S/X | 68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED | `docs/refactor/MIGRATION_MATRIX.md` |
| CI de 8 jobs (ubuntu + windows, E2E con Chromium real) | Verde en el SHA entregado `8e737ef` (run 48400374829) | `.github/workflows/tests.yml` |

No es administración remota ni multiusuario: no hay autenticación, hay **un operador local
confiable** (§8).

## 2. Capas

```text
src/aigate/
├── api/                    PRESENTACIÓN HTTP — traduce HTTP ↔ caso de uso, nada más
│   ├── app.py              create_app(): única fábrica/composición; cabeceras de seguridad,
│   │                       tope de cuerpo (BodyLimit), montaje del SPA
│   ├── routes/             un fichero por recurso: traffic.py, rules.py, enforcement.py, system.py
│   ├── schemas/            modelos Pydantic de entrada/salida por recurso
│   ├── security.py         Host/Origin/CSRF, sesión por cookie, registro de sesiones
│   ├── contract.py         comprobación de deriva contra la instantánea
│   ├── openapi-v1.json     instantánea versionada del contrato (fuente de verdad paralela)
│   ├── frontend.py         sirve frontend/dist, verifica manifiesto/hashes y navegación de cliente
│   ├── errors.py           sobre estable de error + manejadores (JSON, nunca HTML)
│   ├── domain_errors.py    traducción de errores de dominio a códigos del contrato
│   └── redaction.py        filtro de fuga (rutas, credenciales, trazas)
│
├── application/            APLICACIÓN — casos de uso; no conoce HTTP ni frameworks
│   ├── facade.py           Console: composición explícita (config + servicios + journal)
│   ├── services/           sources, traffic, rules, revisions, simulation,
│   │                       operations, verification, execution
│   ├── ports.py            (hoy vacío, documentado) contratos de sustitución
│   ├── capabilities.py     qué puede hacer esta máquina, con sus cinco estados
│   └── config.py           ConsoleConfig, agentes, almacenes, transporte del helper
│
├── policy/                 DOMINIO — reglas, motor, eventos, almacén de revisiones,
│   │                       API y CLI (`python -m aigate.policy`)
├── enforcement/            INFRAESTRUCTURA de red — plan tipado, nftables, scope,
│   │                       helper privilegiado, cliente/transportes, WFP y helper Windows
├── execution/              identidad de ejecución (cgroup v2, /proc, identidad Windows)
├── platform/               capacidades por plataforma
├── capture/                PCAP/PCAPNG y orquestación de Zeek
├── features/               extracción de features desde registros Zeek
└── models/                 entrenamiento, evaluación, carga y bundle del clasificador

frontend/
├── src/
│   ├── api/                ÚNICA puerta al servidor: client.ts, generated/ (tipos del
│   │                       contrato), y un módulo por recurso (traffic, rules, enforcement,
│   │                       verification, system, simulation, upload, decisions, errors, narrow)
│   ├── app/                App.tsx, router.tsx, providers.tsx, queryClient.ts, navigation.ts
│   ├── layouts/            MainLayout, Sidebar
│   ├── components/shell/   PageFrame, PageHero, Topbar, MetricsStrip, PageFooter
│   ├── components/ui/      Absent, Badge, Button, Callout, Chip, DataTable, Dialog, Dot,
│   │                       Expander, Form, Icon, KeyValue, Pagination, Panel, SectionTitle,
│   │                       States, TableFoot, Tabs, Tooltip
│   ├── pages/              trafico/, reglas/, not-found/
│   ├── hooks/              useTraffic, useRules, useReplay, useSystem, useVerification,
│   │                       useSourceUpload
│   ├── presentation/       formateo y etiquetas de lo que el servidor ya decidió
│   ├── features/tours/     motor de tutoriales (contenido, registro de anclajes, overlay)
│   ├── styles/             tokens.css, typography.css, globals.css, themes/burgundy.css
│   ├── mocks/              modo simulado de desarrollo (las pruebas de frontera del cliente lo
│   │                       excluyen a propósito: habla con rutas inventadas)
│   └── main.tsx            punto de entrada del SPA
├── tests/                  unitarias, de componente e integración contra la API real
├── e2e/                    arneses Playwright/Chromium (*.mjs)
├── scripts/                build-manifest, check-api-drift, gen-api, mock-contract, openapi-source
└── dist/                   artefacto compilado + aigate-build.json (no versionado)

tests/
├── unit/                   por capa y por recurso (ver §5)
└── integration/            demo de extremo a extremo (test_demo_walkthrough.py)
```

La dirección de dependencias es **hacia dentro**: `api → application → dominio/infraestructura`.
El dominio no conoce la aplicación; la aplicación no conoce la presentación. `ports.py` está
vacío a propósito y lo explica: no se declara una abstracción hasta que exista un consumidor
(`src/aigate/application/ports.py`).

## 3. Flujo de una petición

Ejemplo real: abrir la vista Tráfico y pedir el monitor de una fuente.

```text
Navegador (127.0.0.1:8501)
  │  components/pages  ──  hooks/useTraffic.ts            (estado de vista, sin reglas)
  ▼
frontend/src/api/traffic.ts ─ client.ts                   (prefijo único /api/v1, sesión+CSRF)
  │  POST /api/v1/traffic/monitor   (mismo origen, credentials: same-origin)
  ▼
src/aigate/api/app.py ─ security.check_request()          (Host, Origin, CSRF, sesión, cabeceras)
  ▼
src/aigate/api/routes/traffic.py                          (traduce HTTP ↔ caso de uso; 404/409/422)
  │  guard(...)
  ▼
src/aigate/application/services/{sources,traffic}.py      (caso de uso: cargar fuente, evaluar)
  │  Console (facade.py) aporta cfg + PolicyStore + transporte
  ▼
src/aigate/policy/{engine,events,store}.py                (MONITOR: decisiones explicables)
  ▼
respuesta pydantic → JSON del contrato → SPA               (presentation/ formatea lo ya decidido)
```

Un camino privilegiado sigue el mismo eje y termina fuera del proceso:

```text
routes/enforcement.py → Console.prepare/confirm → application/services/operations.Journal
                      → enforcement/client.EnforcementClient → Transport
                        ├─ SudoTransport   → `sudo -n aigate-enforcer` (root, Linux)
                        ├─ PipeTransport   → Named Pipe del helper (Windows)
                        └─ LocalTransport  → núcleo en proceso (sólo laboratorio userns)
```

Ninguna capa de interfaz decide destinos, procesos, rutas, namespaces ni argumentos
privilegiados: salen de la configuración del servidor o de root.

## 4. Fronteras prohibidas y qué las vigila

| # | Regla dura | Vigilada por |
|---|---|---|
| 1 | `aigate.application` y el dominio que consume **no** importan FastAPI, Starlette, Uvicorn ni Pydantic | `tests/unit/test_application_boundaries.py` (parametrizado por módulo) |
| 2 | `aigate.application` no importa `aigate.api` (la interfaz no se filtra hacia dentro) | `tests/unit/test_application_boundaries.py`, `tests/unit/test_architecture_dependencies.py` |
| 3 | El dominio (`policy`, `capture`, `features`, `models`, `execution`) no importa frameworks de interfaz | `tests/unit/test_architecture_dependencies.py` |
| 4 | **Una sola interfaz**: no existe paquete de consola heredada, ni `_compat.py`, ni `aigate.dashboard` importable | `tests/unit/test_architecture_dependencies.py::test_no_compatibility_console_package_remains` |
| 5 | **Un solo camino al servidor**: fuera de `frontend/src/api` y del modo simulado, nadie escribe `/api/v1` ni usa `fetch`/`XMLHttpRequest` | `tests/unit/test_architecture_dependencies.py::test_client_only_reaches_the_api_through_the_api_layer` |
| 6 | **El cliente no decide ni elige fuentes**: no calcula acciones (`decide`/`evaluate`/`resolveAction`); las fuentes las publica `GET /api/v1/sources` y el servidor revalida la clave elegida | `tests/unit/test_architecture_dependencies.py::test_client_never_reimplements_a_decision`; `frontend/tests/sources.test.tsx`; `tests/unit/test_application_traffic.py` |
| 7 | El contrato no deriva: el esquema real y `openapi-v1.json` coinciden | `tests/unit/test_api_contract_snapshot.py`; `python -m aigate.api.contract`; `cd frontend && npm run check:api` |
| 8 | El inventario de rutas se publica entero y todo error cabe en el sobre estable | `tests/unit/test_api_contract.py`, `tests/unit/test_api_errors.py` |
| 9 | Un paquete compartido (`now_iso`, `ref_identity`) tiene **una** implementación en aplicación | `tests/unit/test_application_seam.py` |
| 10 | El artefacto que se sirve es el compilado de este árbol: manifiesto, hashes y vigencia | `src/aigate/api/frontend.py`, `.venv/bin/python -m aigate.api --check-bundle`, `tests/unit/test_api_frontend.py`, `tests/unit/test_manifest.py` |
| 11 | El SPA sólo habla con el contrato publicado (tipos generados + analizadores propios donde el contrato no declara esquema) | `frontend/tests/status-shape.test.ts`, `frontend/tests/integration/*.test.tsx` (API real), `npm run typecheck`, `npm run check:api` |
| 12 | Los anclajes del DOM (`data-tour-id`) son contrato público: añadir o borrar uno rompe | `frontend/tests/anchors.test.tsx` (con `frontend/src/features/tours`) |

Fronteras del cliente en `frontend/tests/`:

| Fichero | Qué fija |
|---|---|
| `anchors.test.tsx` | Anclajes publicados por ruta y coherencia con el inventario de tutoriales |
| `status-shape.test.ts` | Forma de las respuestas que el contrato no tipa |
| `sources.test.tsx`, `trafico.test.tsx`, `reglas.test.tsx`, `simulation.test.tsx`, `verification.test.tsx`, `ui.test.tsx`, `dialog.test.tsx`, `form.test.tsx` | Comportamiento de vista y componentes |
| `integration/*.test.tsx` | Consola contra `python -m aigate.api` **real** en un puerto local (`integration/server.ts`); sin mocks del servicio |

## 5. Dónde vive cada prueba

| Capa | Suite |
|---|---|
| Fronteras y arquitectura | `tests/unit/test_application_boundaries.py`, `test_architecture_dependencies.py`, `test_application_seam.py` |
| Contrato HTTP | `tests/unit/test_api_contract.py`, `test_api_contract_snapshot.py`, `test_api_errors.py`, `test_api_security.py`, `test_routes.py`, `test_api_{system,traffic,rules,simulation,enforcement,frontend}.py` |
| Casos de uso | `tests/unit/test_application_{console,facade,traffic,rules,simulation,operations,journal,verification,execution_view,boundaries}.py` |
| Dominio | `tests/unit/test_policy_{engine,store,ml_events}.py`, `test_direction.py`, `test_provenance.py` |
| Infraestructura | `tests/unit/test_enforcement_{contract,engine,nft,wfp,winhelper,userns}.py`, `test_execution_{identity,windows}.py`, `test_platform_windows.py` |
| Cliente | `frontend/src/**/*.test.{ts,tsx}`, `frontend/tests/**` |
| Navegador real | `frontend/e2e/*.mjs` (Chromium, Playwright) |

## 6. Artefacto y arranque

| Objetivo | Comando real | Qué hace |
|---|---|---|
| `linux-aigate.sh` | `sudo ./linux-aigate.sh up|down|update|shell|status|verify` | Ciclo de vida del producto: copia protegida de root en `/opt`, helper, laboratorio, consola como usuario y verificaciones. Orquestador en `src/aigate/admin/`; detalle en `docs/OPERATIONS.md` |
| `make up` | `bash scripts/linux-launcher.sh` | `.venv`, dependencias, estado de demo, verificación del artefacto y arranque del servidor único en `http://127.0.0.1:8501`. Opciones: `--port N`, `--no-demo`, `--force-demo`, `--prepare`. Sin sudo y sin reglas de red |
| `make dashboard` | `python -m aigate.api [--port N]` | API `/api/v1` + SPA compilado en un proceso. Exige `frontend/dist` |
| `make bundle` | `cd frontend && npm run build` | Compila el SPA y escribe `dist/aigate-build.json` (hashes por fichero + huella de fuentes). Node sólo aquí |
| `make bundle-check` | `.venv/bin/python -m aigate.api --check-bundle` | Integridad y vigencia sin Node: `0` íntegro · `3` ausente · `4` incoherente · `5` obsoleto |
| `make dashboard-lab` | `scripts/userns_lab.py serve --port 8599` | Servidor único dentro del laboratorio userns sin sudo (kernel y nftables reales) |
| `make check` | `ruff check` + `ruff format --check` + `pytest` | Gate de calidad Python |
| `pwsh -File windows-launcher.ps1` | delega en `scripts/windows/` | Equivalente Windows, acreditado **sólo** por CI (`-WhatIf`); el arranque real es un gap declarado |

El artefacto no es un adjunto cualquiera: si falta, está editado a mano o no corresponde a esta
versión del contrato, la API lo dice y **se niega a servir una interfaz incoherente**
(`src/aigate/api/frontend.py`). Y el fallback de navegación del SPA nunca contesta `200` con
`index.html` a una ruta de API desconocida: un método no admitido sigue siendo el `405` del
contrato.

Salud real: `GET /api/v1/system/health` (devuelve `instance_id`, `version`, `api_version`,
`frontend`). **No existe ningún endpoint de salud fuera de `/api/v1`.** Sesión:
`GET /api/v1/session` (cookie + testigo CSRF). Capacidades: `GET /api/v1/system/capabilities`.

## 7. Superficie HTTP y seguridad

Prefijo único `/api/v1`, mismo origen que el SPA, sin CORS abierto. Detalle completo —endpoints,
estados, vocabulario de errores, redacción de secretos— en `docs/API_CONTRACT.md`. Resumen:

| Decisión | Implementación |
|---|---|
| Sólo loopback | La dirección la fija el arranque, no el cliente (`ApiSettings`, `is_loopback`) |
| `Host` local conocido | Corta DNS rebinding: un dominio hostil que resuelva a `127.0.0.1` llega con su `Host` |
| `Origin` local + CSRF en toda mutación | Cookie `HttpOnly`+`SameSite=Strict` de `GET /api/v1/session`; el testigo de la cabecera es su HMAC |
| Sin CORS | Ninguna otra página puede leer las respuestas |
| Cabeceras de seguridad | `nosniff`, `no-referrer`, `same-origin` (COOP/CORP), `x-frame-options: DENY` |
| Tope de cuerpo | `MAX_BODY_BYTES` aplicado al tamaño declarado **y** a los bytes recibidos |
| Errores siempre JSON | `404`/`405`/`413`/`422`/`409` con sobre `{"error": {code, message, fields?, details?}}` |
| Sin fugas | `redaction.py` sustituye cualquier texto con ruta absoluta, credencial o traza por el mensaje curado |

Loopback, CSRF y cookies **no** aíslan de otro proceso local hostil: eso exigiría una frontera de
seguridad acreditada que este producto no tiene.

## 8. Límites y plataformas

| Plano | Estado real | Razón / dónde |
|---|---|---|
| Linux (Kali, kernel 7.1.5) | **Acreditado**: arranque, demo, enforcement real dentro del laboratorio userns (20 comprobaciones) | `docs/VALIDATION.md`, `tests/unit/test_dashboard_userns.py` |
| Linux con helper instalado por root (frontera sudo/sudoers) | **Pendiente** | `docs/POLICY.md` §10; fila C01 de la matriz |
| Windows / WFP por named pipe | **Sólo por CI**: `windows-launcher.ps1 -WhatIf`; sin arranque real acreditado | filas F40 y Q08 `BLOCKED` en `docs/refactor/MIGRATION_MATRIX.md` |
| `systemd-run` real (cgroup propio) | **Pendiente** | `docs/PROCESS_IDENTITY.md` |
| Corpus privado de laboratorio y bundle del clasificador ML | **BLOCKED** (X02/X03) | `docs/refactor/MIGRATION_MATRIX.md` |
| Modelo de amenaza | Un operador local confiable; sin autenticación ni aislamiento entre procesos locales | `README.md`, ADR-09 |
| Texturas «Abrigo» | Uso local; no redistribuir sin derechos confirmados (D-059) | `docs/DESIGN_SYSTEM.md` §2 |
| Distribución | No exportar el árbol actual como paquete público | D-059; `/home/kali/Development/.aigate-control/DEFERRED.md` |

Las filas de estado se acreditan con la prueba o el gate que las mide; cuando no existe, se
declaran como gap con dueño, nunca como capacidad.

# FINAL_REPORT — desacoplamiento frontend/backend

> Estado final de la campaña (spec #11, PR #29). Todo lo afirmado aquí se ejecutó; lo que no se pudo acreditar está en §8.

## 1. Arquitectura anterior frente a final

| Antes | Después |
|---|---|
| Consola Streamlit con lógica de aplicación dentro de la vista | `application/` (casos de uso) + `api/` (contrato) + `frontend/` (React); `dashboard/` es un alias de comando |
| Estado, caché y seguridad gobernados por `.streamlit/config.toml` | seguridad explícita en `api/security.py`; caché de consultas en el navegador |
| Cambiar la estética exigía entender el firewall | los tokens viven en `frontend/src/styles/`; ningún color fuera de ahí |
| Sin contrato máquina-máquina | `/api/v1` con OpenAPI y tipos TypeScript derivados, con prueba de deriva |

## 2. Árbol definitivo

```text
frontend/
├── src/{app,layouts,pages,features,components,styles,assets,api,hooks,lib,mocks}
├── e2e/                 recorrido Playwright contra el servidor real
├── openapi/openapi.json snapshot del contrato
├── scripts/             gen-api, snapshot, check-api, build-manifest, check-bundle
└── dist/                artefacto compilado y versionado, con manifiesto de integridad
src/aigate/
├── api/                 app factory, rutas, esquemas, seguridad, errores, frontend.py
├── application/         config, ports, facade, services/{sources,traffic,rules,simulation,
│                        revisions,operations,execution,verification}, capabilities
├── dashboard/           __main__.py: alias que delega en el servidor único
└── capture/ features/ models/ policy/ enforcement/ execution/ platform/   (núcleo, intacto)
```

## 3. Mapeo de archivos

`dashboard/services.py` (963) → `application/{config,facade,ports}.py` + `services/{sources,traffic,simulation,revisions}.py`; `dashboard/operations.py` (367) → `services/operations.py`; `dashboard/verification.py` (282) → `services/verification.py`; mutaciones de reglas de `dashboard/rules.py` → `services/rules.py`; `dashboard/__main__.py` → `api/__main__.py`; vistas, tema, tutoriales y assets de Streamlit → `frontend/src/**` (y `tours.json` para el contenido).

## 4. Responsabilidades por capa

`docs/ARCHITECTURE.md` §Paquetes. Las fronteras las comprueba `tests/unit/test_architecture_boundaries.py`: Streamlit no existe ya, el dominio no importa frameworks web, las rutas no contienen lógica de negocio y no hay ciclos.

## 5. Dependencias

Añadidas: `fastapi 0.128.0`, `pydantic 2.14.4`, `uvicorn 0.54.0`, `jsonschema 4.26.0` y `python-multipart 0.0.33` (runtime, antes entraban por Streamlit), `httpx` (dev), y en el frontend React 19, Router, TanStack Query, Vite, Vitest, Testing Library, MSW 3 y Playwright.

Eliminadas: `streamlit` y todo su árbol transitivo (altair, pyarrow, pydeck, protobuf, pillow, watchdog, itsdangerous, tornado). `requirements.txt` se regeneró desde un venv limpio: 30 paquetes runtime, sin herramientas de desarrollo, verificado en un entorno nuevo (`pip install -e .` + import del servidor).

## 6. Decisiones

1. Núcleo intacto: `capture`, `features`, `models`, `policy`, `enforcement`, `execution`, `platform`.
2. Relocalización con comportamiento congelado; las pruebas existentes pasan sin reescribirlas.
3. Una sola puerta de admisión (Host, Origin, CSRF) con casos negativos.
4. La regla sin selectores exige reconocimiento en el backend (422 `no_selectors`).
5. Lectura ≠ mutación: el refresco del helper es un `POST` explícito, y el e2e lo verifica contando peticiones.
6. El artefacto compilado lleva manifiesto con sha256; el servidor lo recalcula y rechaza lo manipulado.
7. Contrato con un solo autor (Pydantic); tipos TS generados con prueba de deriva.
8. Tutoriales: motor puro + contenido JSON validado + objetivos `data-tour-id`; sin `dangerouslySetInnerHTML` (lista blanca a elementos React).
9. Mock: MSW solo en desarrollo, worker servido por middleware (nunca en `dist/`), y el build falla si se intenta activar en producción.

## 7. Funcionalidades preservadas y migradas

Todas: fuentes y upload, MONITOR con filtros/agregación/facetas, evidencias, replay, reglas con sus garantías, revisiones (guardar/comparar/restaurar), simulación con plan e impacto, enforcement (estado, refresco, preparar, confirmar), journal con resolución explícita, contexto de ejecución, verificación con vigencia de evidencias, tutoriales (87 funcionalidades, 10 recorridos), sistema de diseño burdeos y los contratos de launcher/CLI/make.

## 8. No validado

- **Windows en máquina real**: no probado fuera de CI (que aún no ha corrido esta PR). El código de plataforma no se tocó.
- **Enforcement contra helper real**: el recorrido se probó con dobles y en el laboratorio userns (`test_dashboard_userns.py`, 2 casos verdes), no con el helper instalado por sudo en esta entrega.
- **Fidelidad visual píxel a píxel**: verificada por tokens, CSS compilado y DOM real en Chromium; no hay comparación de capturas.
- **Corpus privado y modelo**: las vistas los consumen, pero el e2e usa fixtures públicos.
- **Modelo ML**: `MONITOR` con modelo se ejercitó en pruebas de backend, no en el recorrido e2e.

## 9. Launchers

`linux-launcher.sh` y `windows-launcher.ps1` crean/reutilizan `.venv`, preparan demo, exigen `frontend/dist/aigate-build.json`, arrancan el servidor único y comprueban salud en `/api/v1/system/health`. `make dashboard` → servidor único; `make dashboard-compat` → alias histórico. Verificado: arranque real en 8621 con `frontend.state=ok` y `/reglas` 200.

## 10. Resultados de pruebas (ejecutados)

| Comando | Resultado |
|---|---|
| `.venv/bin/python -m pytest tests -q` | **593 passed** |
| `npm run typecheck` / `npm run lint` | sin diagnósticos |
| `npm test` | **194 passed**, 4 omitidos por diseño (live) |
| `npm run build` + `check:bundle` | dist 6 ficheros, manifiesto coherente |
| `npm run check:api` | 30 rutas · 25 esquemas, sin deriva |
| `npx playwright test` | **7 passed** en Chromium contra el servidor real |
| Launcher real (`--no-demo --port 8621`) | salud `ok`, SPA 200, `/reglas` 200 |
| Venv limpio solo-runtime | `pip install -e .` + import del servidor, `pip check` limpio |

## 11. Evidencias

Las salidas anteriores, más `GET /aigate-build.json`, `Host` ajeno → 403, `--address 0.0.0.0` → exit 2, artefacto manipulado → 503, `msw` ausente del bundle (grep 0) y `/mockServiceWorker.js` → 404 en el servidor Python.

## 12. Seguridad comprobada

Host/Origin/CSRF con casos negativos; cabeceras defensivas también en errores; `/docs` y `/redoc` deshabilitados; sin rutas de fichero ni comandos del cliente; uploads con límite; SPA que no intercepta `/api/`; traversal de assets nulo; artefacto verificado por hash; mock imposible en producción.

## 13. Riesgos residuales

1. Windows real sin acreditar (CI es la única señal).
2. El recorrido privilegiado (helper instalado) no se re-ejecutó tras la refactorización.
3. `frontend/dist` versionado puede quedar desfasado si alguien edita el frontend sin recompilar; `check:bundle` y el manifiesto lo detectan, pero el olvido es humano.
4. La consola asume un único operador local: loopback, CSRF y cookies no aíslan de un proceso hostil (límite declarado, no resuelto).

## 14. Para quien siga

- `AGENTS.md` (raíz) y `frontend/AGENTS.md` dicen dónde se edita cada cosa y qué pruebas son obligatorias.
- `docs/BACKEND_GUIDE.md` y `docs/FRONTEND_GUIDE.md` tienen la tabla «cambiar X → editar Y».
- El contrato se cambia solo en Pydantic: `cd frontend && npm run snapshot:api && npm run gen:api`.
- Cerrar la deuda pendiente: acreditar Windows en máquina real y repetir el recorrido con helper instalado (documentado en §13).

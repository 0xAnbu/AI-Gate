# FINAL_REPORT — desacoplamiento frontend/backend

> Estado real de la campaña al cierre de esta entrega (PR #29). Nada de lo aquí afirmado se declara sin haberlo ejecutado.

## 1. Arquitectura anterior frente a final

| Antes | Ahora |
|---|---|
| Consola Streamlit con lógica de aplicación dentro de la vista | `application/` con casos de uso, `api/` con contrato versionado, `dashboard/` solo adaptador |
| Sin contrato máquina-máquina | `/api/v1` tipado con OpenAPI y tipos TypeScript derivados |
| Estado, caché y seguridad gobernados por `.streamlit/config.toml` | seguridad explícita en `api/security.py`; caché de consultas en el frontend |
| Había que entender el firewall para cambiar la estética | la estética vive en `frontend/src/styles/**`; ningún color fuera de ahí |

## 2. Árbol definitivo (nuevo)

```text
frontend/            React + TS estricto + Vite (dist/ versionado con manifiesto)
src/aigate/api/      app factory, rutas, esquemas, seguridad, errores, frontend.py
src/aigate/application/  config, ports, facade, services/* (9 responsabilidades)
src/aigate/dashboard/   adaptadores de compatibilidad (se retiran en #28)
tests/unit/          API, aplicación, fronteras (además de la suite del núcleo)
```

## 3. Mapeo de archivos

`dashboard/services.py` (963) → `application/{config,facade,ports}.py` + `services/{sources,traffic,simulation,revisions}.py`; `dashboard/operations.py` (367) → `services/operations.py`; `dashboard/verification.py` (282) → `services/verification.py`; mutaciones de reglas de `dashboard/rules.py` → `services/rules.py`; `dashboard/__main__.py` → `api/__main__.py`.

## 4. Responsabilidades por capa

Ver `docs/ARCHITECTURE.md` §Paquetes y la tabla «cambiar X → editar Y» de `docs/BACKEND_GUIDE.md`.

## 5. Dependencias añadidas y eliminadas

Añadidas: `fastapi 0.128.0`, `pydantic 2.14.4`, `uvicorn 0.54.0`, `httpx 0.28.1` (dev); `starlette` repinnado a `0.50.0` (el pin anterior era incompatible). Frontend: React 19, React Router, TanStack Query, Vite, Vitest, Testing Library, MSW (pendiente de uso en #25), `openapi-typescript`. Eliminadas: ninguna todavía (`streamlit` cae en #28).

## 6. Decisiones y justificación

1. **Núcleo intacto**: `capture`, `features`, `models`, `policy`, `enforcement`, `execution`, `platform` no se mueven; ya estaban libres de Streamlit.
2. **Relocalización, no reescritura**: los tres módulos sin Streamlit se mudaron con comportamiento congelado; las pruebas existentes pasan sin tocarlas.
3. **Una sola puerta de admisión** (`check_request`): Host, Origin y CSRF, comprobada con casos negativos.
4. **Regla sin selectores**: el reconocimiento obligatorio pasa de la vista al servicio; una petición directa recibe 422 `no_selectors`.
5. **Lectura ≠ mutación**: el refresco del helper es un `POST` explícito.
6. **Artefacto con manifiesto**: el servidor recalcula hashes y se niega a servir un `dist/` editado o de otra versión.
7. **Contrato con un solo autor**: Pydantic; los tipos TS se generan y el CI detecta deriva.

## 7. Funcionalidades preservadas

Todas las del núcleo (captura, features, modelo, motor, enforcement, ejecución) y todas las de la consola a nivel de caso de uso: fuentes, upload, MONITOR, filtros/agregación, replay, evidencias, reglas con sus garantías, revisiones, simulación, preparación/confirmación/ journal, estado de ejecución y verificación.

## 8. Funcionalidades no validadas

- **Pantallas React de features** (tráfico, reglas, enforcement, historial): no implementadas; el backend que las sirve sí está probado.
- **Tutoriales migrados**: pendientes (#24).
- **Modo mock MSW**: pendiente (#25); `npm run dev:mock` no existe todavía y así se documenta.
- **End-to-end Playwright**: no ejecutado.
- **Windows real**: solo CI declarado; ninguna prueba en máquina Windows física en esta entrega.
- **Fidelidad visual píxel a píxel**: verificada por tokens y DOM, no por capturas (no hay navegador en el entorno).
- **Streamlit**: sigue siendo dependencia funcional; **no se ha retirado**.

## 9. Cambios en launchers

`linux-launcher.sh` y `windows-launcher.ps1` arrancan el servidor único (`python -m aigate.api`), consultan `/api/v1/system/health`, identifican la instancia por `aigate.api` y exigen `frontend/dist/aigate-build.json` antes de arrancar. `make dashboard` apunta al servidor nuevo; `make dashboard-streamlit` conserva la consola anterior.

## 10. Resultados de pruebas (ejecutados)

| Comando | Resultado |
|---|---|
| `.venv/bin/python -m pytest -q` | **604 passed** (150 s), 1 warning de dependencia |
| `ruff check src tests` + `ruff format --check` | limpio |
| `cd frontend && npm ci` | 452 paquetes |
| `npm run check:api` | contrato sin deriva · 30 rutas · 25 esquemas |
| `npm run typecheck` / `npm run lint` | sin diagnósticos |
| `npm test` | **83 passed**, 1 omitido por diseño (live) |
| `npm run build` + `npm run check:bundle` | dist 6 ficheros, manifiesto coherente |
| `AIGATE_LIVE=1 npx vitest run tests/live-system.test.tsx` | 1 passed contra el backend real |
| `python -m aigate.api --port 8611` + curl | health `ok`, capabilities 200, Host ajeno 403, `--address 0.0.0.0` → exit 2 |

## 11. Evidencias de ejecución

Salidas reales de los comandos anteriores, el servido del SPA por el servidor Python (`GET /`, `/reglas`, `/assets/*`, `/aigate-build.json`) y la comprobación de que ningún valor hexadecimal de color vive fuera de `frontend/src/styles/`.

## 12. Seguridad comprobada

Host ajeno → 403 `host_not_allowed`; mutación sin Origin → 403; token forjado → 403 `csrf_invalid`; mutación sin sesión → 403; ruta de API inexistente no cae en el SPA; traversal de assets → nulo; `dist/` manipulado → 503; `/docs` y `/redoc` deshabilitados; cabeceras defensivas también en errores.

## 13. Riesgos residuales

1. Streamlit sigue vivo: conviven dos interfaces (una sola lógica). Retirarlo antes de la paridad sería el riesgo mayor, y no se ha hecho.
2. Sin paridad de pantallas, la consola de uso diario sigue siendo la anterior.
3. Windows no está acreditado en máquina real.
4. `ConsoleConfig.from_env()` se resuelve al construir la app: un error de entorno falla en el arranque, no en la petición (deliberado, pero conviene saberlo).
5. El journal y las confirmaciones no se han probado contra un helper real en esta entrega (solo con dobles).

## 14. Para quien siga

- Frontier: **#21** (features de tráfico en React) y **#25** (mocks), ambos desbloqueados salvo por #20 (ya cumplido pero pendiente de cerrar).
- Trabaja por ticket, lee `AGENTS.md` y `frontend/AGENTS.md`, y no declares paridad sin el recorrido end-to-end de #28.
- El contrato cambia solo por Pydantic: `npm run snapshot:api && npm run gen:api` tras tocar un esquema.

# Guía del cliente (React + TypeScript)

El cliente es la **única interfaz** de AIGate. La API versionada (`/api/v1`) y la SPA compilada se
sirven desde el mismo origen y puerto (`python -m aigate.api`, `http://127.0.0.1:8501`, loopback),
y la consola muestra lo que el servidor decide: no calcula decisiones ni elige fuentes. La consola
heredada se retiró en la migración al cliente React (`docs/refactor/DECISIONS.md`, ADR-09); su
descripción histórica está en
`docs/DASHBOARD.md`.

Este documento responde a dos preguntas: **«quiero cambiar X, ¿qué archivo toco y qué prueba lo
cubre?»** (§3 y §4) y **«¿cómo arranco, compilo y verifico?»** (§2 y §5–§8).

## 1. Mapa de capas

| Capa | Directorio | Qué hace | Qué **no** hace |
|---|---|---|---|
| Entrada | `frontend/src/main.tsx`, `frontend/index.html` | Monta el sistema visual, decide el modo simulado y pinta `App`. | Nada de lógica de dominio. |
| Enrutado y estado de servidor | `frontend/src/app/` | `router.tsx`, `navigation.ts`, `providers.tsx`, `queryClient.ts`, `ErrorBoundary.tsx`. | No guarda copias propias de datos del servidor. |
| Vistas | `frontend/src/pages/trafico/`, `frontend/src/pages/reglas/`, `frontend/src/pages/not-found/` | Tráfico (`/`), Reglas (`/reglas`) y no encontrada. | No habla HTTP. |
| Shell | `frontend/src/components/shell/`, `frontend/src/layouts/` | `Topbar`, `PageFrame`, `PageHero`, `PageFooter`, `MetricsStrip`; `MainLayout`, `Sidebar`. | No decide estados de negocio. |
| Componentes | `frontend/src/components/ui/` | `Panel`, `Badge`, `DataTable`, `States`, `Form/`, `Dialog`, `Tooltip`, `Icon`, `Tabs`, `Pagination`, `KeyValue`, `Callout`, `Chip`, `Dot`, `Expander`, `Absent`, `SectionTitle`, `TableFoot`, `Button`. | No conocen tipos de la API. |
| Presentación | `frontend/src/presentation/` | Funciones puras: etiquetas, tonos, formato, estrechamiento de textos (`cx`, `tones`, `traffic`, `rules`, `execution`, `system`, `verification`, `source`, `nodes`, `errorText`). | No hace peticiones ni muta estado. |
| Datos | `frontend/src/hooks/` + `frontend/src/api/` | Hooks de React Query y **única** puerta HTTP (`client.ts`, `traffic.ts`, `rules.ts`, `system.ts`, `enforcement.ts`, `decisions.ts`, `simulation.ts`, `verification.ts`, `upload.ts`, `narrow.ts`, `generated/schema.d.ts`). | `src/api` no importa componentes ni páginas. |
| Tutoriales | `frontend/src/features/tours/` | Contenido, anclajes, registro, máquina de estados, colocación, progreso. Ver `docs/TOURS.md`. | El progreso no viaja al servidor. |
| Sistema visual | `frontend/src/styles/` | `tokens.css` (escala, espaciado, medidas), `themes/burgundy.css` (colores y texturas), `typography.css`, `globals.css`. | Ningún componente define colores literales. |
| Modo simulado | `frontend/src/mocks/` | Fixtures, handlers MSW, 16 estados, aviso fijo. | Nunca entra en el artefacto. |

## 2. Arranque en desarrollo

```bash
cd frontend
npm ci                 # Node ≥ 22 (engines de package.json)
npm run dev            # Vite en 127.0.0.1:5173 con proxy /api
```

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo. Hace falta la API en otra terminal (`python -m aigate.api`, o `make up`). El proxy de `vite.config.ts` reenvía `/api` a `AIGATE_API_URL` (por defecto `http://127.0.0.1:8501`) con `changeOrigin: false`, para que `Host`, `Origin` y la cookie de sesión coincidan. |
| `npm run dev:mock` | Modo simulado (MSW): sin backend, sin red externa, sin privilegios. `?mock=<estado>` elige uno de los 16 estados de `frontend/src/mocks/scenarios.ts` (`?mock=helper-ausente`). Toda ruta `/api/v1` la responde un handler; una ruta sin fixture contesta `501 mock_unhandled` y **no** hay proxy. |
| `npm run preview` | Sirve `frontend/dist` para inspección local. |

## 3. «Quiero cambiar X → archivo Y» (UI)

Rutas verificadas contra el árbol real. La columna de prueba nombra el fichero que falla si el
cambio rompe el comportamiento.

| Quiero cambiar… | Archivo Y | Prueba que cubre el cambio |
|---|---|---|
| Una ruta o vista (añadir, renombrar, redirigir) | `frontend/src/app/router.tsx` y `frontend/src/app/navigation.ts` | `frontend/src/app/navigation.test.ts` |
| La página Tráfico (`/`) | `frontend/src/pages/trafico/TraficoPage.tsx` (+ `TraficoPage.module.css`) | `frontend/tests/trafico.test.tsx`, `frontend/tests/integration/trafico.test.tsx` |
| La página Reglas (`/reglas`) | `frontend/src/pages/reglas/ReglasPage.tsx` (+ `ReglasPage.module.css`) | `frontend/tests/reglas.test.tsx`, `frontend/tests/integration/reglas.test.tsx` |
| Una tarjeta o panel de Tráfico | `frontend/src/pages/trafico/SummaryPanel.tsx`, `DetailPanel.tsx`, `EventsPanel.tsx`, `ExecutionPanel.tsx`, `ReplayPanel.tsx`, `SourcePanel.tsx`, `SystemPanel.tsx` | `frontend/tests/trafico.test.tsx` |
| Las columnas de la tabla de eventos | `frontend/src/pages/trafico/decisionRow.tsx` | `frontend/tests/trafico.test.tsx`, `frontend/e2e/trafico-detalle.mjs` |
| Una pestaña de Reglas | `frontend/src/pages/reglas/DraftTab.tsx`, `SimulationTab.tsx`, `ApplyTab.tsx`, `HistoryTab.tsx` | `frontend/tests/reglas.test.tsx`, `frontend/tests/simulation.test.tsx` |
| El editor de reglas y sus diálogos | `frontend/src/pages/reglas/RuleEditorDialog.tsx`, `RuleDialogs.tsx` | `frontend/tests/reglas.test.tsx`, `frontend/tests/dialog.test.tsx` |
| Un componente de `components/ui` (p. ej. la tabla) | `frontend/src/components/ui/DataTable/DataTable.tsx` (+ `rowCells.ts`, `DataTable.module.css`) | `frontend/tests/ui.test.tsx` |
| Un campo de formulario | `frontend/src/components/ui/Form/` (`TextInput`, `NumberInput`, `Select`, `MultiSelect`, `Toggle`, `RangeSlider`, `Radio`, `Checkbox`, `Field`) | `frontend/tests/form.test.tsx` |
| La carga de ficheros de eventos (arrastre y «Examinar») | `frontend/src/components/ui/Dropzone/Dropzone.tsx` (+ `Dropzone.module.css`): la misma pieza en Tráfico y en Reglas → Simulación | `frontend/tests/trafico.test.tsx`, `frontend/tests/sources.test.tsx` |
| La ayuda contextual y la burbuja de un control deshabilitado | `frontend/src/components/ui/Tooltip/Tooltip.tsx` (`Tooltip` para el `?`, `Hint` para el motivo de un control que no acepta eventos) | `frontend/tests/dialog.test.tsx`, `frontend/tests/form.test.tsx` |
| Las pestañas de Reglas y el valor de `?tab=` | `frontend/src/app/navigation.ts` (ids ASCII: `borrador`, `simulacion`, `aplicacion`, `historial`; las etiquetas visibles conservan su ortografía) y `frontend/src/components/ui/Tabs/Tabs.tsx` | `frontend/src/app/navigation.test.ts`, `frontend/tests/reglas.test.tsx` |
| Una acción segura del tutorial (estado de vista, nunca una escritura) | `frontend/src/features/tours/targets.ts` (`performTourAction` publica `aigate:tour-action`) y la vista que la ejecuta (p. ej. `frontend/src/pages/trafico/TraficoPage.tsx`) | `frontend/src/features/tours/TourProvider.test.tsx`, `frontend/e2e/tours.mjs` |
| Los estados vacío / carga / error / no soportado | `frontend/src/components/ui/States/States.tsx` | `frontend/tests/trafico.test.tsx` («estados», «garantías de pintado») |
| Un componente de `components/shell` | `frontend/src/components/shell/{Topbar,PageFrame,PageHero,PageFooter,MetricsStrip}/` | `frontend/tests/trafico.test.tsx` («marco de la consola»), `frontend/e2e/run.mjs` |
| El armazón y la barra lateral | `frontend/src/layouts/MainLayout.tsx`, `frontend/src/layouts/Sidebar.tsx` | `frontend/e2e/run.mjs` (geometría de `frontend/e2e/expectations.mjs`) |
| Una insignia o un estado semántico (tono) | `frontend/src/components/ui/Badge/Badge.tsx`, `frontend/src/presentation/tones.ts`, `frontend/src/presentation/execution.ts` | `frontend/tests/ui.test.tsx`, `frontend/tests/status-shape.test.ts` |
| Un rótulo o texto de dominio (etiquetas, ayuda de selectores) | `frontend/src/presentation/` (p. ej. `rules.ts`, `traffic.ts`, `errorText.ts`) | `frontend/tests/trafico.test.tsx`, `frontend/tests/reglas.test.tsx` |
| Un texto literal de una vista | El fichero de la vista en `frontend/src/pages/` | La prueba de esa vista en `frontend/tests/` |
| Un color, superficie o sombra | `frontend/src/styles/themes/burgundy.css` | `frontend/e2e/run.mjs` (capturas + `docs/refactor/VISUAL_PROTOCOL.md`) |
| Un espaciado, radio, medida o capa | `frontend/src/styles/tokens.css` | `frontend/e2e/run.mjs` (geometría esperada en `frontend/e2e/expectations.mjs`) |
| La textura del abrigo | Los tres WebP en `frontend/src/assets/` (bytes y derechos: D-059), su declaración en `frontend/src/styles/themes/burgundy.css` y el plugin `aigate-textures` de `frontend/vite.config.ts` (emite `dist/assets/textures/*.webp`; `AIGATE_TEXTURE_DIR` cambia el directorio) | `frontend/tests/textures.test.ts` (existencia, firma WebP y SHA-256) y `frontend/e2e/run.mjs` (capturas y piso de ruido) |
| La tipografía | `frontend/src/styles/typography.css` (+ escala en `tokens.css`) | `frontend/e2e/run.mjs` |
| Un icono | `frontend/src/components/ui/Icon/Icon.tsx` | `frontend/tests/reglas.test.tsx` («iconos y controles del baseline») |
| Un breakpoint (1180 / 970 / 700 px) | Las media queries viven en el CSS Module del componente: `frontend/src/layouts/MainLayout.module.css`, `Sidebar.module.css`, `frontend/src/components/shell/{Topbar,MetricsStrip,PageHero}/*.module.css`, `frontend/src/components/ui/DataTable/DataTable.module.css`, `frontend/src/pages/{trafico,reglas}/*.module.css`. Los cortes están documentados en la cabecera de `frontend/src/styles/tokens.css` | `frontend/e2e/run.mjs` (4 viewports; `GEOMETRY` por viewport) |
| Un hook de datos | `frontend/src/hooks/` (`useTraffic`, `useRules`, `useSystem`, `useVerification`, `useReplay`, `useSourceUpload`) | `frontend/tests/integration/trafico.test.tsx`, `frontend/src/hooks/useReplay.test.ts` |
| Una llamada a la API | `frontend/src/api/traffic.ts`, `rules.ts`, `system.ts`, `enforcement.ts`, `decisions.ts`, `simulation.ts`, `verification.ts`, `upload.ts` | `frontend/src/api/traffic.test.ts`, `frontend/src/api/rules.test.ts`, `frontend/src/api/errors.test.ts` |
| El prefijo, la sesión local o el testigo CSRF | `frontend/src/api/client.ts` | `frontend/tests/trafico.test.tsx` («sesión local y testigo CSRF»), `frontend/tests/system.test.tsx` |
| El estrechamiento de respuestas sin esquema | `frontend/src/api/narrow.ts` | `frontend/tests/status-shape.test.ts` |
| Un tipo de la API generada | `frontend/src/api/generated/schema.d.ts` — **generado**: no se edita a mano; se regenera con `npm run gen:api` | `npm run check:api`, `tests/unit/test_api_contract_snapshot.py` |
| Un mock o fixture | `frontend/src/mocks/fixtures/*.json` y `frontend/src/mocks/handlers.ts` | `npm run check:mock` (`frontend/scripts/mock-contract.mjs`) |
| Un estado del modo simulado | `frontend/src/mocks/scenarios.ts` (+ `store.ts`, `MockBanner.tsx`) | `npm run check:mock` valida los fixtures que ese estado use; los estados no tienen prueba unitaria propia |
| El contenido de un tutorial | `frontend/src/features/tours/content.ts` | `frontend/src/features/tours/content.test.ts` |
| Un paso pendiente o su ticket propietario | `frontend/src/features/tours/pending.ts` | `frontend/src/features/tours/content.test.ts` (`RECONCILIATION` + catálogo = inventario) |
| Un anclaje de tutorial (`data-tour-id`) | `frontend/src/features/tours/anchors.ts` y el `data-tour-id` publicado por la vista | `frontend/tests/anchors.test.tsx`, `frontend/src/features/tours/targets.test.ts` |
| El motor de tutoriales (estado, colocación, oferta) | `frontend/src/features/tours/machine.ts`, `placement.ts`, `offer.ts`, `registry.ts`, `TourOverlay.tsx`, `TourHelp.tsx` | `machine.test.ts`, `placement.test.ts`, `offer.test.ts`, `registry.test.ts`, `frontend/src/features/tours/TourProvider.test.tsx`, navegador real en `frontend/e2e/tours.mjs` |
| Una prueba unitaria | `frontend/tests/*.tsx` (vista o componente completo) o junto al módulo (`frontend/src/**/*.test.ts`) | `npm test` |
| Una prueba E2E | `frontend/e2e/*.mjs` (+ su script en `frontend/package.json`) | El propio arnés: `node e2e/<fichero>.mjs` con código de salida real |

## 4. Fronteras del cliente y su prueba

Estas prohibiciones son la razón de ser de la migración: el cliente **pinta**, el servidor **decide**.

| Frontera | Regla que la mantiene | Prueba que la hace cumplir |
|---|---|---|
| El cliente no calcula decisiones ni elige fuentes | No existe `decide(`, `evaluate(` ni `resolveAction(` en el cliente; la acción sólo se compara y etiqueta en `frontend/src/presentation/` a partir del `DecisionOut` del contrato | `tests/unit/test_architecture_dependencies.py::test_client_never_reimplements_a_decision` |
| Sólo se habla con `/api/v1` a través de `frontend/src/api` | Ningún fichero fuera de `frontend/src/api` escribe una ruta `/api/v1` ni usa `fetch(`/`XMLHttpRequest` (las pruebas y `frontend/src/mocks` están excluidos a propósito) | `tests/unit/test_architecture_dependencies.py::test_client_only_reaches_the_api_through_the_api_layer` |
| Un solo origen, sin URL absolutas | `frontend/src/api/client.ts` pide rutas relativas con `credentials: 'same-origin'`; en producción el artefacto lo sirve `src/aigate/api/frontend.py` | `tests/unit/test_api_frontend.py` y la prueba anterior |
| Nada del servidor se interpreta como HTML o Markdown | React pinta texto: no hay `dangerouslySetInnerHTML` en el cliente y la tarjeta de tutorial muestra texto plano | `frontend/tests/trafico.test.tsx` («pinta los datos del backend como texto y nunca como HTML») |
| El estado de dominio vive en React Query, no en copias propias | `frontend/src/app/queryClient.ts` fija la política (0 reintentos en mutaciones, 1 en lecturas); el único uso de `localStorage` es el progreso de tutoriales, por navegador | `frontend/src/app/queryClient.test.ts`, `frontend/src/features/tours/storage.test.ts` |
| Los mocks no entran en producción | `frontend/src/mocks` se carga con `import()` dinámico sólo en el servidor de desarrollo, el worker lo sirve un middleware y `resolveMockMode` **falla** si un build lleva `VITE_AIGATE_MOCK` | `npm run check:mock`, `frontend/src/mocks/mode.ts` |
| Una sola interfaz: no vuelve un segundo camino | No existe un paquete de compatibilidad que reexporte casos de uso | `tests/unit/test_architecture_dependencies.py::test_no_compatibility_console_package_remains` |

## 5. Contrato de la API

| Comando | Qué hace |
|---|---|
| `npm run gen:api` | Deriva `frontend/src/api/generated/schema.d.ts` de la instantánea versionada `src/aigate/api/openapi-v1.json` con `openapi-typescript` (`frontend/scripts/gen-api.mjs`). Salida determinista: mismo contrato, mismo fichero. |
| `npm run check:api` | Dos comprobaciones: (1) la instantánea describe la aplicación —la resuelve el backend, `python -m aigate.api.contract`—; (2) los tipos corresponden a la instantánea. Falla con código 1 si hay deriva o si no se puede comprobar (`frontend/scripts/check-api-drift.mjs`, `frontend/scripts/openapi-source.mjs`). |
| `npm run check:mock` | Valida forma (cada cuerpo contra el esquema de su ruta y código), cobertura (toda ruta servida existe en el contrato) y deriva (`frontend/src/mocks/fixtures/.contract.json`) de los fixtures. |
| `npm run mock:fixtures` | Regenera la huella de los fixtures tras una revisión deliberada. |

Si cambia el contrato: se regenera la instantánea en el backend (`python -m aigate.api.contract --update`), se ejecuta `npm run gen:api`, se revisan los fixtures afectados y se ejecuta `npm run check:mock`. Nunca se edita a mano ni el snapshot ni `schema.d.ts`.

## 6. Artefacto y manifiesto

| Comando | Qué hace |
|---|---|
| `npm run build` | `tsc --noEmit` + `vite build` + `node scripts/build-manifest.mjs`: compila a `frontend/dist` y escribe `frontend/dist/aigate-build.json`. |
| `make bundle` | Lo mismo desde la raíz del repositorio (`cd frontend && npm run build`). Es el único paso que necesita Node. |
| `make bundle-check` | `.venv/bin/python -m aigate.api --check-bundle` (con el `.venv` del proyecto): comprueba integridad y vigencia del artefacto sin Node. Códigos: 0 íntegro, 3 ausente, 4 incoherente, 5 obsoleto. |

El manifiesto (`frontend/scripts/build-manifest.mjs`) declara todos los ficheros del bundle con su
hash y la huella de las fuentes (`sources_sha256`, con el mismo contrato que `SOURCE_FILES`/
`SOURCE_DIRS` de `src/aigate/api/frontend.py`). El servidor recalcula esos hashes antes de servir
nada y rechaza un artefacto incoherente con `503 frontend_incompatible`. `built_at` es el único
campo no reproducible y se puede fijar con `SOURCE_DATE_EPOCH`.

## 7. Pruebas

| Nivel | Dónde | Comando |
|---|---|---|
| Unitaria y de componente (jsdom) | `frontend/src/**/*.test.{ts,tsx}`, `frontend/tests/*.test.{ts,tsx}` | `npm test`, o un fichero desde `frontend/`: `npx vitest run tests/ui.test.tsx` |
| Integración con la API real | `frontend/tests/integration/*.test.tsx` (arranca `python -m aigate.api` sobre una copia del almacén demo: `frontend/tests/integration/server.ts`) | `npm run test:integration` |
| Tipos | — | `npm run typecheck` |
| Estilo | — | `npm run lint`, `npm run format:check` |
| Navegador real (Playwright/Chromium) | `frontend/e2e/*.mjs` | `npm run e2e:visual`, `e2e:tours`, `e2e:traffic`, `e2e:trafico`, `e2e:reglas`, `e2e:simulacion`, `e2e:enforcement`; `node e2e/verificacion.mjs` no tiene script npm |

El arnés de navegador no sustituye el servicio bajo prueba: `frontend/e2e/stack.mjs` arranca el
stack real (`python -m aigate.api` sirviendo `frontend/dist`) sobre una copia del almacén demo, y
`frontend/e2e/support/double_api.py` sirve a los arneses que necesitan respuestas preparadas.
`frontend/e2e/run.mjs` captura 11 estados × 4 viewports, comprueba elementos y textos esperados
(`frontend/e2e/expectations.mjs`) y mide geometría; el criterio es estructural/geométrico, no píxel
a píxel (`docs/refactor/VISUAL_PROTOCOL.md`). Un incumplimiento es un fallo con código distinto de 0.

## 8. Límites conocidos

| Límite | Consecuencia |
|---|---|
| El progreso de tutoriales es **por navegador** (`localStorage`) | No viaja entre equipos ni perfiles; no hay estado de tutorial en el servidor. |
| El artefacto es un producto derivado | Si cambian las fuentes hay que reconstruirlo (`make bundle`); `make bundle-check` avisa con 5 (obsoleto) y el servidor rechaza un artefacto incoherente. `frontend/dist` no se edita nunca a mano. |
| Node sólo se necesita para construir | La ejecución (`make up`, `python -m aigate.api`) no usa Node ni `node_modules`. |
| Las texturas se emiten en el build, no se sirven de una CDN | Si `AIGATE_TEXTURE_DIR` apunta a un directorio sin los tres WebP, el plugin no emite nada y la interfaz usa el degradado y los colores de tokens: se lee igual, sin tejido. `textures.test.ts` impide llegar a ese estado sin darse cuenta. |
| El modo simulado no acredita enforcement | Los datos de `frontend/src/mocks` sólo reproducen la forma del contrato; el aviso fijo lo declara. |
| Windows real no está acreditado | El arranque del producto en Windows es un gap declarado (fila F40, BLOCKED); el cliente no cambia por plataforma. |

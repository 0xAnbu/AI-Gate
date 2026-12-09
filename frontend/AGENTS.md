# AGENTS — cliente React/TypeScript

Guía completa, tablas «quiero cambiar X → archivo Y» y fronteras con su prueba:
`docs/FRONTEND_GUIDE.md`. Esto es el resumen operativo.

## Mapa

| Directorio                                      | Contenido                                                                                                       | Regla                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `src/api/`                                      | Única puerta HTTP: `client.ts`, módulos por área, `narrow.ts`, `generated/schema.d.ts`                          | Nadie más escribe `/api/v1` ni usa `fetch`.                           |
| `src/hooks/`                                    | Hooks de React Query (`useTraffic`, `useRules`, `useSystem`, `useVerification`, `useSourceUpload`, `useReplay`) | Aquí se leen los datos del servidor; las páginas no llaman a `fetch`. |
| `src/presentation/`                             | Funciones puras (etiquetas, tonos, formato)                                                                     | Sin peticiones, sin estado.                                           |
| `src/pages/`, `src/components/`, `src/layouts/` | Vistas y piezas de interfaz                                                                                     | Pintan; no deciden ni hablan HTTP.                                    |
| `src/features/tours/`                           | Motor de tutoriales                                                                                             | El progreso es local al navegador.                                    |
| `src/styles/`                                   | `tokens.css`, `themes/burgundy.css`, `typography.css`, `globals.css`                                            | Sólo aquí hay colores literales.                                      |
| `src/mocks/`                                    | Modo simulado (MSW)                                                                                             | Nunca se importa de forma estática.                                   |
| `tests/`, `tests/integration/`, `e2e/`          | Pruebas jsdom, contra la API real y en Chromium                                                                 | Una prueba nueva va aquí, no en un script suelto.                     |

## Reglas duras

- El cliente **pinta** lo que el servidor decide: prohibido calcular decisiones o elegir fuentes.
- Los tipos salen del contrato: `import type { components } from '../api/generated/schema'`.
  `schema.d.ts` es generado; se regenera con `npm run gen:api`, nunca se edita a mano.
- Los textos del servidor se pintan como texto: nada de `dangerouslySetInnerHTML`.
- Los estados de dominio viven en React Query; `localStorage` es sólo para el progreso de tutoriales.
- Colores y medidas: tokens semánticos, no valores literales en componentes.
- No añadir dependencias sin motivo y sin ticket: el cliente tiene cuatro de ejecución
  (`react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`) más el andamiaje de Vite.
- Idioma de la interfaz y de los comentarios: español, con las etiquetas del baseline.

## Dónde NO tocar

| Zona                                         | Por qué                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `frontend/dist/`                             | Artefacto generado por `npm run build`; lo valida `--check-bundle`.                                  |
| `frontend/src/api/generated/schema.d.ts`     | Derivado de `src/aigate/api/openapi-v1.json`; `npm run check:api` detecta la edición.                |
| `frontend/src/mocks/fixtures/.contract.json` | Huella generada; se regenera con `npm run mock:fixtures`.                                            |
| `src/aigate/**`, `tests/**` (Python)         | Fuera del ámbito del cliente: cambia el contrato, no el cliente, cuando la decisión es del servidor. |
| `package.json` (versiones)                   | Fijadas en lockfile; actualizarlas no es parte de un cambio de interfaz.                             |

## Comandos (desde `frontend/`)

| Comando                                    | Uso                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| `npm run dev` / `npm run dev:mock`         | Desarrollo con la API real (proxy `/api`) o sin backend (MSW, `?mock=<estado>`). |
| `npx vitest run <fichero>`                 | Una prueba concreta, sin la suite entera.                                        |
| `npm run typecheck`                        | `tsc --noEmit`, obligatorio tras tocar tipos.                                    |
| `npm run check:api` / `npm run check:mock` | Deriva del contrato y de los fixtures.                                           |
| `npm run build`                            | `tsc` + `vite build` + manifiesto del artefacto.                                 |
| `npm run lint` / `npm run format:check`    | Estilo.                                                                          |

## Verificación antes de entregar

1. `npm run typecheck` y `npx vitest run tests/<prueba afectada>.test.tsx`.
2. Si tocaste el contrato o los fixtures: `npm run check:api` y `npm run check:mock`.
3. Si tocaste fuentes que van al artefacto: `npm run build` (o deja constancia de que falta).

# Guía del frontend

> Para humanos y agentes. Si vas a cambiar el aspecto o el comportamiento de la consola, este es el mapa. Para el firewall, `docs/BACKEND_GUIDE.md`.

## Regla de oro

Un cambio visual **no toca Python**. Un cambio de backend **no toca React**. Lo vigila `tests/unit/test_architecture_boundaries.py` y lo prueba el artefacto: el servidor se niega a servir un `dist/` que no coincide con su manifiesto.

## Quiero cambiar X, debo editar Y

| Quiero cambiar… | Edito… |
|---|---|
| Colores, superficies, estados semánticos | `frontend/src/styles/tokens.css` |
| Identidad burdeos (tema completo) | `frontend/src/styles/themes/burgundy.css` |
| Texturas y fondos | `frontend/src/styles/themes/burgundy.css` + `frontend/src/assets/` (ver restricción de derechos en su README) |
| Tipografía y escala | `frontend/src/styles/typography.css` |
| Reset y estilos globales | `frontend/src/styles/globals.css` |
| Botones | `frontend/src/components/ui/Button/` (`Button.tsx` + `Button.module.css`) |
| Tarjetas | `frontend/src/components/ui/Card/` |
| Tablas | `frontend/src/components/ui/Table/` |
| Formularios (input, select, multiselect) | `frontend/src/components/ui/{Input,Select,MultiSelect}/` |
| Badges y estados visuales de seguridad | `frontend/src/components/ui/Badge/` + tokens `--color-allow/block/alert/review` |
| Tooltips | `frontend/src/components/ui/Tooltip/` |
| Modales y diálogos | `frontend/src/components/ui/Modal/` |
| Pestañas | `frontend/src/components/ui/Tabs/` |
| Alertas, errores, estados vacíos, carga | `frontend/src/components/ui/{Alert,ErrorMessage,EmptyState,Loading,Spinner,ProgressBar}/` |
| Iconos | `frontend/src/components/ui/Icon/` |
| Menú lateral, cabecera, distribución | `frontend/src/layouts/MainLayout.tsx` + `MainLayout.module.css` |
| Dimensiones del layout (ancho de barra, alturas) | tokens `--sidebar-width`, `--header-height` en `tokens.css` |
| Rutas de la aplicación | `frontend/src/app/router.tsx` |
| Composición de una página | `frontend/src/pages/<área>/<Área>Page.tsx` (solo compone) |
| Lógica de una funcionalidad | `frontend/src/features/<área>/` (api, hooks, components) |
| Cómo se pide un dato al backend | `frontend/src/features/<área>/api.ts` sobre `frontend/src/api/client.ts` |
| Caché e invalidación de consultas | `frontend/src/app/queryClient.ts` + claves de `hooks/` |
| Manejo de errores del contrato | `frontend/src/api/errors.ts` |
| Texto de un mensaje de interfaz | El componente que lo muestra (nunca un diccionario global) |
| Datos simulados de desarrollo | `frontend/src/mocks/` (`npm run dev:mock`) |
| Tutoriales: motor | `frontend/src/features/tours/` (motor) |
| Tutoriales: contenido y pasos | `frontend/src/features/tours/content/` (declarativo) |
| Objetivos de tutorial | atributo `data-tour-id` del componente concreto |

## Estructura

```text
frontend/src/
├── app/          router, providers, QueryClient, ErrorBoundary
├── layouts/      estructura común (barra lateral, cabecera, contenido)
├── pages/        composición; ≤200 líneas
├── features/     una carpeta por funcionalidad: api, types, hooks, components
├── components/
│   ├── ui/       kit genérico: props + callbacks, sin red, sin dominio AIGate
│   └── feedback/ avisos transversales (p. ej. indicador de modo mock)
├── styles/       tokens, tipografía, globals, temas
├── assets/       texturas y estáticos locales
├── api/          cliente tipado, sesión/CSRF, errores, tipos generados del OpenAPI
├── hooks/        hooks compartidos (p. ej. datos de sistema)
├── lib/          utilidades puras (formato, clases, capacidades)
└── mocks/        handlers MSW y arranque del modo simulado
```

## Reglas que no se negocian

1. **El kit no conoce AIGate**: recibe props y emite callbacks; no importa `features/` ni hace `fetch`.
2. **Sin hex fuera de `styles/`**: todo color/espaciado sale de `var(--…)`. Un `grep` de hexadecimales en `features/` o `pages/` debe salir vacío.
3. **Sin `dangerouslySetInnerHTML`** con datos del backend.
4. **Sin estilos inline** salvo dinámica justificada (una posición calculada, por ejemplo).
5. **Ninguna garantía se decide en el navegador**: confirmaciones, conflictos, validación y capacidades vienen del backend con `code` + `fields`.
6. **Consultar no muta**: el refresco de estado es una acción explícita del operador.
7. **Estados inconfundibles**: carga, vacío, error, y los siete estados de verificación son visualmente distintos bajo cualquier tema.

## Cómo se ejecuta

```bash
cd frontend
npm ci
npm run dev          # contra el backend real en 127.0.0.1:8501 (proxy local)
npm run dev:mock     # sin Python, sin helper, sin corpus: datos simulados
npm test             # Vitest + Testing Library
npm run typecheck && npm run lint
npm run build && npm run check:bundle
```

## Contrato

Un solo autor: los esquemas Pydantic del backend. Tras cambiar un esquema:

```bash
npm run snapshot:api && npm run gen:api   # o: npm run check:api para ver la deriva
```

`src/api/generated/schema.d.ts` y `openapi/openapi.json` son artefactos: se regeneran, no se editan a mano. El CI falla si quedan desfasados.

## Pruebas

- Componentes y features: Vitest + Testing Library interceptando **HTTP** (tabla de rutas sobre `fetch` o MSW), nunca módulos internos.
- Se prueba comportamiento observable: qué ve el operador, qué pide al backend con qué cuerpo, y qué muestra ante cada `code` de error.
- Contexto real: `AIGATE_LIVE=1 npx vitest run tests/live-system.test.tsx` valida contra el backend arrancado.

## Despliegue del artefacto

`npm run build` genera `dist/` con `aigate-build.json` (formato 1, `api_version`, sha256 de cada fichero). `dist/` **se versiona** para que un clon limpio funcione sin Node.js. El servidor Python recalcula los hashes y rechaza (`503 frontend_incompatible`) un artefacto editado, incompleto o de otra versión. Nunca edites `dist/` a mano: recompila.

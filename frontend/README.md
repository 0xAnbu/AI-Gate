# AIGate — frontend (consola «abrigo burdeos»)

Presentación React del contrato HTTP local `/api/v1`. Este paquete **no contiene lógica de
negocio**: pinta el estado que declara el backend, recoge intenciones del operador y las envía como
peticiones tipadas. El backend vuelve a comprobar siempre cada precondición.

- Node.js ≥ 22 (probado con 24.11).
- Sin Python para desarrollar: el proxy de Vite reenvía `/api` al backend local.
- Sin red en tiempo de ejecución: texturas, tipografías e iconos se sirven desde el propio paquete.

## Instalación

```bash
cd frontend
npm ci            # instala exactamente lo que fija package-lock.json
```

## Desarrollo contra el backend real

Dos terminales, desde la raíz del repositorio:

```bash
# 1) API local (FastAPI) en 127.0.0.1:8501
.venv/bin/python -m aigate.api --port 8501

# 2) consola en 127.0.0.1:5173
cd frontend && npm run dev
```

`vite.config.ts` publica `http://127.0.0.1:5173` y reenvía `/api` a `http://127.0.0.1:8501` con
`changeOrigin: false`, de modo que el backend ve un `Host` y un `Origin` locales (los exige para
admitir peticiones) y la cookie `aigate_session` viaja en el mismo sitio. Otro destino:

```bash
AIGATE_API_URL=http://127.0.0.1:9000 npm run dev
```

Solo se permiten mutaciones con `Origin` local + cookie de sesión + cabecera `x-aigate-csrf`; el
cliente abre la sesión con `GET /api/v1/session` al arrancar y la renueva una vez si el backend
responde `csrf_invalid`.

> `npm run dev:mock` **no existe todavía**: los datos simulados (MSW) llegan en el ticket #25. No hay
> mocks en las rutas de producción ni datos de ejemplo en la aplicación compilada.

## Comprobaciones

```bash
npm run lint         # eslint (fronteras de dependencia incluidas)
npm run typecheck    # tsc --noEmit, strict
npm test             # vitest run (una pasada, apto para CI)
npm run build        # tsc + vite build + manifiesto dist/aigate-build.json
npm run preview      # sirve dist/ con el mismo proxy que dev
npm run format:check # prettier --check
npm run check:api    # deriva del contrato (no necesita servidor arrancado)
npm run check:bundle # hashes de dist/ contra aigate-build.json
```

Cobertura de pruebas: comportamiento de cada componente del kit (clic, deshabilitado, Escape, foco,
teclado), cliente HTTP (CSRF, códigos y campos de error, renovación de sesión, red), vista de sistema
con respuestas del contrato, coherencia snapshot ↔ tipos generados y coherencia `dist/` ↔ manifiesto.

La prueba `tests/live-system.test.tsx` se ejecuta solo con backend en marcha:

```bash
AIGATE_LIVE=1 AIGATE_DEV_PROXY=http://127.0.0.1:5173/api/v1 npm test
```

## Contrato y tipos

El contrato se versiona como snapshot y los tipos se derivan de él; nunca se escriben a mano.

```bash
npm run snapshot:api  # openapi/openapi.json desde la fábrica Python (sin arrancar el servidor)
npm run gen:api       # src/api/generated/schema.d.ts desde el snapshot
npm run check:api     # falla si snapshot, tipos o backend real difieren
```

`check:api` obtiene el OpenAPI **real** ejecutando `create_app().openapi()` en un proceso Python
nuevo (`.venv/bin/python`, o `AIGATE_PYTHON`), sin abrir puertos. Si no hay intérprete, recurre al
servidor en `AIGATE_API_URL` y, si tampoco responde, **falla**: la deriva nunca se da por buena sin
comprobarla. En CI se ejecuta tras `npm ci`, antes del build.

## Artefacto compilado (`dist/`, versionado)

`dist/` se versiona a propósito: un clon limpio arranca sin Node. Lo sirve el backend.

```bash
npm run build   # escribe dist/ y después dist/aigate-build.json
npm run check:bundle
```

`dist/aigate-build.json` es el índice que consume el servidor:

```json
{
  "bundle_format": 1,
  "api_version": "v1",
  "name": "aigate-console",
  "built_at": "2026-01-01T00:00:00Z",
  "files": { "index.html": "<sha256>", "assets/index-abc12345.js": "<sha256>" }
}
```

`files` cubre todos los ficheros de `dist/` salvo el propio manifiesto, con rutas relativas y sha256
en minúsculas. No se edita a mano: `npm run check:bundle` (y `tests/bundle.test.ts`) recalcula los
hashes y falla si algo no cuadra. Reconstruir es la única forma admitida de cambiarlo.

## Sistema de diseño

```
src/styles/
├── tokens.css            escala tipográfica, espaciado, radios, medidas, transiciones, capas
├── globals.css           reinicio mínimo y superficie de fondo
├── typography.css        texto base, utilidades y `textcloth`
└── themes/burgundy.css   paleta, sombras, degradados y texturas (único archivo con colores nuevos)
```

Los componentes consumen **solo** variables semánticas (`--color-allow`, `--surface`, `--texture-card`,
`--radius-card`, `--spacing-md`, `--layout-sidebar-width`, …). Un tema nuevo es un archivo nuevo en
`themes/`; no se toca ningún componente. Los significados de seguridad son estables: `allow`
(permitido/comprobado), `block` (bloqueo/fallo), `alert` (alerta/incierto), `review` (revisión
pendiente), `info` (información/navegación). El color nunca es la única señal: siempre hay texto y/o
icono.

Texturas: copias locales byte a byte de `src/aigate/dashboard/static/*.webp`, con restricción de
derechos (D-059). Ver `src/assets/README.md` para la limitación y cómo sustituirlas sin publicar los
originales.

## Estructura

```
src/
├── app/          composición: providers, router, error boundary
├── layouts/      estructura común (menú, cabecera, navegación, contenido, estado global)
├── pages/        composición de layouts + componentes por vista
├── components/ui/  kit visual reutilizable (props + callbacks, sin red)
├── api/          cliente del contrato, errores tipados y tipos generados
├── hooks/        enlaces React Query con el contrato
├── lib/          utilidades puras (clases, formato, presentación de estados)
├── styles/       tokens, globales, tipografía y temas
└── assets/       texturas locales (fallback no redistribuible)
```

`features/` se creará cuando llegue la primera funcionalidad (tráfico, reglas, enforcement…) con su
estructura propia; hoy no hay nada que agrupar y no se crean carpetas vacías.

Desviaciones deliberadas de la estructura de REFACTOR.md §4: se añade `lib/` para utilidades puras
compartidas y `components/feedback/` no se crea porque `ui/{Alert,ErrorMessage,Loading,EmptyState}`
ya cubre la realimentación. `mocks/` llega con #25.

## Fronteras que no se cruzan

- Los componentes de `components/ui` no importan `api/`, `hooks/` ni el router (lo impone eslint).
- Nadie usa `dangerouslySetInnerHTML`: todo dato del backend se pinta como texto de React.
- Nadie llama a `fetch` fuera de `src/api/` (lo impone eslint).
- El frontend no lee el sistema de archivos, no ejecuta comandos y no decide garantías de seguridad.

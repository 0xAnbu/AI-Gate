# AGENTS.md — reglas del frontend

Ámbito: todo lo que hay bajo `frontend/`. El backend vive en `src/aigate/` y tiene sus propias
reglas; desde aquí no se edita.

## Frontera de edición

- Cambios **solo visuales** (color, textura, espaciado, tipografía, sombras, radios, medidas) se
  hacen en `src/styles/`. Nunca en componentes.
- Cambios de estructura de una vista: `src/pages/<vista>/` (y su `*.module.css`).
- Cambios de estructura común: `src/layouts/`.
- Componentes reutilizables: `src/components/ui/<Nombre>/{Nombre.tsx,Nombre.module.css,Nombre.test.tsx}`.
- Transporte y tipos: `src/api/`. Los tipos de `src/api/generated/schema.d.ts` **nunca** se editan a
  mano: `npm run gen:api`.
- `dist/` es artefacto versionado: solo se regenera con `npm run build`. Jamás se edita ni se
  escribe a mano `dist/aigate-build.json`.
- Nada fuera de `frontend/` (ni `src/aigate/`, ni `docs/`, ni `tests/`, ni `.github/`) se modifica
  desde este paquete.

## Prohibiciones

1. **Sin lógica de negocio.** El frontend no decide si una operación es admisible, no calcula
   garantías de seguridad y no deduce capacidades: representa lo que declara el contrato.
2. **Sin acceso al sistema.** Nada de `fs`, `child_process`, rutas del servidor, comandos ni acceso
   directo al helper privilegiado. En el navegador no existe y en pruebas está prohibido simularlo.
3. **Sin `fetch` fuera de `src/api/`.** Los componentes reciben datos por props; las páginas usan los
   hooks de `src/hooks/`.
4. **Sin `dangerouslySetInnerHTML`.** Todo dato del backend se pinta como texto de React.
5. **Sin estilos en línea**, salvo valores dinámicos justificados (por ejemplo el ancho de una barra
   de progreso). Los colores no se escriben en componentes: solo variables del tema.
6. **Sin datos simulados en rutas de producción.** Los mocks llegan con MSW en el ticket #25 y viven
   fuera del camino real.
7. **Sin dependencias nuevas** sin justificarlo; el kit de UI es propio a propósito.
8. **Sin componentes de `ui/` que importen `api/`, `hooks/` o el router** (lo comprueba eslint).

## Comandos obligatorios antes de dar algo por terminado

Desde `frontend/`:

```bash
npm run check:api      # snapshot + tipos al día con el backend real
npm run lint
npm run typecheck
npm test               # vitest, una pasada
npm run build          # incluye el manifiesto de dist/
npm run check:bundle   # hashes de dist/ coherentes
npm run format:check   # prettier
```

Si cambia el contrato del backend: `npm run snapshot:api && npm run gen:api` y después los comandos
anteriores.

## Convenciones

- TypeScript `strict` con `noUncheckedIndexedAccess`; nada de `any` ni de `as` para leer datos
  externos (los datos del backend se validan o se estrechan antes de usarse).
- Nombres y textos de interfaz en español; identificadores de código en inglés.
- Un componente = una carpeta con lógica, estilos y prueba. La prueba es de comportamiento (roles,
  texto, teclado), nunca de nombres de clase.
- Los estados de seguridad conservan su significado y se acompañan siempre de texto y/o icono:
  `allow`, `block`, `alert`, `review`, `info`.
- Texturas: no se publican ni se envían a servicios externos (restricción de derechos, ver
  `src/assets/README.md`).

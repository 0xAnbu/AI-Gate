# Tutoriales interactivos de la consola — E10 (motor React)

Sistema de onboarding **contextual, opcional y modular** para la consola: spotlight sobre elementos
reales, tarjetas junto al elemento, progreso persistido en el navegador y centro de ayuda.

> El motor de la consola heredada (contenido declarativo en Python, runtime en `st.iframe` y
> selectores internos del motor anterior) se retiró en T17: su descripción histórica está en
> `docs/refactor/BASELINE.md`. Este documento describe lo que se ejecuta hoy.

## 1. Piezas

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Contenido | `frontend/src/features/tours/content.ts` | Catálogo publicado: los **10 tutoriales / 88 pasos** con su funcionalidad, vista y objetivo. Es lo único que se toca para cambiar tutoriales publicables. |
| Pendiente declarado | `frontend/src/features/tours/pending.ts` | Pasos y objetivos del inventario que aún no tienen anclaje publicado, con su ticket propietario. `RECONCILIATION` + `content.ts` suman el inventario; un paso no puede desaparecer en silencio. |
| Anclajes | `frontend/src/features/tours/anchors.ts` | Inventario de `data-tour-id` que el shell publica de verdad y cuándo existe cada uno (`always` / `conditional`). |
| Registro | `frontend/src/features/tours/registry.ts` | Valida el catálogo y resuelve el objetivo de cada paso a un `data-tour-id`; sin selectores de motor. |
| Motor | `frontend/src/features/tours/machine.ts`, `placement.ts`, `targets.ts`, `useTourGeometry.ts` | Máquina de estados, colocación de tarjeta y spotlight, espera y medida del objetivo, teclado y accesibilidad. |
| Persistencia | `frontend/src/features/tours/storage.ts` | Progreso por navegador (`localStorage`); no viaja al servidor. |
| Montaje | `frontend/src/features/tours/TourProvider.tsx`, `TourOverlay.tsx`, `TourHelp.tsx` | Overlay, tarjeta, centro de ayuda, oferta y bloqueo de clics no declarados. |
| Pruebas | `frontend/src/features/tours/*.test.ts`, `frontend/tests/anchors.test.tsx`, `frontend/e2e/tours.mjs` | Coherencia, unicidad, anclajes publicados y recorrido real en Chromium. |

## 2. Añadir o modificar un tutorial

1. Elige el elemento real y dale un `data-tour-id` estable en la vista, declarado en
   `anchors.ts` con su condición de existencia (`always` / `conditional`).
2. Añade la entrada al catálogo (`content.ts`): `id`, `level`, `title`, `section`, `summary`,
   `view` y sus pasos (`title`, `section`, `target`, `reach`, `note`). Si el objetivo todavía no se
   publica, el paso va a `pending.ts` con su ticket propietario: no se inventa un tutorial.
3. Ejecuta:

```bash
cd frontend
npm test -- tours                                   # contenido, anclajes y máquina de estados
node e2e/tours.mjs --evidence-dir ../../.aigate-evidence/T18/e2e/tours   # recorrido real en Chromium
```

4. La matriz de cobertura funcionalidad → tutorial → paso la mantiene `content.test.ts`: un paso sin
   objetivo registrado o una funcionalidad sin tutorial hace fallar la prueba.

## 3. Verificación

| Qué | Cómo |
|---|---|
| Coherencia y cobertura del contenido | `npm test -- tours` (`content.test.ts`, `targets.test.ts`) |
| Máquina de estados, colocación y oferta | `machine.test.ts`, `placement.test.ts`, `offer.test.ts`, `registry.test.ts` |
| Navegador real | `node e2e/tours.mjs` (87 de 88 pasos; `r-conflict` exige un 409 real, registrado en `DEFERRED.md`) |

## 4. Limitaciones

- El progreso es **por navegador** (`localStorage`): no viaja entre equipos ni entre perfiles.
- No hay tutoriales para elementos que no existen en el estado actual: se explican con tarjeta
  centrada y se marcan como condicionales.
- Los clics automáticos son solo los declarados como seguros (abrir desplegables/diálogos, cambiar de
  pestaña o de vista); cualquier otro clic está bloqueado durante el paso.

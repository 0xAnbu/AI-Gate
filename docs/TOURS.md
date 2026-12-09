# Tutoriales interactivos de la consola — E10 (motor React)

Sistema de onboarding **contextual, opcional y modular** para la consola: spotlight sobre elementos
reales, tarjetas junto al elemento, progreso persistido en el navegador y centro de ayuda.

> El motor de la consola heredada (contenido declarativo en Python, runtime en `st.iframe` y
> selectores internos del motor anterior) se retiró en T17: su descripción histórica está en
> `docs/refactor/BASELINE.md`. Este documento describe lo que se ejecuta hoy.

## 1. Piezas

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Contenido | `frontend/src/features/tours/content/tours.json` | Inventario de funcionalidades, los **10 tutoriales / 88 pasos** y sus objetivos. Es lo único que se toca para cambiar tutoriales. |
| Registro de anclajes | `frontend/src/features/tours/registry.ts` | Resuelve el objetivo de cada paso a un `data-tour-id` publicado por la vista; sin selectores de motor. |
| Motor | `frontend/src/features/tours/engine.ts`, `machine.ts`, `placement.ts` | Validación del contenido, máquina de estados, colocación de tarjeta y spotlight, teclado y accesibilidad. |
| Persistencia | `frontend/src/features/tours/storage.ts` | Progreso por navegador (`localStorage`); no viaja al servidor. |
| Montaje | `frontend/src/features/tours/components/TourOverlay/` | Overlay, tarjeta, ayuda y bloqueo de clics no declarados. |
| Pruebas | `frontend/src/features/tours/*.test.ts`, `frontend/e2e/tours.mjs` | Coherencia, unicidad, anclajes y recorrido real en Chromium. |

## 2. Añadir o modificar un tutorial

1. Elige el elemento real y dale un `data-tour-id` estable en la vista.
2. Añade la entrada al registro y al contenido (`tours.json`): `id`, `level`, `title`, `section`,
   `summary`, `view` y sus pasos.
3. Ejecuta:

```bash
cd frontend
npm test -- tours                                   # contenido, anclajes y máquina de estados
node e2e/tours.mjs --evidence-dir ../../.aigate-evidence/T17/e2e/tours   # recorrido real en Chromium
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

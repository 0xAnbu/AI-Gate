# Tutoriales interactivos

> Motor, contenido y objetivos viven en `frontend/src/features/tours/`. El contenido es declarativo y se versiona en el repositorio.

## Arquitectura

```text
features/tours/
├── content/tours.json     contenido declarativo (inventario, tutoriales, pasos, objetivos)
├── types.ts               contrato: Tour, TourStep, TourContent, TourProgress
├── content.ts             carga + validación (ids únicos, markup seguro, cobertura)
├── engine.ts              reductor puro: start / next / prev / close
├── registry.ts            objetivos por data-tour-id y anillo de resaltado
├── storage.ts             progreso versionado en el navegador
├── hooks/useTour.ts       estado y persistencia
└── components/TourOverlay overlay accesible: tarjeta del paso + resaltado
```

Separación estricta: el motor no sabe pintar, el overlay no decide nada, y el contenido no sabe de React.

## Cobertura

El inventario declarado tiene **87 funcionalidades** y **10 tutoriales**; `coverage()` lo expone y las pruebas lo verifican:

```bash
cd frontend && npx vitest run src/features/tours
```

La cobertura ya no se genera con un script de Python: el JSON es la fuente de verdad y su validación es una prueba.

## Añadir un tutorial

1. Añade el objeto al array `tours` de `content/tours.json` con `id`, `level`, `title`, `section`, `summary`, `view` y `steps`.
2. Cada paso: `id`, `title`, `body` (markup del subconjunto admitido), y opcionalmente `note`, `target`, `click`.
3. Si el paso señala un elemento, pon `data-tour-id="<target>"` en el componente y usa ese mismo valor en `target`.
4. Ejecuta las pruebas: fallan si hay ids duplicados, pasos sin cuerpo o markup no admitido.

No hay que tocar el motor ni el overlay.

## Reglas de seguridad

- El cuerpo del paso se convierte a elementos de React con **lista blanca** (`body.tsx`): sin `dangerouslySetInnerHTML`, sin atributos, sin enlaces. Una etiqueta desconocida se desenvuelve conservando su texto.
- `content.ts` rechaza en la carga `<script>`, `<iframe>`, manejadores inline y `javascript:`.
- Los tutoriales **no ejecutan nada**: no crean, aplican, borran ni envían operaciones. Hay una prueba que falla si el overlay provoca una petición.
- El progreso es estado visual del navegador; no viaja al backend ni influye en ninguna decisión.

## Objetivos estables

Los objetivos son identificadores propios (`data-tour-id`), nunca clases CSS generadas ni estructura interna de una librería. Si un componente se rediseña, el tutorial lo sigue encontrando; si el objetivo no está en la vista actual, el paso se muestra sin resaltado en lugar de romperse.

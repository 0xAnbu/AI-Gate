# Texturas locales (fallback no redistribuible)

Los tres WebP de este directorio son **copias byte a byte** de las texturas de la consola E8
(`src/aigate/dashboard/static/`). Se incluyen aquí solo como **fallback local** para que el
frontend se pueda desarrollar y compilar sin Python, y para conservar la identidad «abrigo
burdeos» sin descargar nada de la red.

| Fichero             | Origen                                                 | SHA-256                                                            |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| `cloth.webp`        | `static/cloth.webp` (WebP 1536×1024, 412 060 B)        | `9fc5d6e25cdb85721c222d25a8fad1e13b3553bf4688f01dd8ff5f044f2fe565` |
| `rose.webp`         | `static/rose.webp` (WebP 1536×1024, 389 384 B)         | `d9fec2858bd3be5d10161f1c771986b9fa0195ab06e9648051deb8660c8d7991` |
| `metric-cloth.webp` | `static/metric-cloth.webp` (WebP 1536×1024, 574 676 B) | `0915bd74f5742397213219122f5bd852a9e86ac2d99ea575464f3560ac5d34e8` |

Manifiesto completo (dimensiones, tratamiento y diferencia de recodificación) en
`src/aigate/dashboard/assets.json`; criterio estético en `docs/DESIGN_SYSTEM.md` §2.

## Restricción de derechos (D-059)

La **distribución no está autorizada** hasta confirmar los derechos. Uso local aprobado.
Consecuencias prácticas:

- no publiques el árbol del repositorio como paquete redistribuible mientras estos ficheros
  estén incluidos;
- al publicar, sustituye únicamente estos tres ficheros por recursos propios o con licencia
  acreditada, conservando nombres y proporciones;
- no los subas a CDN, ni los incrustes en documentación pública, ni los envíes por red: la
  aplicación los sirve desde su propio `dist/`.

## Cómo sustituir los originales sin publicarlos

1. Sustituye el contenido de `src/assets/cloth.webp`, `rose.webp` y `metric-cloth.webp` por tus
   propios recursos, manteniendo el nombre y la proporción 3:2.
2. Alternativa para desarrollo: apunta las variables de tema a las texturas del backend con
   `--texture-cloth-source: url('/api/v1/static/cloth.webp')` en `src/styles/themes/burgundy.css`
   — o cualquier otra URL local — sin tocar ningún componente.
3. Los componentes nunca referencian estos ficheros por ruta: solo consumen las variables
   `--texture-*` del tema. Cambiar el tema cambia las texturas.

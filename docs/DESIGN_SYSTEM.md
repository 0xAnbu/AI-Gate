# DESIGN SYSTEM — «Abrigo burdeos» (SPA única)

> Fuente estética: la demo aprobada y las capturas congeladas del baseline (ADR-10 en
> `docs/refactor/DECISIONS.md`), no el prototipo externo. Implementación vigente:
> `frontend/src/styles/tokens.css` (escala, medidas y geometría de texturas),
> `frontend/src/styles/themes/burgundy.css` (colores, sombras y superficies; **único tema**),
> `frontend/src/styles/typography.css`, `frontend/src/styles/globals.css` y los CSS Modules de
> `frontend/src/components/{ui,shell}/` y `frontend/src/layouts/`. Evidencias visuales:
> `docs/evidence/e8/`. Protocolo de comparación: `docs/refactor/VISUAL_PROTOCOL.md`.

## 1. Concepto

La consola está «cortada» de un abrigo peludo burdeos: el tejido es el material predominante de
**todas** las superficies (fondo, menú, cabecera, tarjetas, paneles, filas, botones, campos,
pestañas, insignias, diálogos y avisos). Cada superficie usa un recorte, escala, posición y
oscurecimiento distintos del mismo tejido, de modo que ninguna repite exactamente el mismo
fragmento. La legibilidad la dan capas oscuras locales; los estados usan color **y** texto/icono.

No es: una aplicación negra con acentos burdeos, un dashboard estándar, una interfaz de neón ni una
imagen de fondo detrás de componentes genéricos.

## 2. Texturas

Tres imágenes del abrigo, servidas como `/assets/textures/*.webp`: `cloth.webp`, `rose.webp` y
`metric-cloth.webp`. Viven versionadas en `frontend/src/assets/` (una sola copia), las declara
`frontend/src/styles/themes/burgundy.css` (`--texture-cloth-source`, `--texture-rose-source`,
`--texture-metric-source`) y el plugin `aigate-textures` de `frontend/vite.config.ts` las emite al
compilar (en desarrollo las sirve su propio middleware). La ruta de recursos que la API publica del
bundle es `/assets/{path}` (`src/aigate/api/frontend.py`).

| Textura | Fichero | Original | SHA-256 |
|---|---|---|---|
| `--texture-cloth-source` | `frontend/src/assets/cloth.webp` | WebP 1536×1024, 412 060 B | `9fc5d6e25cdb85721c222d25a8fad1e13b3553bf4688f01dd8ff5f044f2fe565` |
| `--texture-rose-source` | `frontend/src/assets/rose.webp` | WebP 1536×1024, 389 384 B | `d9fec2858bd3be5d10161f1c771986b9fa0195ab06e9648051deb8660c8d7991` |
| `--texture-metric-source` | `frontend/src/assets/metric-cloth.webp` | WebP 1536×1024, 574 676 B (PNG del prototipo a WebP q95 por el límite de 1 MiB del hook de ficheros grandes) | `0915bd74f5742397213219122f5bd852a9e86ac2d99ea575464f3560ac5d34e8` |

| Aspecto | Estado real |
|---|---|
| Origen de los WebP | `frontend/src/assets/`; se puede apuntar a otro directorio con `AIGATE_TEXTURE_DIR` |
| Prueba que lo vigila | `frontend/tests/textures.test.ts`: los tres ficheros existen, son WebP reales y conservan el SHA-256 de esta tabla; si faltan, el build emitiría un SPA sin tejido |
| Emisión en el build | `npm run build` produce `frontend/dist/assets/textures/*.webp`; el manifiesto `frontend/dist/aigate-build.json` registra los hashes de todos los ficheros del artefacto y `sources_sha256` |
| Sin texturas | La capa textil no se pinta y quedan el degradado y el color de superficie de cada componente: la consola se lee igual, sólo sin tejido (`burgundy.css`, comentario de cabecera) |
| Peticiones externas | Ninguna: sin CDN ni Base64 por componente. Medido en `docs/evidence/e8/web-security.txt` (tráfico del recorrido) |

**Derechos (D-059).** Uso local aprobado; distribución no autorizada hasta confirmar los derechos.
Para una distribución: mantener paleta, jerarquía, componentes e iconos, y sustituir las texturas
por recursos propios o con licencia acreditada. No exportar el árbol actual como paquete público.
La exposición histórica del repositorio la gestiona el propietario; este documento no reescribe
ramas ni promete eliminar copias externas.

## 3. Tokens

Dos ficheros y ninguna excepción: **sólo** `tokens.css` y `themes/burgundy.css` pueden contener
valores literales. Todo componente consume nombres semánticos.

| Fichero | Contenido |
|---|---|
| `frontend/src/styles/tokens.css` | Tipografía, espaciado, radios, medidas de layout (`--layout-*`), transiciones y geometría de cada capa textil (`--texture-size-*`, `--texture-position-*`) |
| `frontend/src/styles/themes/burgundy.css` | Colores, sombras, degradados, fuentes de textura y su composición (`--overlay-*`); se cambia de tema sustituyendo este archivo |

Paleta vigente (valores del tema):

```css
--color-background: #17090d;  --color-surface: #1f0a12;  --color-surface-raised: #210d14;
--color-ink: #f7e6e9;  --color-ink-muted: #d9b9c2;  --color-line: #c7859638;
--color-allow: #cfe8d1;  --color-block: #ffd0da;  --color-alert: #f6dcb8;
--color-review: #f6dcb8; --color-info: #f3d9e1;
```

Puntos de corte del layout (en `@media`, no como variable): 1180 px (menú y contenido compactos),
970 px (menú de iconos), 700 px (una columna). Mínimo soportado: 1024×768; no hay rediseño móvil,
sólo degradación controlada.

## 4. Tipografía e iconos

Familia `Inter, ui-sans-serif, system-ui, …` sin descarga: si Inter no está instalada se usa la del
sistema. Escala declarada en `--font-size-*` (de `--font-size-micro: 10px` a
`--font-size-hero: 34px`), con los textos secundarios subidos 1–2 px respecto al prototipo. Títulos
y cifras grandes con la clase de texto recortado sobre el tejido; textos pequeños en color sólido.

Iconos: los trazados lineales de la demo (`shield`, `grid`, `rules`, `activity`, `alert`, `log`,
`network`, `ban`, `check`, `chevron`, `refresh`, `search`) con trazo 1,55 px, dibujados como **SVG en
línea** con `currentColor` en `frontend/src/components/ui/Icon/Icon.tsx`. Son decorativos por
contrato: llevan `aria-hidden` y el texto que los acompaña es el que informa.

## 5. Superficies

Cada superficie es un componente con su CSS Module y su juego de tokens: el fondo general con
`--texture-background`, el menú con `--texture-sidebar`, la cabecera de página con `--texture-card`,
los paneles con `--texture-panel` y `--texture-panel-side`, las métricas con `--texture-metric`, los
botones con `--texture-button`, los campos con `--texture-field`, los diálogos con `--texture-dialog`
y las filas de tabla con `--texture-row` / `--texture-row-alt`.

| Superficie | Dónde | Textura · escala · posición |
|---|---|---|
| Fondo | `frontend/src/styles/globals.css` (`body`) | `--texture-background` + `--overlay-background`, cover, fija |
| Menú lateral | `frontend/src/layouts/Sidebar.module.css` | `--texture-sidebar` · `auto 125%` · `24% 40%` · `--overlay-sidebar` |
| Enlace activo | `Sidebar.module.css` | `--texture-card-alt` 430 px + `--overlay-nav-active`, barra rosada de 3 px |
| Marca de la barra | `Sidebar.module.css` | `--texture-brandmark` 330 px · `86% 22%` |
| Tarjeta de estado del lab | `Sidebar.module.css` | `--texture-card-alt` 480 px · `11% 72%` + `--overlay-node` |
| Cabecera de página | `components/shell/PageHero/PageHero.module.css` | `--texture-card` cover + `--overlay-hero`, `50% 39%` |
| Tarjetas de métrica | `components/shell/MetricsStrip/MetricsStrip.module.css` | `--texture-metric` (ver §6) |
| Paneles | `components/ui/Panel/Panel.module.css` (variante `default`) | `--texture-panel` · 1350 px · `37% 70%` · `--overlay-panel` |
| Panel lateral | `Panel.module.css` (variante `side`) | `--texture-panel-side` · 820 px · `83% 75%` · `--overlay-panel-side` |
| Panel de política | `Panel.module.css` (variante `policy`) | `--texture-panel` · 950 px (posición del cuerpo: `37% 70%`) |
| Panel de eventos | `Panel.module.css` (variante `events`) | `--texture-panel` · 1450 px (posición del cuerpo: `37% 70%`) |
| Cabecera de panel | `Panel.module.css` (`.head`) | `--texture-panel-side` 790 px + `--overlay-panel-head`; la posición cambia por variante (`71% 21%`, `45% 88%`, `90% 88%`) |
| Filas de tabla | `components/ui/DataTable/DataTable.module.css` | `--texture-row` / `--texture-row-alt` (1100 px) + `--overlay-row`, `35% 20%` / `80% 50%` / `15% 88%` |
| Campos y paginación | `components/ui/Form/Form.module.css`, `Pagination/Pagination.module.css` | `--texture-field` 530 px bajo `--overlay-field` |
| Diálogos | `components/ui/Dialog/Dialog.module.css` | `--texture-dialog` 850 px `32% 50%` + `--overlay-dialog` |
| Avisos | `components/ui/Callout/` | `--color-*-surface` con borde semántico |
| Insignias y chips | `components/ui/{Badge,Chip}/` | `--texture-badge` (220 px) y `--texture-chip` (380 px) |
| Estados vacíos | `components/ui/States/States.module.css` | `--texture-card-alt` + `--overlay-empty` |

Para una superficie nueva: elegir el prefijo semántico de la familia (`panel-`, `panel-side-`,
`panel-policy-`, `panel-events-`, `hero-`), añadir sus tokens en `tokens.css`/`burgundy.css` si
faltan y consumir el componente existente (`Panel`, `PageHero`, `MetricsStrip`) antes de crear uno.

## 6. Las tres tarjetas principales

Las tres usan **la misma imagen** (`--texture-metric`, de `metric-cloth.webp`) con
`background-blend-mode: normal`, `background-repeat: no-repeat` y **sin capa oscura uniforme**. Solo
cambian encuadre y orientación, como en la demo:

| Tarjeta | Escala | Posición | Transformación |
|---|---|---|---|
| 1 | 820 px | `12% 34%` | — |
| 2 | 850 px | `82% 24%` | `scaleX(-1)` |
| 3 | 900 px | `61% 88%` | — |

El contraste se resuelve localmente: sombra de texto en la etiqueta y un fondo discreto
(`--color-surface-note`) solo detrás de las notas. Las cifras son datos reales de la vista (Tráfico:
flujos, decisiones BLOCK, REVIEW/ALERT; Reglas: reglas del borrador, revisión guardada, revisión
efectiva).

## 7. Botones y estados

| Tipo | Implementación | Aspecto |
|---|---|---|
| Secundario | `Button` `variant="secondary"` | `--texture-button` 370 px, `--overlay-button`, borde `--color-line-strong` |
| Principal | `Button` `variant="primary"` | posición `39% 25%`, borde rosado claro |
| Terciario | `Button` `variant="tertiary"` | capa más oscura |
| Acción con efecto de red | variante con borde ámbar `--color-alert` + halo: aplicar, revertir, retirar, resolver, confirmar |
| Hover | CSS Module | `brightness` + `translateY(-1px)` |
| Foco de teclado | `:focus-visible` | contorno 2 px, desplazado |
| Deshabilitado | `disabled` | opacidad reducida, `cursor: not-allowed` |
| Pestañas | `components/ui/Tabs/` | segmentos; la activa con `--texture-chip` 330 px (`55% 9%`) + `--overlay-tab-active` |

Estados semánticos (color + texto + icono):

| Significado | Token | Ejemplos |
|---|---|---|
| Permitido / comprobación correcta | `--color-allow` | `ALLOW`, «ok», «excepción verificada», «conectividad verificada» |
| Bloqueo / fallo | `--color-block` | `BLOCK` (decisión, punto), «bloqueo verificado», «falla» |
| Alerta / revisión / incierto | `--color-alert`, `--color-review` | `ALERT`, `REVIEW`, «histórica», «obsoleto», «bloqueo no verificado» |
| Información / navegación | `--color-info` | «regla instalada: coherente con la revisión», HEAD, efectiva |

«Decisión BLOCK» (insignia con punto), «regla instalada» (insignia rosada con escudo) y «conexión
bloqueada verificada» (insignia sólida con icono) son visualmente distintas.

## 8. Personalización

Los selectores internos del motor retirado (clases y `data-testid` de esa consola) ya no existen en
el producto: cualquier extensión visual se hace por **tokens** (`tokens.css`, `themes/*.css`) y por
las clases de los componentes de `frontend/src/components/ui/`. Un tema nuevo es un archivo en
`frontend/src/styles/themes/` con el mismo vocabulario de nombres; ningún componente se toca.

## 9. Contraste

Método: para cada combinación se toma el píxel del percentil 99 de luminancia de la textura
subyacente (peor caso), se compone con las capas de esa superficie y se calcula la razón WCAG 2.x.
Aproximación: no mide los títulos con relleno recortado sobre textura, que solo se usan a ≥ 17 px en
negrita.

| Texto | Fondo (peor caso) | Razón |
|---|---|---|
| Secundario `--color-ink-muted` | panel (`--overlay-panel` sobre el tejido) | 10,07 |
| Normal | panel | 15,11 |
| Celda / subtexto | fila `--texture-row` | 9,88 / 6,13 |
| Celda | fila `--texture-row-alt` | 13,02 |
| Subtítulo de cabecera | lado oscuro de la cabecera | 13,24 |
| Etiqueta de tarjeta | tela roja **sin** capa | 6,17 |
| Nota de tarjeta | `--color-surface-note` sobre la tela roja | 12,50 |
| Enlace del menú | menú lateral | 13,10 |
| Insignias ALLOW / BLOCK / REVIEW | su fondo | 9,64 / 9,27 / 9,16 |

Todas ≥ 4,5:1 (texto normal).

## 10. Anchos

Puntos de corte: ≤ 1180 px (menú 204 px, cabecera y tarjetas más compactas, acciones de la cabecera
apiladas), ≤ 970 px (menú de iconos de 72 px sin textos), ≤ 700 px (tarjetas en una columna).
Verificado en Chromium a 1440×900 y 1024×768 (`docs/evidence/e8/19-*`).

## 11. Criterios visuales V01–V18

| ID | Evidencia | Resultado |
|---|---|---|
| V01 | `docs/refactor/VISUAL_PROTOCOL.md` (procedencia, condiciones fijas y tolerancias) + arnés visual (`frontend/e2e/run.mjs`: geometría y píxel) | Cumple |
| V02–V05 | `17-comparacion-prototipo.webp` (mismo navegador, regiones equivalentes) + §5–§6 | Cumple: fondo, menú, cabecera y tarjetas con las mismas capas |
| V06 | §7 (hover, foco y deshabilitado medidos con `getComputedStyle`) + capturas | Cumple |
| V07 | `01`, `06`, `11`, `15` | Cumple |
| V08 | `04`, `05` | Cumple |
| V09 | `10`, `13` | Cumple |
| V10 | `09` (obsoleto), `18` (helper no disponible), estados vacíos en `03`/`19` | Cumple |
| V11 | Todas las capturas de ambas vistas | Cumple |
| V12 | Sin usuarios, alertas, gráficos, contadores ni «en directo» ficticios; el menú solo tiene las dos vistas reales | Cumple |
| V13 | §9 | Cumple (método aproximado declarado) |
| V14 / V15 | Capturas a 1440×900 y `19-*` a 1024×768 | Cumple |
| V16 | Todas las capturas tras interacciones y `16` tras recarga | Cumple |
| V17 | `web-security.txt`: sólo `127.0.0.1` y recursos del propio origen | Cumple |
| V18 | Recorrido H.1 completo por clics en el navegador | Cumple |

Valoración honesta: la fidelidad se apoya en las mismas texturas, capas y valores; no se calcula un
porcentaje. Diferencias deliberadas: textos secundarios más grandes y claros, tablas más densas en
columnas, y controles del SPA (selectores, interruptores) en lugar de los del prototipo.

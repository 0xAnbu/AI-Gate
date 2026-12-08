# DESIGN SYSTEM — «Abrigo burdeos» (consola E8)

> Fuente estética: `AIGate-Abrigo-v3.html` (prototipo entregado por el usuario, fuera del
> repositorio). Implementación: `src/aigate/dashboard/aigate.css` (tokens y superficies),
> `theme.py` (iconos y fragmentos HTML), `static/` (texturas). Evidencias visuales:
> `docs/evidence/e8/`. Este documento basta para extender la consola sin reinterpretar el prototipo.


> **Estado (refactor #11).** La consola React es la interfaz de referencia: tokens en
> `frontend/src/styles/` y mapa en `docs/FRONTEND_GUIDE.md`. Este documento describe la
> capa Streamlit, que se conserva como adaptador de compatibilidad mientras dure la
> transición. Los valores de diseño son los mismos: si cambias un token aquí y no allí,
> las dos interfaces divergen y el ticket #28 no podrá cerrarse.
## 1. Concepto

La consola está «cortada» de un abrigo peludo burdeos: el tejido es el material predominante de
**todas** las superficies (fondo, menú, cabecera, tarjetas, paneles, filas, botones, campos,
pestañas, insignias, diálogos y avisos). Cada superficie usa un recorte, escala, posición y
oscurecimiento distintos del mismo tejido, de modo que ninguna repite exactamente el mismo
fragmento. La legibilidad la dan capas oscuras locales; los estados usan color **y** texto/icono.

No es: una aplicación negra con acentos burdeos, un dashboard estándar de Streamlit, una interfaz
de neón ni una imagen de fondo detrás de componentes genéricos.

## 2. Texturas originales

Extraídas de las URLs `data:` del HTML con `scripts/extract_abrigo_assets.py` (orden del CSS del
prototipo). Ninguna se generó ni sustituyó. Manifiesto con dimensiones, formato y SHA-256 en
`src/aigate/dashboard/assets.json`; `--check` comprueba que el repositorio coincide con el HTML.

| Variable del prototipo | Fichero distribuido | Original | Tratamiento | SHA-256 distribuido |
|---|---|---|---|---|
| `--cloth` | `static/cloth.webp` | WebP 1536×1024, 412 060 B, `9fc5d6e2…2fe565` | copia byte a byte | `9fc5d6e25cdb85721c222d25a8fad1e13b3553bf4688f01dd8ff5f044f2fe565` |
| `--rose` | `static/rose.webp` | WebP 1536×1024, 389 384 B, `d9fec285…8d7991` | copia byte a byte | `d9fec2858bd3be5d10161f1c771986b9fa0195ab06e9648051deb8660c8d7991` |
| `.metric:before` | `static/metric-cloth.webp` | PNG RGBA (alfa 255 en todo píxel) 1536×1024, 3 271 831 B, `8abe9971…73b01c` | WebP calidad 95, mismas dimensiones y encuadre (el hook `check-added-large-files` limita a 1 MiB) | `0915bd74f5742397213219122f5bd852a9e86ac2d99ea575464f3560ac5d34e8` |

Diferencia medida de la recodificación: PSNR 40,22 dB, error absoluto medio 1,78/255, color medio
RGB 69,18/7,08/19,05 → 69,35/7,34/18,93. Se sirven con `server.enableStaticServing`
(`/app/static/…`): sin CDN, sin Base64 por componente, sin peticiones externas.

**Derechos (D-059).** Uso local aprobado; distribución no autorizada hasta confirmar los derechos.
GitHub expone las tres texturas desde `e820042`, alcanzable en las ramas públicas `main` y
`entrega-8-consola-web`. Ambas apuntaban a `59fdffe` al comprobarlo, que además contiene
`docs/demo/AIGate-e8-interactive.html` con los mismos tres WebP incrustados byte a byte. Eliminar
un archivo de la punta de una rama no lo elimina del historial público.

Para una distribución, mantener la paleta, jerarquía, componentes e iconos; separar el perfil
Abrigo local (texturas originales, HTML incrustado y capturas que las muestran) del paquete
redistribuible. Sustituir solo las texturas por recursos propios o con licencia acreditada y
regenerar el HTML y las capturas desde el perfil distribuible. No exportar el árbol actual como
paquete público. Gestionar aparte la exposición histórica con el propietario del repositorio;
este cierre no reescribe ramas ni promete eliminar copias externas.

## 3. Tokens

```css
--ink: #f7e6e9;  --muted: #d9b9c2 (prototipo #c5a5ae, aclarado por contraste);
--line: #c7859638;  --green: #b7d6bc;  --red: #ffc1cc;  --gold: #e5c4a0;
--shadow: 0 12px 32px #08000472;  --radius: 15px;  --navw: 238px;  color-scheme: dark;
```

Tema de Streamlit (`.streamlit/config.toml`): base oscura, primario `#e7a3b6`, fondo `#17090d`,
fondo secundario `#2a0f18`, texto `#f7e6e9`, borde `#c7859638`.

## 4. Tipografía e iconos

Familia del prototipo `Inter, ui-sans-serif, system-ui, …` (sin descarga: si Inter no está
instalada se usa la del sistema). Escala del prototipo con los textos secundarios subidos 1–2 px
(10→11–12 px). Títulos y cifras grandes con `textcloth` (texto recortado sobre `--rose` con una
capa clara al 63–88 %); textos pequeños en color sólido claro.

Iconos: los `<symbol>` lineales del prototipo (`shield`, `grid`, `rules`, `activity`, `alert`,
`log`, `network`, `ban`, `check`, `chevron`, `refresh`, `search`), trazo 1,55 px. Como `st.html`
elimina `<svg>`, se dibujan como **máscara CSS** (`mask-image` con el SVG original en una URL
`data:`) sobre `currentColor` (`theme.icon`, clase `.ic`). Los iconos de los botones nativos son
Material Symbols de Streamlit (incluidos en su frontend, sin red).

## 5. Superficies (capas `--fabric`, `--scale`, `--pos`, `--shade`, `--shade2`, `--transform`)

| Superficie | Selector | Tejido · escala · posición · sombras |
|---|---|---|
| Fondo | `[data-testid=stApp]` | `linear-gradient(115deg,#100509c9,#240c14b8 48%,#100509d9)` + `--rose`, cover, fijo (idéntico al prototipo) |
| Menú lateral | `stSidebarContent` | `--cloth` · `auto 125%` · `24% 40%` · `#25091070`→`#12050bd9` |
| Enlace activo | `.st-key-nav-active-*` | `--rose` 430 px + `linear-gradient(105deg,#9b3b5760,#34101a75)`, barra rosada de 3 px |
| Tarjeta de estado del lab | `.node` | `--rose` · 480 px · `11% 72%` |
| Cabecera | `.st-key-hero-*` | tres capas del prototipo: `90deg #1d070de0→#2c0915a0→#24071336`, `0deg #19070d91→transparent`, `--cloth` cover `50% 39%` |
| Tarjetas principales | `.metric` | ver §6 |
| Paneles | `.st-key-panel-*` | `--cloth` · 1350 px · `37% 70%` · `#19090de0`→`#14070be9` |
| Panel lateral | `.st-key-panel-side-*` | `--rose` · 820 px · `83% 75%` |
| Panel de política | `.st-key-panel-policy-*` | `--cloth` · 950 px · `15% 40%` |
| Panel de eventos | `.st-key-panel-events-*` | `--cloth` · 1450 px · `74% 13%` |
| Cabecera de panel | `.panel-head` | `--rose` 790 px con `90deg #3b0d1a8c→#1d080fc4`, posición por variante |
| Filas de tabla | `.tablewrap tbody tr` | alternan `--rose` y `--cloth` (1100 px) con degradado horizontal oscuro, posiciones `35% 20%` / `80% 50%` / `15% 88%` |
| Campos | `[data-baseweb=input|select|textarea]` | `--rose` 530 px bajo `#17070cdd` |
| Diálogos | `div[role=dialog]` | `--rose` 850 px `32% 50%` bajo `#290b16b8`→`#18070dec`, fondo `#080105bb` con desenfoque |
| Avisos (`st.alert`, `.callout`) | `stAlertContainer`, `.callout` | capa oscura con borde semántico |

Los paneles son **contenedores nativos con clave** (`st.container(key="panel-…")`), así los
controles reales viven dentro de la superficie textil. Para una superficie nueva: elegir el prefijo
(`panel-`, `panel-side-`, `panel-policy-`, `panel-events-`, `hero-`) y empezar con
`theme.panel_head(...)`.

## 6. Las tres tarjetas principales

Las tres usan **la misma imagen PNG original** (`metric-cloth.webp`) con `filter: none`,
`background-blend-mode: normal`, `background-repeat: no-repeat` y **sin capa oscura uniforme**.
Solo cambian encuadre y orientación, como en el prototipo:

| Tarjeta | Escala | Posición | Transformación |
|---|---|---|---|
| 1 | 820 px | `12% 34%` | — |
| 2 | 850 px | `82% 24%` | `scaleX(-1)` |
| 3 | 900 px | `61% 88%` | — |

El contraste se resuelve localmente: sombra de texto en la etiqueta y un fondo discreto
(`#2a050ea8`) solo detrás de las notas. Las cifras son datos reales de la vista (Tráfico: flujos,
decisiones BLOCK, REVIEW/ALERT; Reglas: reglas del borrador, revisión guardada, revisión efectiva).

## 7. Botones y estados

| Tipo | Aspecto |
|---|---|
| Secundario (`stBaseButton-secondary`) | `--rose` 370 px, `#3a101ab8`→`#260a12b8`, borde `#d994ab6a` (prototipo `.btn`) |
| Principal (`-primary`, `-primaryFormSubmit`) | `#a1445d4a`→`#53132778`, posición `39% 25%`, borde `#ecb3c4a8` (`.btn.primary`) |
| Terciario | capa más oscura (`.btn.ghost`) |
| Acción con efecto de red (`.st-key-net-*`) | borde ámbar `#e5c4a0` + halo: aplicar, revertir, retirar, resolver, confirmar |
| Hover | `filter: brightness(1.23)`, `translateY(-1px)` (medido en navegador) |
| Foco de teclado | contorno 2 px `#edb3c2`, desplazado 3 px (`:focus-visible`, medido) |
| Deshabilitado | opacidad 0,5, `cursor: not-allowed` (medido) |
| Pestañas (`stTab`) | segmentos del prototipo; la activa con `--rose` 330 px |

Estados semánticos (color + texto + icono):

| Significado | Color | Ejemplos |
|---|---|---|
| Permitido / comprobación correcta | verde `#cfe8d1` | `ALLOW`, «ok», «excepción verificada», «conectividad verificada» |
| Bloqueo / fallo | rojo claro `#ffd0da` | `BLOCK` (decisión, punto), «bloqueo verificado» (icono prohibido, borde sólido), «falla» |
| Alerta / revisión / incierto | ámbar `#f6dcb8` | `ALERT`, `REVIEW`, «histórica», «obsoleto», «bloqueo no verificado» |
| Información / navegación | rosa `#f3d9e1` | «regla instalada: coherente con la revisión» (icono escudo), HEAD, efectiva |

«Decisión BLOCK» (insignia con punto), «regla instalada» (insignia rosa con escudo) y «conexión
bloqueada verificada» (insignia sólida con icono) son visualmente distintas.

## 8. Personalización de Streamlit (fijada a `streamlit==1.67.0`)

Selectores internos usados por `aigate.css`; comprobados en Chromium con esa versión. Si se
actualiza Streamlit, repetir el recorrido visual de `docs/DASHBOARD.md` §10.

| Selector | Para qué |
|---|---|
| `[data-testid=stApp]`, `stMain`, `stMainBlockContainer`, `stHeader`, `stToolbar`, `stDecoration`, `stStatusWidget` | Fondo, márgenes, ocultar barra superior |
| `stSidebar`, `stSidebarContent`, `stSidebarUserContent`, `stSidebarHeader`, `stSidebarCollapseButton`, `stSidebarResizer`, `stLayoutWrapper` | Menú lateral fijo de 238 px y tarjeta inferior |
| `stPageLink`, `stPageLink-NavLink` + `.st-key-nav-active-*` | Navegación con estado activo |
| `.st-key-<clave>` | Superficies con controles reales dentro (paneles, cabecera, acciones de red) |
| `stBaseButton-*`, `stButton` | Botones textiles (38 px de alto, 9/14 de relleno, 13 px) |
| `stSelectbox [role=group]`, `stMultiSelect [role=group]`, `stTextInput [role=group]`, `stNumberInputContainer`, `stWidgetLabel` | Campos: 40 px de alto, radio 8, mismo degradado textil que el prototipo; etiquetas de 12,5 px |
| `stNumberInputStepDown`, `stNumberInputStepUp` | Flechas del campo numérico reducidas (24 px) para que el control mida 40 px |
| `stSelectboxDropdown`, `stSelectboxVirtualDropdown`, `stMultiSelectDropdown`, `[role=listbox]`, `[role=option]` | Desplegables y opciones (react-aria), con el aspecto de `.ms-pop`/`option` del prototipo |
| `stMultiSelectTagsContainer` (+ `> [role=group]` disuelto con `display: contents`) y `span[data-tag]` | Etiquetas del multiselect como `.tag` (chip de 12 px) dentro de la caja `.ms-btn` |
| `stMultiSelect > div > [role=group]::after`, `stSelectbox > div > [role=group]::after` | Caret de 8 px del prototipo (se oculta el icono grande de Streamlit) |
| `stTabs [role=tablist]`, `stTab` | Pestañas segmentadas |
| `stExpander`, `stAlertContainer`, `stAlertContent*`, `stJson`, `stCode`, `stForm`, `stFileUploaderDropzone`, `stDialog`, `div[role=dialog]`, `stToast`, `stButtonGroup` | Resto de componentes |

El multiselect tiene tres nodos distintos que hay que tratar por separado: la caja
(`> div > [role=group]`), el contenedor de etiquetas (`stMultiSelectTagsContainer`, cuyo
`[role=group]` interior se disuelve para no pintar una segunda caja) y los chips
(`span[data-tag]`). El panel (`stMultiSelectDropdown`) se estiliza como `.ms-pop` y sus filas
como `label` del prototipo.

Los campos de Streamlit 1.67 se pintan con **react-aria** (`[role=group]`, `label[data-testid=stWidgetLabel]`,
`[data-testid=stNumberInputContainer]`), no con BaseWeb: las reglas `[data-baseweb=…]` de E8 quedaron
muertas y se sustituyeron por sus equivalentes (2026-12-07). Al actualizar Streamlit hay que
volver a comprobar las medidas (alto de campo 40 px, botón 38 px, etiqueta 12,5 px) porque la
maqueta del prototipo depende de ellas.

Decisiones de implementación: tablas como HTML del prototipo (`theme.table`) para conservar filas
textiles e insignias, con selección por `selectbox` y paginación (`st.dataframe` dibuja en canvas y
no admite estas superficies); estilos inyectados en cada ejecución con `st.html("<style>")`; las
opciones de un `selectbox` con clave usan etiquetas constantes (Streamlit no las reetiqueta en
reruns).

## 9. Contraste

Método: para cada combinación se toma el píxel del percentil 99 de luminancia de la textura
subyacente (peor caso), se compone con las capas de esa superficie y se calcula la razón WCAG 2.x.
Aproximación: no mide los títulos `textcloth` (relleno recortado sobre textura), que solo se usan a
≥ 17 px en negrita.

| Texto | Fondo (peor caso) | Razón |
|---|---|---|
| Secundario `#d9b9c2` | panel (`#19090de0` sobre `--cloth`) | 10,07 |
| Normal `#f8e6eb` | panel | 15,11 |
| Celda `#f6e2e8` / subtexto `#d3aeba` | fila `--rose` (`#2c101aa8`) | 9,88 / 6,13 |
| Celda `#f6e2e8` | fila `--cloth` (`#210b14c4`) | 13,02 |
| Subtítulo de cabecera `#ecd2da` | lado oscuro de la cabecera | 13,24 |
| Etiqueta de tarjeta `#fbe4ea` | tela roja **sin** capa | 6,17 |
| Nota de tarjeta `#ffe9ee` | `#2a050ea8` sobre la tela roja | 12,50 |
| Enlace del menú `#ecd3da` | menú lateral | 13,10 |
| Insignias ALLOW / BLOCK / REVIEW | su fondo | 9,64 / 9,27 / 9,16 |

Todas ≥ 4,5:1 (texto normal).

## 10. Anchos

Puntos de corte del prototipo: ≤ 1180 px (menú 204 px, cabecera y tarjetas más compactas, acciones
de la cabecera apiladas), ≤ 970 px (menú de iconos de 72 px sin textos), ≤ 700 px (tarjetas en una
columna). Verificado en Chromium a 1440×900 y 1024×768 (`docs/evidence/e8/19-*`).

## 11. Criterios visuales V01–V18

| ID | Evidencia | Resultado |
|---|---|---|
| V01 | `assets.json` + `extract_abrigo_assets.py --check` + `test_original_textures_are_served_locally…` | Cumple |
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
| V17 | `web-security.txt`: 200 peticiones, solo 127.0.0.1 y `data:` | Cumple |
| V18 | Recorrido H.1 completo por clics en el navegador | Cumple |

Valoración honesta: la fidelidad se apoya en las mismas texturas, capas y valores; no se calcula un
porcentaje. Diferencias deliberadas: textos secundarios más grandes y claros, tablas más densas en
columnas, controles nativos de Streamlit (selectores, interruptores) re-estilizados en lugar de los
del prototipo.

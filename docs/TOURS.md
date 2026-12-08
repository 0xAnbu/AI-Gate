# Tutoriales interactivos de la consola — E10


> **Estado (refactor #11).** La consola React es la interfaz de referencia: tokens en
> `frontend/src/styles/` y mapa en `docs/FRONTEND_GUIDE.md`. Este documento describe la
> capa Streamlit, que se conserva como adaptador de compatibilidad mientras dure la
> transición. Los valores de diseño son los mismos: si cambias un token aquí y no allí,
> las dos interfaces divergen y el ticket #28 no podrá cerrarse.
Sistema de onboarding **contextual, opcional y modular** para la consola de AIGate: spotlight
sobre elementos reales, tarjetas junto al elemento, progreso persistido en el navegador y centro
de ayuda. Este documento es la referencia para añadir, modificar o borrar tutoriales.

- Inventario y matriz de cobertura: [`TOUR_COVERAGE.md`](TOUR_COVERAGE.md) (generado).
- Verificación en navegador real: `scripts/tour_browser_check.py` → `docs/evidence/tour/`.

## 1. Piezas

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Contenido | `src/aigate/dashboard/tour_content.py` | Inventario de funcionalidades, registro de selectores (`data-tour-id` → CSS), clics permitidos y los **10 tutoriales / 88 pasos**. Es lo único que se toca para cambiar tutoriales. |
| Motor | `src/aigate/dashboard/tour.py` | Valida el contenido (ids, selectores, cobertura), lo serializa y monta el runtime. |
| Runtime | `src/aigate/dashboard/tour_runtime.js` | Overlay, spotlight, tarjeta, navegación, teclado, accesibilidad, persistencia y centro de ayuda. Se ejecuta en el documento de la consola. |
| Estilos | `src/aigate/dashboard/aigate.css` (§ tutoriales) | Apariencia con los tokens del sistema visual «Abrigo»; nada de colores nuevos. |
| Montaje | `src/aigate/dashboard/app.py` | `tour.render()` una vez por ejecución. |
| Pruebas | `tests/unit/test_dashboard_tour.py`, `scripts/tour_browser_check.py` | Coherencia y cobertura; recorrido real en Chromium. |

## 2. Cómo se ejecutan los tutoriales

`tour.render()` monta un `st.iframe` de 1 px **fuera del flujo visual** con la configuración y el
runtime. En Streamlit 1.67 ese iframe es *same-origin* y ejecuta scripts, así que el runtime
escribe su interfaz en `document` (la página de la consola) y mide los elementos reales.

Por qué este mecanismo y no otro (comprobado en este repositorio): `st.html` con
`unsafe_allow_javascript=True` descarta el `<script>` cuando el cuerpo es grande (la
configuración nunca llegaba al DOM); `st.components.v1.html` está deprecado en 1.67. El iframe
oculto no depende de saneado y funciona con el rerun de Streamlit: el runtime es **idempotente**
—si ya hay una instancia viva, la reutiliza— y se reengancha con `MutationObserver`, porque el
script solo se ejecuta al montarse.

Estados por tutorial (`localStorage["aigate.tours.v1"]`):

| Estado | Significado | Cuándo |
|---|---|---|
| `not_started` | nunca abierto | por defecto |
| `in_progress` | empezado y no terminado, con el paso guardado | al avanzar o cerrar |
| `skipped` | rechazado con «Ahora no» u «Omitir tutorial» | no vuelve a ofrecerse solo |
| `completed` | llegado al final | no vuelve a ofrecerse solo |

Se persiste **solo** en el navegador (no hay datos del operador en el servidor). «Reiniciar todo
el progreso» en el centro de ayuda borra la clave y vuelve a ofrecer el tutorial general.

## 3. Estructura de un paso (contrato declarativo)

```python
_step(
    id="t-source",  # estable y único en todos los tutoriales
    title="De dónde salen los datos",
    body="<p>…</p>",  # HTML mínimo: <p>, <strong>, <em>, <code>
    note=None,  # aviso corto (p. ej. consecuencia)
    section="Tráfico · fuente",  # nombre de sección: «Saltar sección» y cabecera de la tarjeta
    view="trafico",  # vista requerida; el runtime navega si hace falta
    tab=0,  # índice de pestaña en Reglas (0..3) o None
    target="source-select",  # clave de TARGETS (None ⇒ tarjeta centrada)
    position="left",  # auto|right|left|top|bottom|center (con volteo automático)
    interactive=False,  # añade la pista «puedes probarlo aquí»
    wait_for="[class*='st-key-…']",  # paso de práctica: avanza cuando aparece el elemento
    prepare=["[data-testid='stExpander'] summary"],  # solo selectores de SAFE_CLICKS
    cleanup=["[data-testid='stDialog'] button[aria-label='Close']"],
    fallback="skip",  # center (por defecto) o skip si el objetivo no existe
    covers=("t-source",),  # ids de INVENTORY que este paso explica
)
```

Reglas que el motor valida (`tour.problems()`; la suite falla si algo no cuadra):

1. `id` de paso único en todo el sistema; `id` de tutorial único.
2. `level` ∈ {1, 2, 3}; los de nivel 2 tienen `view` y hay uno por vista.
3. Máximo 18 pasos por tutorial (evita el monolito).
4. `target` debe existir en `TARGETS`; `prepare`/`cleanup` deben estar en `SAFE_CLICKS`.
5. **Toda funcionalidad de `INVENTORY` debe aparecer en algún `covers`.**

## 4. Identificadores estables (`data-tour-id`)

El registro `TARGETS` asocia cada clave lógica con selectores CSS, por orden de preferencia. Solo
se usan:

- clases `st-key-<key>` que Streamlit genera desde `key=` (`[class*='st-key-panel-sim']`),
- `data-testid` estables de Streamlit (`stTabs`, `stDialog`, `stSidebar`),
- el propio botón de ayuda (`#aigate-tour-root .tour-help`).

Nunca rutas posicionales, textos visibles ni `nth-child`. Al resolver un objetivo, el runtime
estampa `data-aigate-tour-target="<clave>"` para que el resto del sistema (y las pruebas) usen
`[data-aigate-tour-target=...]` como identificador estable. Las claves dinámicas de la aplicación
(`go_<conf_id>`, `resolve_<op_id>`, `f_time_<huella>`) se abordan por su **contenedor** de key fija
(`net-confirm`, `net-resolve`, `panel-sim`).

## 5. Añadir un tutorial nuevo

1. Comprueba que el elemento tiene `key=`; si no, añádelo en la vista (una línea, sin cambiar el
   diseño) o busca un contenedor estable.
2. Si el destino es nuevo, añade una entrada en `TARGETS` y otra en `INVENTORY`.
3. Añade el tour a `TOURS` con `id`, `level`, `title`, `section`, `summary`, `view` y sus pasos.
4. Ejecuta:

```bash
.venv/bin/python scripts/tour_matrix.py        # regenera la matriz de cobertura
.venv/bin/python -m pytest -q tests/unit/test_dashboard_tour.py
.venv/bin/python scripts/tour_browser_check.py # recorrido real (~75 s, requiere Chromium)
```

5. Revisa la captura `docs/evidence/tour/02-paso1.webp` y actualiza el estado en
   `docs/PROJECT_STATUS.md` si el cambio es material.

## 6. Modificar o borrar

- **Texto**: edita `title`/`body`/`note`. Mantén el tono: qué es, para qué sirve, cómo se usa,
  cuándo resulta útil y qué consecuencia tiene. Sin repetir lo que ya dice la interfaz.
- **Orden**: mueve el paso dentro de su `steps`. El progreso guardado usa el índice, así que un
  reordenado puede reanudar en otro sitio; es aceptable (el usuario puede reiniciar).
- **Borrar un paso**: elimina el paso y reparte sus `covers` entre pasos existentes; la suite
  falla si algo queda sin cubrir. Si la funcionalidad desaparece de la aplicación, quita también
  su entrada de `INVENTORY` y de `TARGETS`.
- **Clics**: si un paso necesita abrir un desplegable o un diálogo, añade el selector a
  `SAFE_CLICKS` **solo** si es inocuo (abrir/cerrar). Nunca acciones con efecto (aplicar,
  revertir, borrar, enviar). La verificación de navegador comprueba que ningún `prepare`/`cleanup`
  quede fuera de esa lista.

## 7. Controles de navegación y comportamiento

| Control | Comportamiento |
|---|---|
| Siguiente / Anterior | avanza o retrocede un paso; `→`/`←` con el foco en la tarjeta |
| Saltar sección | salta al primer paso de otra sección; si no hay, finaliza |
| Omitir tutorial | cierra y marca `skipped` |
| Finalizar | cierra y marca `completed` |
| ✕ y `Esc` | cierra y deja `in_progress` en el paso actual (reanudable) |
| Progreso | «Paso N de M», porcentaje y nombre de sección |
| «?» | menú: tutorial de esta sección · flujos de trabajo · centro de ayuda |

Nunca bloquea: el elemento resaltado sigue siendo usable, el overlay solo cubre lo que rodea al
objetivo, `Esc` sale siempre y ninguna acción de la aplicación se ejecuta desde el tutorial.

Contexto dinámico: si el paso requiere otra vista, el runtime pulsa el enlace del sidebar y espera
la ruta; si requiere otra pestaña de Reglas, la selecciona y espera `aria-selected`. Si el objetivo
no aparece (permisos, datos o estado), el paso se explica con la tarjeta centrada (`fallback`) o se
salta (`fallback="skip"`), sin errores.

Accesibilidad: `role="dialog"` + `aria-modal` + `aria-labelledby`, foco que entra en la tarjeta en
cada paso, trampa de foco con `Tab`, región `aria-live="polite"` que anuncia paso y título, cierre
con `Esc`, botones con `aria-label`, contraste de los tokens existentes y `prefers-reduced-motion`
respetado (sin transiciones).

## 8. Verificación

| Qué | Cómo |
|---|---|
| Coherencia de contenido | `pytest tests/unit/test_dashboard_tour.py` (14 pruebas) |
| Cobertura | `scripts/tour_matrix.py --check` (la suite lo ejecuta) |
| Navegador real | `scripts/tour_browser_check.py` (24 comprobaciones, capturas y JSON) |
| Sin regresiones | `make check`, `pre-commit run --all-files` |

`scripts/tour_browser_check.py` arranca la consola con almacenes temporales (no toca
`var/policy` ni `var/console`), abre Chromium por CDP, limpia el progreso y recorre: oferta de
primer acceso, inicio, siguiente/anterior, spotlight sobre el sidebar, salto de sección, `Esc` y
reanudación, persistencia tras recargar, centro de ayuda, finalizar, omitir, navegación entre
vistas y pestañas, apertura del editor (modal), objetivo ausente, teclado, foco, semántica
accesible, 88 pasos sin desbordamiento ni solapamiento, ventana de 390×844, movimiento reducido,
clics seguros, errores de JavaScript y huella de los datos del operador.

## 9. Limitaciones

- El progreso es **por navegador** (localStorage): no viaja entre equipos ni entre perfiles.
- No hay tutoriales para elementos que no existen en el estado actual (p. ej. `resolve_<op>` o
  `ap_rebind`): se explican con la tarjeta centrada y se marcan como condicionales.
- Los diálogos se abren con clics seguros declarados; si Streamlit cambia el selector de cierre,
  el paso siguiente deja el diálogo abierto (el usuario puede cerrarlo con `Esc`/✕ sin quedar
  atrapado). La comprobación de navegador detecta esa regresión.
- Los selectores dependen de `streamlit==1.67.0` (igual que el resto del sistema visual): al
  actualizar Streamlit hay que repetir `scripts/tour_browser_check.py`.
- El iframe del runtime está oculto fuera del flujo; si en el futuro se desactiva la ejecución de
  scripts same-origin, el motor deja de montarse y la consola sigue funcionando sin tutoriales.

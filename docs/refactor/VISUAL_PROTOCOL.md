# Protocolo de captura visual de la consola

Referencia de las capturas que acreditan paridad visual durante la migración. Fija **condiciones**
y **tolerancias**; no describe el diseño, solo cómo se fotografía la consola real para que dos
capturas del mismo estado y SHA sean comparables byte a byte.

Baseline de referencia: `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c` (`origin/main` congelado).
Autoridad de diseño vigente: las capturas **congeladas** de `T00/visual` (medidas sobre el baseline
`1f8e06b`) más `docs/evidence/e8/` y `docs/DESIGN_SYSTEM.md`. La demo interactiva
`docs/demo/AIGate-e8-interactive.html` era esa autoridad en el baseline y se retiró con la consola
heredada en T17; su sustitución está registrada en `DEFERRED.md` y en `FINAL_REPORT.md` §16. La
PR #29 no es referencia visual ni funcional.

## 1. Objeto

- Se captura la consola **ejecutándose** con el servidor único del producto —
  `python -m aigate.api --port N` sobre el artefacto compilado `frontend/dist` (mismo origen y
  puerto, ver `docs/ARCHITECTURE.md`) —, nunca el HTML de la demo ni capturas de la PR #29. En el
  baseline la misma consola se arrancaba con `python -m aigate.dashboard`; las capturas congeladas
  de `T00` se tomaron así y no se regeneran.
- Vistas de nivel superior: las dos del producto — `Tráfico` (`/trafico`) y `Reglas` (`/reglas`),
  declaradas en `frontend/src/app/router.tsx` y `frontend/src/app/navigation.ts`. Una vista nueva
  solo se captura cuando existe en el código, y entonces se añade aquí primero.
- Estados adicionales: solo los alcanzables de forma determinista con datos versionados del repo
  (§4). Lo que exige helper privilegiado, laboratorio userns, modelo E5, corpus privado o reloj se
  documenta como hueco, no se captura.

## 2. Condiciones fijas

| Elemento | Valor |
|---|---|
| Viewports | 1920×1080, 1440×900, 1280×720, 1024×768 |
| DPR | 1 (`--force-device-scale-factor=1`, `deviceScaleFactor: 1`) |
| Zoom | 100 % (`visualViewport.scale` = 1) |
| Movimiento | `prefers-reduced-motion: reduce`, `animation`/`transition` anulados por hoja inyectada |
| Navegador | Chromium headless de Playwright; la versión exacta se registra en el manifiesto |
| Argumentos | `--force-device-scale-factor=1 --force-color-profile=srgb --disable-gpu --hide-scrollbars --disable-lcd-text --font-render-hinting=none --disable-font-subpixel-positioning --disable-smooth-scrolling --num-raster-threads=1 --disable-partial-raster --disable-checker-imaging --disable-threaded-animation --disable-threaded-scrolling` (nada de `--deterministic-mode` ni `--run-all-compositor-stages-before-draw`: retienen los frames y los clics sintéticos caducan) |
| Locale / TZ | `es-ES` / `UTC` (servidor y navegador) |
| Esquema | `dark` (el único tema del SPA: `frontend/src/styles/themes/burgundy.css`) |
| Formato | PNG sin pérdida, recorte de viewport, `scale: "css"` → el IHDR coincide con el viewport |
| Cursor / foco | `caret: "hide"`, animaciones desactivadas |
| Fuentes | las del sistema, sin descargar nada; se registra `fc-match sans-serif` y la huella de `fc-list` |

## 3. Datos deterministas

1. Demo pública generada por el propio repo: `python scripts/demo_walkthrough.py prepare` (captura real con
   `tcpdump` + `zeek` en `unshare -rnm`, sin privilegios). Aporta, entre otros artefactos, el
   almacén `var/demo/policy` con las revisiones `r0001`, `r0002` y un borrador de dos reglas.
2. Ese almacén se **copia** a un directorio de estado externo y la consola arranca con
   `AIGATE_POLICY_STORE`, `AIGATE_CONSOLE_DIR` y `AIGATE_LAB_RUN_DIR` apuntando ahí: el árbol del
   repositorio no se escribe y `git status --porcelain` queda vacío.
3. Fuente de tráfico: `fixture:events-lab-e7.json` (6 eventos, intervalo fijo, revisión `r0002`).
   Sin bundle en `models/flow-classifier/`, MONITOR es determinista por diseño.
4. Sin helper: `Contexto de ejecución · NOT_RUNNING` y las operaciones de red muestran su motivo.
5. La huella del almacén copiado se registra en el manifiesto: regenerar la demo cambia
   `created_at` y por tanto la huella, así que dos capturas comparables reutilizan el mismo almacén.

## 4. Estados capturados

| id | Vista | Estado | Cómo se alcanza |
|---|---|---|---|
| `trafico-default` | Tráfico | Inicial: fuente fixture, filtros vacíos, una página, replay sin arrancar | carga de `/` |
| `trafico-filtro` | Tráfico | Filtro `Protocolo=udp` (chip y pie «1 de 6 eventos») | multiselect `f_protocol` |
| `trafico-detalle` | Tráfico | Panel «Detalle del evento» del primer evento | selectbox `detail_event`, primera opción real |
| `trafico-detalle-traza` | Tráfico | Igual con «Traza de evaluación» desplegada | expander del panel de detalle |
| `trafico-ayuda` | Tráfico | Centro de ayuda de tutoriales (superposición) | `.tour-help` → «Centro de ayuda» |
| `reglas-borrador` | Reglas | Pestaña «Borrador y reglas» | pestaña 0 |
| `reglas-simulacion` | Reglas | Pestaña «Simulación» sin ejecutar | pestaña 1 |
| `reglas-simulacion-impacto` | Reglas | «Simular borrador» ejecutado (impacto) | pestaña 1 + `sim_run` |
| `reglas-aplicacion` | Reglas | Pestaña «Aplicación» sin helper | pestaña 2 |
| `reglas-historial` | Reglas | Pestaña «Historial» (r0001 → r0002) | pestaña 3 |
| `reglas-editor` | Reglas | Diálogo «Regla del borrador» | «Nueva regla» (`new_rule`) |

Detalles de interacción que hay que respetar:

- Se entra por `/` y se pulsa el enlace del sidebar de la vista inactiva: abrir una ruta de página
  en frío deja a Streamlit mostrando su aviso «Page not found».
- La página por defecto (Tráfico) monta su contenedor de navegación como `st-key-nav-idle-`
  **sin sufijo**; la vista inactiva se localiza con `[class*='st-key-nav-idle-reglas']`. No se
  depende de clases con hash (`st-emotion-cache-*`) ni de `data-testid` internos de Streamlit más
  allá de los documentados (`stMultiSelect`, `stSelectbox`, `stTabs`, `stDialog`, `stExpander`).
- Los selectbox de Streamlit 1.67 son react-aria: el control es `input[role="combobox"]` y el
  desplegable se abre con `ArrowDown`.

## 5. Tolerancias

- **Byte a byte**: dos capturas del mismo estado y SHA deben tener el mismo `sha256`. No hay
  tolerancia de píxeles distinta de cero.
- Si la comparación falla, se publica el recuento y el porcentaje de píxeles distintos para
  localizar la causa, y se corrige el origen (dato dinámico, animación, cursor, foco, orden de
  carga). **No** se relaja el umbral ni se reescriben capturas ya publicadas.
- Cada imagen se valida además por sí misma: IHDR igual al viewport, peso > 10 KiB, imagen no
  vacía (≥ 64 colores distintos en clave de 12 bits y color dominante ≤ 95 % del área), DPR 1,
  zoom 1, `prefers-reduced-motion` activo y `document.getAnimations().length === 0`.
- El manifiesto (`manifest.json`) registra por captura: fichero, vista, estado, viewport, URL,
  `sha256`, bytes, dimensiones, colores distintos, condiciones medidas y máscaras aplicadas.
- Antes de disparar la captura se esperan dos condiciones, ambas necesarias para la igualdad byte a
  byte: `document.fonts.status === "loaded"` (sin ella las métricas del texto y los glifos de icono
  cambian) y una **firma de layout estable** (posición de paneles, pestañas y altura del contenedor
  principal idéntica en dos muestras separadas 150 ms; sin ella la tira de pestañas puede asentar
  1-2 px más tarde y desplazar la captura).

## 6. Máscaras

Máscaras **solo** para regiones cuyo contenido es el instante de ejecución; se aplican durante la
captura (no hay post-proceso) con color fijo `#ff00ff`:

| id | Selector | Motivo |
|---|---|---|
| `footer-stamp` | `.footer > span:nth-child(2)` | Imprime «actualizado `<reloj>`»: `LoadedSource.loaded_at` es `datetime.now(UTC)` |
| `source-loaded-at` | `.st-key-panel-side-source dl.kv dt:text-is("Cargada") + dd` | El mismo `loaded_at` en la fila «Cargada» del panel «Fuente y modo» |
| `simulation-stamp` | `.st-key-panel-sim dl.kv dt:text-is("Simulado") + dd` | `sim["at"]`: el reloj de pared del instante en que se pulsó «Simular borrador» |

Reglas para añadir una máscara: (1) el contenido debe depender del reloj o de una fuente externa,
no del código ni de los datos versionados; (2) se enmascara el valor, nunca el panel completo;
(3) se justifica en esta tabla en el mismo cambio que la introduce. Todo lo demás se compara sin
máscara.

## 7. Qué es dinámico y cómo se trata

| Elemento | Trato |
|---|---|
| `loaded_at` (pie y «Cargada») | enmascarado (§6) |
| Replay histórico (`rp_start`/`rp_pause`) | no se arranca: se captura su estado inicial, porque reproduce con `run_every=1.0` |
| Estado del helper | no se consulta: se captura el estado del primer acceso (`Helper sin consultar`) |
| Avisos efímeros y ofertas de tutorial | se descartan antes de capturar (la oferta se rechaza pulsando «Ahora no», como una persona) |
| Scroll | fijado a 0 o al panel del estado que se documenta |

## 8. Reproducción

```bash
# 1. datos deterministas (idempotente)
python scripts/demo_walkthrough.py prepare

# 2. captura: arranca la consola en un puerto libre de 127.0.0.1, captura y la cierra
node <evidencia>/capture.mjs --out <evidencia>/visual

# 3. repetición y comparación byte a byte
node <evidencia>/capture.mjs --out <evidencia>/visual-repeat
node <evidencia>/capture.mjs --compare <evidencia>/visual <evidencia>/visual-repeat
```

El arnés arranca y cierra la consola, espera `GET /api/v1/system/health == 200`, comprueba que el puerto deja
de aceptar conexiones y sale con código ≠ 0 ante cualquier comprobación fallida. Las capturas y el
manifiesto son evidencia efímera del ticket: no se versionan en el repositorio, y las texturas del
abrigo (derechos sin confirmar, D-059) no se distribuyen.

## 9. Huecos conocidos

- **Paginador**: la captura por defecto sigue con una sola página (`PAGE_SIZE = 25` y la fuente
  por defecto tiene 6 eventos). El fixture `fixtures/policy/events-lab-wide.json` (30 eventos,
  cinco rondas de las mismas sondas) sí publica más de una página: lo usa el tutorial de Tráfico
  antes de señalar el paginador y es el estado que hay que capturar para verlo.
- **Estados con helper real** (`VERIFIED`, `MISMATCH`, `STALE`, aplicación, rollback, rebind,
  verificación de conectividad): exigen helper privilegiado o laboratorio userns
  (`make dashboard-lab`); quedan fuera de la captura sin privilegios.
- **Fuente cargada y replay privado** (`FICHERO CARGADO`, `REPLAY HISTÓRICO`, chip `LAB_DEMO`): la
  captura arranca sin ficheros cargados para no escribir estado mutable.
- **Evidencia ML**: el bundle del clasificador se versiona en `models/flow-classifier/`, así que la
  captura puede mostrar el estado con modelo; sin él (instalación sin el artefacto) la tarjeta
  aparece en su estado «sin modelo», que es el del baseline.
- **Bajo el pliegue**: la captura recorta el viewport (dimensiones exactas); los estados cuyo
  objetivo está más abajo se capturan desplazando el contenedor hasta el panel correspondiente.
- Esto fija el baseline ejecutable; la paridad con el diseño aprobado se mide en tickets
  posteriores, no aquí.

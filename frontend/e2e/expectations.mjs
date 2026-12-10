/**
 * Manifiesto de expectativas del arnés visual: qué exige cada estado, derivado del baseline.
 *
 * Es la única fuente de veredicto. No hay textos libres que puedan absolver un estado: si un
 * elemento obligatorio falta, aparece un texto que no debe existir, las etiquetas de un panel se
 * desordenan o una medida de geometría se sale del rango, el arnés sale con código ≠ 0.
 *
 * Procedencia de cada expectativa:
 *  - `src/aigate/dashboard/rules.py` (funciones `_draft_tab`, `_simulation_tab`, `_apply_tab`,
 *    `_history_tab`, `rule_editor` y `render`) para las superficies de Reglas;
 *  - `src/aigate/dashboard/traffic.py` para las de Tráfico;
 *  - `src/aigate/dashboard/aigate.css` para la geometría y los textos de ayuda.
 *
 * Cada estado declara:
 *  - `status`: `implemented` (se compara con la captura del T00) o `not-implemented-by-design`
 *    (la superficie pertenece a un ticket posterior: se declara, no se simula).
 *  - `present` / `absent`: selectores CSS que deben existir / no existir.
 *  - `text`: cadenas que deben aparecer en el texto del documento.
 *  - `absentText`: cadenas que **no** pueden aparecer en el texto del documento.
 *  - `absentNode`: textos que no pueden ser el contenido íntegro de ningún elemento (control,
 *    ayuda o insignia inventados que el baseline no tiene en esa superficie).
 *  - `order`: selectores que deben aparecer en ese orden en el documento.
 *  - `sequences`: listas de textos, en orden, entre los elementos que casa `selector` dentro de
 *    `scope` (etiquetas de campos, claves de un `dl`, columnas de una tabla).
 *  - `columns`: conjunto exacto de columnas de una tabla.
 *  - `gaps`: elementos del baseline que el contrato HTTP no publica; se exige que el shell
 *    **declare** el hueco con el texto de `declared` y se registra el ticket que lo posee.
 */

/** Las 12 columnas del baseline (`traffic.COLUMNS`), en su orden. */
export const EVENT_COLUMNS = [
  'Momento (UTC)',
  'Origen',
  'Destino',
  'Proto',
  'Decisión',
  'Regla',
  'Agente / ámbito',
  'Nombre observado',
  'Categoría',
  'Prob. IA (ML)',
  'Dirección',
  'Revisión',
];

export const RULE_COLUMNS = [
  'Regla y motivo',
  'Tipo · acción',
  'Ámbito',
  'Selectores (Y entre filas)',
  'Estado',
];

export const REVISION_COLUMNS = [
  'Revisión',
  'Mensaje',
  'Habilitadas',
  'Digest',
  'Restaurada de',
  'Estado',
];

/**
 * Tamaño de un control portado.
 *
 * Un `flex` mal puesto en un contenedor en columna estira el botón en vertical (148 px medidos
 * frente a 38-40 px del baseline) y una fila mal dimensionada lo comprime hasta partir la etiqueta.
 * El control tiene que conservar el tamaño del baseline en **cada** viewport, así que se mide:
 * alto máximo, alturas iguales dentro del grupo y una sola línea de texto.
 */
const BUTTON_SIZE = (selectors, extra = {}) => ({
  selectors,
  maxHeight: 44,
  tolerance: 2,
  equal: true,
  singleLine: true,
  ...extra,
});

/** Campos del diálogo «Regla del borrador», en el orden del DOM de `rules.rule_editor`. */
export const EDITOR_FIELDS = [
  'Tipo (nivel de precedencia)',
  'Identificador estable',
  'Acción',
  'Ámbito',
  'Otro agente (si «otro»)',
  'Prioridad (menor gana dentro del nivel)',
  'Habilitada',
  'Motivo (obligatorio, visible en cada decisión)',
  'Destino IP/CIDR',
  'Puertos de destino',
  'Protocolo',
  'Dirección',
  'Dominio (SNI o HTTP Host)',
  'Categoría',
  'Confirmo que, si dejo todos los selectores vacíos, la regla cubre todo su ámbito',
];

/** Claves del panel «Revisiones» de `_draft_tab`, en su orden. */
export const REVISIONS_KEYS = [
  'HEAD guardado',
  'Base del borrador',
  'Versión del borrador',
  'Cambios pendientes',
  'Borrador obsoleto',
  'Evaluada en Tráfico',
  'Efectiva (helper)',
  'Correlación',
  'Kernel coherente',
  'Consultado',
];

/**
 * Controles portados que el arnés vigila en toda la vista Tráfico.
 *
 * `styles`, `inputs`, `icons` y `network` existen justamente para que estos defectos no vuelvan:
 * - la zona de arrastre del baseline es un control con **borde discontinuo** y acción «Examinar»,
 *   no un `<input type=file>` nativo con los textos en inglés del navegador;
 * - el `input` real sigue ahí, oculto a la vista pero con tipo `file` y sin deshabilitar;
 * - el replay pide el fotograma al servidor: se comprueba con la petición observada;
 * - los botones del replay llevan los iconos del baseline (`play_arrow`, `pause`, `replay`).
 */
const TRAFICO_CONTROLS = {
  present: [
    '[data-testid="upload-dropzone"]',
    '[data-testid="upload-dropzone"] [data-testid="upload-events"]',
    '[data-testid="upload-dropzone"] [data-icon="upload"]',
  ],
  text: [
    'Cargar eventos (JSON, JSONL o YAML, máx. 5 MiB)',
    'Arrastra el fichero aquí o pulsa «Examinar»',
    'Examinar',
  ],
  styles: [
    {
      selector: '[data-testid="upload-dropzone"]',
      property: 'border-top-style',
      equals: 'dashed',
    },
    // `aigate.css:82,84`: 0,6 rem de cabecera + 14 px de contenido = 22 px arriba; 15 px abajo.
    { selector: 'aside', property: 'padding-top', equals: '22px' },
    { selector: 'aside', property: 'padding-bottom', equals: '15px' },
  ],
  inputs: [{ selector: '[data-testid="upload-events"]', type: 'file', hidden: true }],
  icons: [
    { selector: '[data-testid="rp-start"]', icon: 'play' },
    { selector: '[data-testid="rp-pause"]', icon: 'pause' },
    { selector: '[data-testid="rp-reset"]', icon: 'replay' },
  ],
  network: [{ pathContains: '/api/v1/traffic/replay', min: 1 }],
};

const TRAFICO_BASE = {
  ...TRAFICO_CONTROLS,
  present: [
    ...TRAFICO_CONTROLS.present,
    'nav[aria-label="Operaciones"]',
    '[data-panel="panel-traffic"]',
    '[data-panel="panel-side-source"]',
    '[data-panel="panel-policy-summary"]',
    '[data-panel="panel-events-replay"]',
    '[data-testid="events-table"]',
    '[data-testid="detail-event"]',
    '[data-testid="filter-protocol"]',
    '[data-testid="tour-help"]',
  ],
  text: [
    ...TRAFICO_CONTROLS.text,
    'MODO MONITOR',
    'FIXTURE SINTÉTICO',
    'CONTEXTO NOT_RUNNING',
    'LOOPBACK · SIN PRIVILEGIOS',
    'Conexiones analizadas',
    'Fuente y modo',
    'Resumen de decisiones',
    'Replay histórico',
    'Página 1 de 1',
    'AIGate · AI-aware Network Security Gateway',
  ],
};

const REGLAS_CHIPS = ['BORRADOR v4', 'HEAD r0002', 'EFECTIVA —'];

const REGLAS_HERO = [
  'Control del perímetro',
  'Reglas y revisiones',
  'Nueva regla',
  'Guardar revisión',
  'REGLAS EN EL BORRADOR',
  'REVISIÓN GUARDADA',
  'REVISIÓN EFECTIVA',
  'Borrador y reglas',
  'Simulación',
  'Aplicación',
  'Historial',
];

const RULES_PAGE = {
  present: ['nav[aria-label="Operaciones"]', '[data-testid="tour-help"]'],
  text: [...REGLAS_CHIPS, ...REGLAS_HERO],
  styles: [
    { selector: 'aside', property: 'padding-top', equals: '22px' },
    // `aigate.css:534-535`: a ≤1180 px las acciones del hero se apilan; por encima van en fila.
    {
      selector: '[data-testid="hero-actions"]',
      property: 'flex-direction',
      equals: 'column',
      viewport: { max: 1180 },
    },
    {
      selector: '[data-testid="hero-actions"]',
      property: 'flex-direction',
      equals: 'row',
      viewport: { min: 1281 },
    },
  ],
  // `rules.py:1772,1780`: «Nueva regla» es `:material/add:` y «Guardar revisión» `:material/save:`.
  icons: [
    { selector: '[data-testid="new-rule"]', icon: 'add' },
    { selector: '[data-testid="save-rev"]', icon: 'save' },
  ],
  sizes: [
    BUTTON_SIZE(['[data-testid="new-rule"]', '[data-testid="save-rev"]']),
    // El contenedor mide una fila de botones (≈40 px) o dos apiladas (≈88 px), nunca 300.
    { selectors: ['[data-testid="hero-actions"]'], maxHeight: 92 },
    // Tarjeta del hero: ~170 px en el baseline; con los botones estirados llegaba a ~325 px.
    {
      selectors: ['main section'],
      maxHeight: 200,
      viewport: { max: 1180 },
    },
    {
      selectors: ['main section'],
      maxHeight: 220,
      viewport: { min: 1281 },
    },
  ],
};

export const EXPECTATIONS = {
  'trafico-default': {
    status: 'implemented',
    baseline: 'traffic.render (vista Tráfico, estado inicial)',
    ...TRAFICO_BASE,
    absent: ['[data-testid="rule-editor"]'],
    absentText: [],
    absentNode: [],
    columns: [{ selector: '[data-testid="events-table"]', expected: EVENT_COLUMNS }],
    geometry: { table: '[data-testid="events-table"]', hero: true, metrics: true },
  },
  'trafico-filtro': {
    status: 'implemented',
    baseline: 'traffic.render · filtro Protocolo=udp',
    present: TRAFICO_BASE.present,
    absent: ['[data-testid="rule-editor"]'],
    text: [...TRAFICO_BASE.text, '1 de 6 eventos (filtrados / total)', '1 filtrados'],
    absentText: ['6 de 6 eventos (filtrados / total)'],
    absentNode: [],
    columns: [{ selector: '[data-testid="events-table"]', expected: EVENT_COLUMNS }],
    geometry: { table: '[data-testid="events-table"]', hero: true, metrics: true },
  },
  'trafico-detalle': {
    status: 'implemented',
    baseline: 'traffic · panel «Detalle del evento»',
    ...TRAFICO_CONTROLS,
    present: [
      ...TRAFICO_CONTROLS.present,
      '[data-panel="panel-events-detail"]',
      '[data-testid="trace"]',
    ],
    absent: [],
    text: [
      ...TRAFICO_CONTROLS.text,

      'Detalle del evento',
      'Evidencia determinista',
      'Evidencia ML',
      'Clasificación de la evidencia',
      'Decisión',
      'Traducibilidad y aplicación',
      'Impedimentos',
      'Regla ganadora',
    ],
    absentText: [],
    absentNode: [],
    columns: [],
    geometry: { table: '[data-testid="events-table"]', hero: true, metrics: true },
  },
  'trafico-detalle-traza': {
    status: 'implemented',
    baseline: 'traffic · detalle con la traza de evaluación desplegada',
    ...TRAFICO_CONTROLS,
    present: [
      ...TRAFICO_CONTROLS.present,
      '[data-panel="panel-events-detail"]',
      '[data-testid="trace"][open]',
    ],
    absent: [],
    text: [...TRAFICO_CONTROLS.text, 'Traza de evaluación', 'wl-demo-api', 'resultado'],
    absentText: [],
    absentNode: [],
    columns: [],
    geometry: { table: '[data-testid="events-table"]', hero: true, metrics: true },
  },
  'trafico-ayuda': {
    // Criterio migrado en T05 (2026-12): el centro de ayuda ya es del motor de tutoriales, así que
    // el control dejó de ser un botón atenuado «no disponible». El estado pasa de
    // `not-implemented-by-design` (lo era porque el motor no existía en T04) a `implemented`, y su
    // manifiesto **añade** comportamiento observado en vez de solo borrar lo anterior: control
    // activo (ni `disabled` ni `aria-disabled`), nombre accesible estable, `aria-haspopup="menu"`,
    // `aria-expanded="false"` con la superficie cerrada y ninguna superficie de ayuda abierta.
    // Las interacciones (abrir el menú y el centro, que solo liste los recorridos ejecutables,
    // empezar uno y comprobar que se ancla a un objetivo real, y que `Esc` cierre devolviendo el
    // foco al botón) se acreditan paso a paso en `e2e/tours.mjs`, contra el contenido publicado.
    // `compare: false` se mantiene y su motivo es explícito: el centro de ayuda del baseline lo
    // dibuja `tour_runtime.js` sobre la consola heredada, sin contrato de DOM equivalente, y la superposición
    // está fijada al diseño `.tour-*` de `aigate.css`; no hay captura congelada que comparar píxel
    // a píxel, así que el criterio son las aserciones estructurales de aquí y la evidencia por paso.
    status: 'implemented',
    baseline: 'aigate.css §Tutoriales · `.tour-help` → centro de ayuda',
    compare: false,
    compareReason:
      'La superposición del baseline la dibuja tour_runtime.js sobre la consola heredada (sin DOM equivalente que congelar) y su diseño está fijado a `.tour-*` de aigate.css: no existe captura congelada que comparar píxel a píxel. El criterio es este manifiesto más la evidencia por paso de e2e/tours.mjs.',
    ...TRAFICO_CONTROLS,
    present: [
      ...TRAFICO_CONTROLS.present,
      '[data-testid="tour-help"]',
      '[data-tour-id="tour-help"]',
    ],
    absent: [
      '[data-testid="tour-help"][disabled]',
      '[data-testid="tour-help"][aria-disabled="true"]',
      '[data-testid="tour-help-menu"]',
      '[data-testid="tour-center"]',
      '.tour-dialog',
    ],
    text: [...TRAFICO_CONTROLS.text],
    absentText: [],
    absentNode: [],
    attributes: [
      { selector: '[data-testid="tour-help"]', name: 'type', equals: 'button' },
      { selector: '[data-testid="tour-help"]', name: 'aria-label', equals: 'Ayuda y tutoriales' },
      { selector: '[data-testid="tour-help"]', name: 'title', equals: 'Ayuda y tutoriales' },
      { selector: '[data-testid="tour-help"]', name: 'aria-haspopup', equals: 'menu' },
      { selector: '[data-testid="tour-help"]', name: 'aria-expanded', equals: 'false' },
    ],
    columns: [],
    geometry: null,
  },
  'reglas-borrador': {
    status: 'implemented',
    baseline: 'rules._draft_tab',
    ...RULES_PAGE,
    absent: ['[data-testid="rule-editor"]'],
    text: [
      ...RULES_PAGE.text,
      'Reglas del borrador',
      'Precedencia: whitelist → blacklist → determinista → ML → por defecto',
      'Buscar regla, destino o motivo',
      'Tipo',
      'Regla seleccionada',
      'Editar',
      'Deshabilitar',
      'Eliminar',
      'Revisiones',
      'Guardada, borrador y efectiva',
      ...REVISIONS_KEYS,
      'Validación',
      'Errores por campo y solapamientos',
      'Sin errores ni advertencias de solapamiento.',
      'Cambios HEAD → borrador',
      'Sin cambios pendientes',
    ],
    absentText: [],
    // El baseline no tiene este rótulo en el panel «Revisiones»: el digest del HEAD ya está en la
    // tarjeta «REVISIÓN GUARDADA».
    absentNode: ['Digest del HEAD'],
    columns: [{ selector: '[data-testid="rules-table"]', expected: RULE_COLUMNS }],
    sequences: [
      { scope: '[data-panel="panel-side-revisions"]', selector: 'dt', expected: REVISIONS_KEYS },
    ],
    // `rules.py:797,815`: `:material/edit:` y `:material/delete:`.
    icons: [
      { selector: '[data-testid="r-edit"]', icon: 'edit' },
      { selector: '[data-testid="r-delete"]', icon: 'delete' },
    ],
    geometry: { table: null, hero: true, metrics: true },
  },
  'reglas-simulacion': {
    status: 'implemented',
    baseline: 'rules._simulation_tab (sin simular)',
    ...RULES_PAGE,
    absent: ['[data-panel="panel-sim-impact"]', '[data-panel="panel-side-plan"]'],
    text: [
      ...RULES_PAGE.text,
      'Simulación del borrador',
      'SIMULATE: mismas funciones que la CLI; sin efecto de red',
      'Fuente de datos',
      'Revisión base',
      'Simular borrador',
      'Pulsa «Simular borrador» para comparar el borrador con la revisión base.',
    ],
    absentText: ['Impacto observado sobre los datos'],
    absentNode: [],
    columns: [],
    icons: [{ selector: '[data-testid="sim-run"]', icon: 'science' }],
    sizes: [BUTTON_SIZE(['[data-testid="sim-run"]'])],
    geometry: { table: null, hero: true, metrics: true },
  },
  'reglas-simulacion-impacto': {
    status: 'implemented',
    baseline: 'rules._simulation_tab (con `sim_run`)',
    ...RULES_PAGE,
    absent: [],
    text: [
      ...RULES_PAGE.text,
      'Simulación del borrador',
      'Simulado',
      'Fuente (huella)',
      'Base',
      'Borrador',
      'Modelo ML',
      'desactivado',
      'Impacto observado sobre los datos',
      'Decisiones antes → después',
      'Eventos',
      'Cambian de decisión',
      'Cambian de explicación',
      'Sin cambios',
      'Transiciones',
      'Reglas responsables',
      'Plan de enforcement',
      'Traducibilidad de la revisión completa (verificación en laboratorio)',
      'Instalables (orden previsto)',
      'Ninguna regla instalable',
      'Excluidas y motivos',
      'Tabla selector → decisión → mecanismo → limitación',
    ],
    absentText: ['Pulsa «Simular borrador» para comparar el borrador con la revisión base.'],
    absentNode: [],
    columns: [],
    sizes: [BUTTON_SIZE(['[data-testid="sim-run"]'])],
    sequences: [
      {
        scope: '[data-testid="sim-summary"]',
        selector: 'dt',
        expected: ['Simulado', 'Fuente (huella)', 'Base', 'Borrador', 'Modelo ML'],
      },
      {
        scope: '[data-panel="panel-sim-impact"]',
        selector: 'dt',
        expected: [
          'Eventos',
          'Cambian de decisión',
          'Cambian de explicación',
          'Sin cambios',
          'Transiciones',
          'Reglas responsables',
        ],
      },
    ],
    geometry: { table: null, hero: true, metrics: true },
  },
  'reglas-aplicacion': {
    status: 'implemented',
    baseline: 'rules._apply_tab → _operations_panel / _status_panel / _evidence_panel',
    ...RULES_PAGE,
    absent: [],
    text: [
      ...RULES_PAGE.text,
      'Aplicación al namespace',
      'Previsualizar → confirmar → verificar',
      'Revisión guardada a aplicar',
      'Previsualizar aplicación',
      'APPLY no disponible: consulta el estado del helper',
      'Revertir aplicación',
      'Retirar filtro AIGate',
      'Operación',
      'Efecto',
      'Verificación de conectividad',
      'Sondas fijas: agente, hijo y control externo',
      'Verificar conectividad',
      'Sin verificaciones. Haz una línea base antes de aplicar.',
      'Helper y namespace',
      'Sin consultas todavía: MONITOR y SIMULATE no lo necesitan; APPLY sí.',
    ],
    absentText: [],
    absentNode: [],
    columns: [],
    sizes: [
      BUTTON_SIZE(['[data-testid="ap-preview"]']),
      BUTTON_SIZE(['[data-testid="ap-rollback"]', '[data-testid="ap-cleanup"]']),
      BUTTON_SIZE(['[data-testid="vf-run"]']),
    ],
    icons: [
      { selector: '[data-testid="ap-preview"]', icon: 'eye' },
      { selector: '[data-testid="ap-rollback"]', icon: 'undo' },
      { selector: '[data-testid="ap-cleanup"]', icon: 'delete' },
      { selector: '[data-testid="ap-status"]', icon: 'sync' },
      { selector: '[data-testid="vf-run"]', icon: 'networkCheck' },
    ],
    gaps: [
      {
        element: 'Verificación de conectividad · Destino, Excepción, Bloqueado, Procesos',
        owner: 'T03 (contrato /api/v1)',
        reason:
          'El baseline pinta la configuración fija del laboratorio (destino de la sonda, puerto de la excepción, puerto bloqueado y procesos esperados) desde `cons.cfg`; `/api/v1/enforcement/status` publica registro, sondas, correlación y operaciones, pero no esa configuración.',
        declared:
          'El contrato no publica la configuración del laboratorio (destino de las sondas, excepción y puerto bloqueado)',
      },
    ],
    geometry: { table: null, hero: true, metrics: true },
  },
  'reglas-historial': {
    status: 'implemented',
    baseline: 'rules._history_tab',
    ...RULES_PAGE,
    absent: [],
    text: [
      ...RULES_PAGE.text,
      'Historial de revisiones',
      'Guardadas ≠ aplicadas',
      'Comparar desde',
      'hasta',
      'Restaurar reglas de',
      'Restaurar como revisión nueva',
      'Sin diferencias',
      'demo de extremo a extremo: bloqueo del endpoint de prueba',
      'Historial de operaciones de red',
      'Registro persistente de la consola',
    ],
    absentText: [],
    absentNode: ['Digest del HEAD'],
    columns: [{ selector: '[data-testid="history-table"]', expected: REVISION_COLUMNS }],
    icons: [{ selector: '[data-testid="rs-open"]', icon: 'history' }],
    // `st.columns(3)` del baseline: las tres columnas comparten borde superior y alto (≤1 px).
    aligned: [
      {
        selectors: ['[data-testid="d-old"]', '[data-testid="d-new"]', '[data-testid="rs-rev"]'],
        property: 'top+height',
        tolerance: 1,
      },
    ],
    geometry: { table: null, hero: true, metrics: true },
  },
  'reglas-editor': {
    status: 'implemented',
    baseline: 'rules.rule_editor (`@st.dialog("Regla del borrador", width="large")`)',
    present: [
      '[data-testid="rule-editor"] [role="dialog"]',
      '[data-testid="rule-form"]',
      '[data-testid="ed-kind"]',
      '[data-testid="ed-id"]',
      '[data-testid="ed-action"]',
      '[data-testid="ed-scope-other"]',
      '[data-testid="ed-priority"]',
      '[data-testid="ed-enabled"]',
      '[data-testid="ed-reason"]',
      '[data-testid="ed-dst-net"]',
      '[data-testid="ed-dst-port"]',
      '[data-testid="ed-protocol"]',
      '[data-testid="ed-direction"]',
      '[data-testid="ed-domain"]',
      '[data-testid="ed-category"]',
      '[data-testid="ed-ack"]',
      '[data-testid="ed-submit"]',
      '[data-testid="rule-form"] button[aria-label="Ayuda: Ámbito"]',
    ],
    absent: [],
    text: [
      'Regla del borrador',
      'Los selectores se combinan con Y entre dimensiones y con O dentro de una lista',
      'Selectores',
      'Añadir al borrador',
      ...EDITOR_FIELDS,
    ],
    absentText: [],
    // Nada de lo que el baseline no tiene en este diálogo: se cierra con la ✕ y Escape, la ayuda
    // es el `?` del `help=`, y no hay chip de selectores vacíos ni versión del borrador.
    absentNode: ['Cancelar', 'sin selectores', 'obligatorio'],
    // El campo Tipo vive fuera de la caja del formulario (como en `rule_editor`), así que el
    // recorrido de campos abarca el diálogo entero.
    fieldOrder: { scope: '[data-testid="rule-editor"] [role="dialog"]', expected: EDITOR_FIELDS },
    sizes: [BUTTON_SIZE(['[data-testid="ed-submit"]'])],
    columns: [],
    geometry: null,
  },
};

/**
 * Geometría esperada por viewport, con su procedencia en `aigate.css`.
 *
 * `topbar` es 62 px en **todos** los viewports capturados: `.topbar { height: 62px }`
 * (`aigate.css:136`) y el único punto de corte que lo suelta es `max-width: 700px`
 * (`aigate.css:552`), por debajo del mínimo soportado (1024). La fila de 58 px y la cabecera de
 * tabla de 32 px son de `.tablewrap`; a ≤1180 px el relleno baja a 9/8 px
 * (`aigate.css:536`) y el paso queda en ~56/30 px.
 */
export const GEOMETRY = {
  '1920x1080': { sidebar: 238, topbar: 62, row: 58, head: 32, tolerance: 0.5, rowTolerance: 2 },
  '1440x900': { sidebar: 238, topbar: 62, row: 58, head: 32, tolerance: 0.5, rowTolerance: 2 },
  '1280x720': { sidebar: 238, topbar: 62, row: 58, head: 32, tolerance: 0.5, rowTolerance: 2 },
  '1024x768': { sidebar: 204, topbar: 62, row: 56, head: 30, tolerance: 0.5, rowTolerance: 2 },
};

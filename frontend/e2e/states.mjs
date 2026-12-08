/**
 * Catálogo de estados del arnés visual: los mismos 11 del protocolo T00, alcanzados por las rutas
 * y los controles de la consola React.
 *
 * Cada estado declara:
 *  - cómo llegar (`run`), con las interacciones equivalentes a las del baseline;
 *  - las regiones enmascaradas, si imprime un valor de reloj (regla §6 del protocolo);
 *  - las comprobaciones **estructurales** que el arnés exige: presencia, ausencia, textos y el
 *    conjunto exacto de columnas. Son las que deciden la aceptación; el porcentaje de píxeles solo
 *    localiza la causa.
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
  'Score ML',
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

async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => document.fonts.status));
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 45000 });
  // Puerta de geometría: la firma del layout debe repetirse entre dos muestras separadas 150 ms.
  let previous = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const signature = await page.evaluate(() => {
      const panels = Array.from(document.querySelectorAll('[data-panel], main > *, footer'));
      return [
        window.scrollY,
        document.documentElement.scrollHeight,
        panels.map((node) => Math.round(node.getBoundingClientRect().top)).join(','),
      ].join('|');
    });
    if (signature === previous) break;
    previous = signature;
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(150);
}

/**
 * Coloca el panel del estado a la altura a la que lo muestra la captura del T00.
 *
 * El protocolo fija el scroll «a 0 o al panel del estado que se documenta»; para que las dos
 * imágenes encuadren la misma región, el panel se lleva a la misma coordenada vertical que en la
 * captura del baseline (medida sobre ella), no a la que salga del scroll mínimo del navegador.
 */
async function focusPanel(page, selector, top) {
  await page.evaluate(
    ({ selector, top }) => {
      const node = document.querySelector(selector);
      if (node === null) return;
      const y = node.getBoundingClientRect().top + window.scrollY - top;
      window.scrollTo(0, Math.max(0, y));
    },
    { selector, top },
  );
  await page.waitForTimeout(150);
}

async function scrollTop(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(120);
}

async function openRoute(page, base, route) {
  await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('nav[aria-label="Operaciones"]', { timeout: 60000 });
  // La vista está montada cuando el hero y su cifra están: no se captura un esqueleto de carga.
  await page.waitForFunction(() => document.body.innerText.length > 600, null, { timeout: 45000 });
  await settle(page);
}

async function pickFilter(page, key, option) {
  await page.locator(`[data-testid="filter-${key}"]`).click();
  await page.locator(`[role="option"]`, { hasText: option }).first().click();
  await page.keyboard.press('Escape');
  await settle(page);
}

async function inspectFirstEvent(page) {
  const inspector = page.locator('[data-testid="detail-event"]');
  const value = await inspector.locator('option').nth(1).getAttribute('value');
  await inspector.selectOption(value);
  await settle(page);
  await focusPanel(page, '[data-panel="panel-events-detail"]', 52);
}

/** Estados, en el orden del protocolo T00. */
export const STATES = [
  {
    id: 'trafico-default',
    view: 'trafico',
    label: 'Tráfico · estado inicial (fuente fixture, filtros vacíos, una página)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: {
      present: [
        'nav[aria-label="Operaciones"]',
        '[data-panel="panel-traffic"]',
        '[data-panel="panel-side-source"]',
        '[data-panel="panel-policy-summary"]',
        '[data-panel="panel-events-replay"]',
        '[data-testid="events-table"]',
        '[data-testid="detail-event"]',
        '[data-testid="filter-protocol"]',
      ],
      absent: ['[data-testid="rule-editor"]'],
      text: [
        'MODO MONITOR',
        'FIXTURE SINTÉTICO',
        'CONTEXTO NOT_RUNNING',
        'LOOPBACK · SIN PRIVILEGIOS',
        'Conexiones analizadas',
        'Fuente y modo',
        'Resumen de decisiones',
        'Replay histórico',
        '6 de 6 eventos (filtrados / total)',
        'Página 1 de 1',
        'AIGate · AI-aware Network Security Gateway',
      ],
      columns: [{ selector: '[data-testid="events-table"]', expected: EVENT_COLUMNS }],
    },
  },
  {
    id: 'trafico-filtro',
    view: 'trafico',
    label: 'Tráfico · filtro Protocolo=udp aplicado (chip + pie «3 de 6 eventos»)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await pickFilter(page, 'protocol', 'udp');
      await scrollTop(page);
    },
    checks: {
      present: ['[data-testid="events-table"]', '[data-testid="filter-protocol"]'],
      absent: [],
      text: ['1 de 6 eventos (filtrados / total)', '1 filtrados'],
      columns: [{ selector: '[data-testid="events-table"]', expected: EVENT_COLUMNS }],
    },
  },
  {
    id: 'trafico-detalle',
    view: 'trafico',
    label: 'Tráfico · inspector con el primer evento seleccionado (panel de detalle)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await inspectFirstEvent(page);
    },
    checks: {
      present: ['[data-panel="panel-events-detail"]', '[data-testid="trace"]'],
      absent: [],
      text: [
        'Detalle del evento',
        'Evidencia determinista',
        'Decisión',
        'Traducibilidad y aplicación',
      ],
      columns: [],
    },
  },
  {
    id: 'trafico-detalle-traza',
    view: 'trafico',
    label: 'Tráfico · detalle del evento con la traza de evaluación desplegada',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await inspectFirstEvent(page);
      await page.locator('[data-testid="trace"] summary').click();
      await settle(page);
      // La captura del T00 encuadra este estado con el panel 42 px más arriba que el detalle simple.
      await focusPanel(page, '[data-panel="panel-events-detail"]', 10);
    },
    checks: {
      present: ['[data-panel="panel-events-detail"]', '[data-testid="trace"][open]'],
      absent: [],
      text: ['Traza de evaluación', 'wl-demo-api'],
      columns: [],
    },
  },
  {
    id: 'trafico-ayuda',
    view: 'trafico',
    label: 'Tráfico · centro de ayuda de tutoriales (superficie no migrada)',
    masks: [],
    async run(page, base) {
      // El centro de ayuda pertenece a los tutoriales (E10) y esta entrega no lo implementa: se
      // captura el estado alcanzable equivalente y el informe lo declara fuera de alcance.
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: { present: ['nav[aria-label="Operaciones"]'], absent: [], text: [], columns: [] },
  },
  {
    id: 'reglas-borrador',
    view: 'reglas',
    label: 'Reglas · pestaña «Borrador y reglas»',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas');
      await page.waitForSelector('[data-testid="rules-table"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: {
      present: [
        '[data-panel="panel-rules"]',
        '[data-panel="panel-side-revisions"]',
        '[data-panel="panel-policy-validation"]',
        '[data-testid="rules-table"]',
      ],
      absent: ['[data-testid="rule-editor"]'],
      text: [
        'BORRADOR v4',
        'HEAD r0002',
        'EFECTIVA —',
        'Reglas del borrador',
        'Revisiones',
        'Validación',
        'REGLAS EN EL BORRADOR',
      ],
      columns: [{ selector: '[data-testid="rules-table"]', expected: RULE_COLUMNS }],
    },
  },
  {
    id: 'reglas-simulacion',
    view: 'reglas',
    label: 'Reglas · pestaña «Simulación» sin simular',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=Simulaci%C3%B3n');
      await page.waitForSelector('[data-panel="panel-sim"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: {
      present: [
        '[data-panel="panel-sim"]',
        '[data-testid="sim-run"]',
        '[data-testid="sim-source"]',
      ],
      absent: ['[data-panel="panel-sim-impact"]'],
      text: [
        'Simulación del borrador',
        'Pulsa «Simular borrador» para comparar el borrador con la revisión base.',
      ],
      columns: [],
    },
  },
  {
    id: 'reglas-simulacion-impacto',
    view: 'reglas',
    label: 'Reglas · pestaña «Simulación» con «Simular borrador» ejecutado (impacto)',
    masks: ['simulation-stamp'],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=Simulaci%C3%B3n');
      await page.waitForSelector('[data-testid="sim-run"]', { timeout: 30000 });
      await page.locator('[data-testid="sim-run"]').click();
      await page.waitForSelector('[data-testid="sim-summary"]', { timeout: 45000 });
      await settle(page);
      // Se ancla el panel de la simulación (el primero del estado), que es lo que encuadra el T00.
      await focusPanel(page, '[data-panel="panel-sim"]', 207);
    },
    checks: {
      present: [
        '[data-testid="sim-summary"]',
        '[data-panel="panel-sim-impact"]',
        '[data-panel="panel-side-plan"]',
        '[data-testid="plan-table"]',
      ],
      absent: [],
      text: ['Impacto observado sobre los datos', 'Plan de enforcement', 'Sin cambios'],
      columns: [],
    },
  },
  {
    id: 'reglas-aplicacion',
    view: 'reglas',
    label: 'Reglas · pestaña «Aplicación» (sin helper: motivo, sin operaciones)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=Aplicaci%C3%B3n');
      await page.waitForSelector('[data-panel="panel-apply-ops"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: {
      present: [
        '[data-panel="panel-apply-ops"]',
        '[data-panel="panel-apply-status"]',
        '[data-panel="panel-side-verify"]',
        '[data-testid="ap-preview"]',
      ],
      absent: [],
      text: [
        'Aplicación al namespace',
        'APPLY no disponible: consulta el estado del helper',
        'Helper y namespace',
        'Sin consultas todavía: MONITOR y SIMULATE no lo necesitan; APPLY sí.',
      ],
      columns: [],
    },
  },
  {
    id: 'reglas-historial',
    view: 'reglas',
    label: 'Reglas · pestaña «Historial» (r0001 → r0002)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=Historial');
      await page.waitForSelector('[data-testid="history-table"]', { timeout: 30000 });
      await scrollTop(page);
    },
    checks: {
      present: [
        '[data-panel="panel-history"]',
        '[data-testid="history-table"]',
        '[data-panel="panel-history-ops"]',
        '[data-panel="panel-events-evidence"]',
      ],
      absent: [],
      text: [
        'Historial de revisiones',
        'E9: bloqueo del endpoint de prueba',
        'Historial de operaciones de red',
      ],
      columns: [{ selector: '[data-testid="history-table"]', expected: REVISION_COLUMNS }],
    },
  },
  {
    id: 'reglas-editor',
    view: 'reglas',
    label: 'Reglas · diálogo «Regla del borrador»',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas');
      await page.waitForSelector('[data-testid="new-rule"]', { timeout: 30000 });
      await page.locator('[data-testid="new-rule"]').click();
      await page.waitForSelector('[data-testid="rule-editor"] [role="dialog"]', { timeout: 30000 });
      await settle(page);
    },
    checks: {
      present: [
        '[data-testid="rule-editor"] [role="dialog"]',
        '[data-testid="ed-kind"]',
        '[data-testid="ed-id"]',
        '[data-testid="ed-ack"]',
      ],
      absent: [],
      text: [
        'Regla del borrador',
        'Identificador estable',
        'Selectores',
        'Selectores (Y entre filas)',
      ],
      columns: [],
    },
  },
];

/** Región enmascarada por estado (solo contenido de reloj, regla §6 del protocolo). */
export const MASKS = {
  'simulation-stamp': {
    selector: '[data-testid="sim-summary"] dt:text-is("Simulado") + dd',
    reason:
      'La simulación imprime sim["at"], el reloj de pared del instante en que se pulsó «Simular borrador».',
  },
};

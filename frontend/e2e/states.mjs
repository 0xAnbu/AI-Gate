/**
 * Catálogo de estados del arnés visual: los mismos 11 del protocolo T00, alcanzados por las rutas
 * y los controles de la consola React.
 *
 * Aquí solo se declara **cómo llegar** a cada estado (las interacciones equivalentes a las del
 * baseline) y qué regiones se enmascaran si el estado imprime un valor de reloj (regla §6 del
 * protocolo). Lo que el estado debe contener y en qué orden vive en `expectations.mjs`, derivado
 * del código del baseline: el arnés falla si no se cumple, no lo clasifica a mano.
 */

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

/** Espera a que un texto desaparezca: no se fotografía un estado de carga. */
async function goneText(page, needle, timeout = 45000) {
  await page.waitForFunction((text) => !(document.body.textContent ?? '').includes(text), needle, {
    timeout,
  });
  await settle(page);
}

/** El fotograma del replay lo publica el servidor: se espera a tenerlo antes de capturar. */
async function settledReplay(page) {
  await page.waitForSelector('[data-testid="replay-summary"]', { timeout: 30000 });
  await goneText(page, 'Consultando el fotograma del replay');
}

/** Espera a que una consulta en vuelo deje de mostrarse: no se fotografía un «Consultando…». */
async function settledText(page, needle, timeout = 45000) {
  await page.waitForFunction((text) => (document.body.textContent ?? '').includes(text), needle, {
    timeout,
  });
  await settle(page);
}

async function pickFilter(page, key, option) {
  await page.locator(`[data-testid="filter-${key}"]`).click();
  await page.locator('[role="option"]', { hasText: option }).first().click();
  await page.keyboard.press('Escape');
  await settle(page);
}

async function inspectFirstEvent(page) {
  const inspector = page.locator('[data-testid="detail-event"]');
  // El inspector es un combobox de solo selección: sus opciones solo existen desplegado, así que
  // se abre y se elige la segunda (la primera es el marcador vacío del propio control), el mismo
  // evento que elegía el `<select>` nativo por su valor.
  await inspector.click();
  await inspector.locator('xpath=..').getByRole('option').nth(1).click();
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
      await settledReplay(page);
      await scrollTop(page);
    },
  },
  {
    id: 'trafico-filtro',
    view: 'trafico',
    label: 'Tráfico · filtro Protocolo=udp aplicado (chip + pie «1 de 6 eventos»)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await settledReplay(page);
      await pickFilter(page, 'protocol', 'udp');
      await scrollTop(page);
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
      await settledReplay(page);
      await inspectFirstEvent(page);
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
      await settledReplay(page);
      await inspectFirstEvent(page);
      await page.locator('[data-testid="trace"] summary').click();
      await settle(page);
      // La captura del T00 encuadra este estado con el panel 42 px más arriba que el detalle simple.
      await focusPanel(page, '[data-panel="panel-events-detail"]', 10);
    },
  },
  {
    id: 'trafico-ayuda',
    // El centro de ayuda pertenece a los tutoriales interactivos (ticket T05). Esta vista
    // no lo migra: se captura la vista Tráfico con el control de ayuda del shell en su estado
    // declarado **no disponible** y el informe registra el estado como no implementado por diseño.
    view: 'trafico',
    label: 'Tráfico · centro de ayuda de tutoriales (no implementado por diseño · T05)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/');
      await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
      await page.waitForSelector('[data-testid="tour-help"]', { timeout: 30000 });
      await settledReplay(page);
      await scrollTop(page);
    },
  },
  {
    id: 'reglas-borrador',
    view: 'reglas',
    label: 'Reglas · pestaña «Borrador y reglas»',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas');
      await page.waitForSelector('[data-testid="rules-table"]', { timeout: 30000 });
      await settledText(page, 'Cambios HEAD → borrador');
      await scrollTop(page);
    },
  },
  {
    id: 'reglas-simulacion',
    view: 'reglas',
    label: 'Reglas · pestaña «Simulación» sin simular',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=simulacion');
      await page.waitForSelector('[data-panel="panel-sim"]', { timeout: 30000 });
      await scrollTop(page);
    },
  },
  {
    id: 'reglas-simulacion-impacto',
    view: 'reglas',
    label: 'Reglas · pestaña «Simulación» con «Simular borrador» ejecutado (impacto)',
    masks: ['simulation-stamp'],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=simulacion');
      await page.waitForSelector('[data-testid="sim-run"]', { timeout: 30000 });
      await page.locator('[data-testid="sim-run"]').click();
      await page.waitForSelector('[data-testid="sim-summary"]', { timeout: 45000 });
      await settledText(page, 'Impacto observado sobre los datos');
      // Se ancla el panel de la simulación (el primero del estado), que es lo que encuadra el T00.
      await focusPanel(page, '[data-panel="panel-sim"]', 207);
    },
  },
  {
    id: 'reglas-aplicacion',
    view: 'reglas',
    label: 'Reglas · pestaña «Aplicación» (sin helper: motivo, sin operaciones)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=aplicacion');
      await page.waitForSelector('[data-panel="panel-apply-ops"]', { timeout: 30000 });
      await settledText(page, 'Sin verificaciones. Haz una línea base antes de aplicar.');
      await scrollTop(page);
    },
  },
  {
    id: 'reglas-historial',
    view: 'reglas',
    label: 'Reglas · pestaña «Historial» (r0001 → r0002)',
    masks: [],
    async run(page, base) {
      await openRoute(page, base, '/reglas?tab=historial');
      await page.waitForSelector('[data-testid="history-table"]', { timeout: 30000 });
      // La diferencia entre las dos referencias se pide al servidor: se espera a que resuelva,
      // porque el baseline fotografía el resultado («Sin diferencias»), no el «Consultando…».
      await settledText(page, 'Sin diferencias');
      await scrollTop(page);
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

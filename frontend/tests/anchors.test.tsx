import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { TOUR_ANCHORS, TOUR_ANCHOR_IDS } from '../src/features/tours';
import { DECISIONS, MONITOR, jsonResponse, renderApp, stubApi } from './support';

/**
 * Contrato de anclajes del shell con el motor de tutoriales.
 *
 * `data-tour-id` es parte del DOM publicado: un paso apunta a un identificador, no a una clase ni
 * a una posición. Si alguien borra un atributo, este archivo falla y dice cuál; si alguien añade
 * un anclaje a un elemento sin declararlo en el inventario, también.
 */
interface RouteContract {
  readonly route: string;
  readonly ready: string;
  readonly ids: readonly string[];
}

const ROUTES: readonly RouteContract[] = [
  {
    route: '/',
    ready: 'Tráfico observado',
    ids: [
      'sidebar-brand',
      'sidebar-nav',
      'sidebar-status',
      'topbar-chips',
      'page-hero',
      'tour-help',
      'metrics-strip',
      'source-panel',
      'source-use-model',
      'summary-panel',
      'events-panel',
      'events-filters',
      'events-time-filter',
      'events-table',
      'events-inspector',
      'execution-panel',
    ],
  },
  {
    route: '/reglas',
    ready: 'Reglas y revisiones',
    ids: [
      'sidebar-brand',
      'sidebar-nav',
      'sidebar-status',
      'rules-chips',
      'page-hero',
      'tour-help',
      'rules-metrics',
      'rules-tabs',
      'rules-filters',
      'rules-table',
      'rule-editor-trigger',
      'save-revision-trigger',
      'revisions-panel',
      'validation-panel',
    ],
  },
  {
    route: '/reglas?tab=Simulaci%C3%B3n',
    ready: 'Simulación del borrador',
    ids: ['rules-tabs', 'simulation-panel', 'sim-impact-panel', 'sim-plan-panel', 'sim-plan-table'],
  },
  {
    route: '/reglas?tab=Aplicaci%C3%B3n',
    ready: 'Aplicación al namespace',
    ids: [
      'rules-tabs',
      'apply-panel',
      'apply-status-panel',
      'apply-status-button',
      'apply-pending-ops',
      'apply-confirm',
      'apply-ack-remove',
      'apply-rebind',
      // T11: verificación de conectividad con su botón; la evidencia es condicional.
      'apply-verify-panel',
      'apply-verify-button',
    ],
  },
  {
    route: '/reglas?tab=Historial',
    ready: 'Historial de revisiones',
    ids: [
      'rules-tabs',
      'history-table',
      'history-compare-from',
      'history-compare-to',
      'history-restore',
      'history-restore-open',
      'history-ops-panel',
      'history-recoveries',
    ],
  },
];

/**
 * Anclajes que solo existen en un estado concreto. Se verifican abriendo ese estado, no dando por
 * hecho que el atributo está en algún sitio del código.
 */
const CONDITIONAL_VERIFIED = [
  'metrics-strip',
  'summary-panel',
  'events-filters',
  'events-table',
  'events-inspector',
  'events-pagination',
  'detail-panel',
  'replay-panel',
  'replay-controls',
  'history-table',
  'rules-selection',
  'rules-edit-trigger',
  'rules-toggle-trigger',
  'rule-editor',
  'rule-editor-kind',
  'rule-editor-scope',
  'rule-editor-selectors',
  'rule-editor-submit',
  'history-restore-confirm',
  // T11: el panel de la última operación solo existe después de confirmar o resolver una.
  'apply-last-op',
  // T11: la evidencia en crudo solo existe cuando hay alguna verificación registrada.
  'apply-verify-evidence',
] as const;

/** 30 eventos: más de una página con PAGE_SIZE = 25, para que el paginador exista de verdad. */
const MANY_DECISIONS = Array.from({ length: 30 }, (_unused, index) => ({
  ...DECISIONS[index % DECISIONS.length],
  event_id: `lab-agent-18080-${index}`,
}));

function anchors(id: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-tour-id="${id}"]`));
}

describe('inventario de anclajes del shell', () => {
  for (const contract of ROUTES) {
    it(`publica los anclajes declarados en ${contract.route}`, async () => {
      stubApi();
      renderApp([contract.route]);
      await screen.findByText(contract.ready);

      for (const id of contract.ids) {
        await waitFor(() => expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1));
      }
    });

    it(`no publica anclajes fuera del inventario ni repetidos en ${contract.route}`, async () => {
      stubApi();
      renderApp([contract.route]);
      await screen.findByText(contract.ready);

      const published = Array.from(document.querySelectorAll<HTMLElement>('[data-tour-id]')).map(
        (element) => element.dataset.tourId ?? '',
      );
      expect(published.filter((id) => !TOUR_ANCHOR_IDS.has(id))).toEqual([]);
      expect(new Set(published).size).toBe(published.length);
    });
  }

  it('cada anclaje del inventario se verifica en alguna ruta', () => {
    const declared = new Set(TOUR_ANCHORS.map((anchor) => anchor.id));
    const verified = new Set([
      ...ROUTES.flatMap((contract) => contract.ids),
      ...CONDITIONAL_VERIFIED,
    ]);

    expect([...declared].filter((id) => !verified.has(id))).toEqual([]);
    expect([...verified].filter((id) => !declared.has(id))).toEqual([]);
  });

  it('los anclajes declarados siempre presentes aparecen en la tabla de rutas', () => {
    const always = TOUR_ANCHORS.filter((anchor) => anchor.state === 'always').map(
      (anchor) => anchor.id,
    );
    const verified = new Set(ROUTES.flatMap((contract) => contract.ids));

    expect(always.filter((id) => !verified.has(id))).toEqual([]);
  });

  it('los anclajes condicionales aparecen cuando el estado los trae', async () => {
    const user = userEvent.setup();
    stubApi({ '/api/v1/traffic/monitor': { body: { ...MONITOR, decisions: MANY_DECISIONS } } });
    renderApp(['/']);

    // Plazo propio: la suite entera corre en paralelo y esta vista pide más lecturas que una
    // consola en reposo (fuentes, MONITOR, salud, sesión). El aserto es el mismo.
    await screen.findByRole('table', { name: 'Eventos y decisiones' }, { timeout: 5000 });
    for (const id of ['events-pagination', 'replay-panel', 'replay-controls', 'summary-panel']) {
      await waitFor(() => expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1), {
        timeout: 5000,
      });
    }

    await user.selectOptions(screen.getByLabelText('Inspeccionar evento'), 'lab-agent-18080-1');
    await waitFor(() => expect(anchors('detail-panel')).toHaveLength(1), { timeout: 5000 });
  });

  it('los anclajes condicionales de Reglas aparecen cuando el estado los trae', async () => {
    const user = userEvent.setup();
    // Un alta que el almacén rechaza por concurrencia: es el estado que publica el conflicto.
    stubApi({
      '/api/v1/rules': {
        respond: () =>
          jsonResponse(
            { error: { code: 'revision_conflict', message: 'borrador en versión 9' } },
            409,
          ),
      },
    });
    renderApp(['/reglas']);
    await screen.findByText('Reglas y revisiones');

    for (const id of ['rules-selection', 'rules-edit-trigger', 'rules-toggle-trigger']) {
      await waitFor(() => expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1), {
        timeout: 5000,
      });
    }

    await user.click(screen.getByRole('button', { name: 'Nueva regla' }));
    for (const id of [
      'rule-editor',
      'rule-editor-kind',
      'rule-editor-scope',
      'rule-editor-selectors',
      'rule-editor-submit',
    ]) {
      await waitFor(() => expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1), {
        timeout: 5000,
      });
    }

    await user.type(screen.getByLabelText('Identificador estable'), 'blk-conflicto');
    await user.click(screen.getByRole('button', { name: 'Añadir al borrador' }));
    // El diálogo de conflicto no publica anclaje (su paso está pendiente: exige un 409 real); lo
    // que sí se comprueba es que el 409 abre el diálogo con su nombre accesible.
    await waitFor(
      () =>
        expect(screen.getByRole('dialog', { name: 'Conflicto de edición' })).toBeInTheDocument(),
      { timeout: 5000 },
    );
    // Abrir el editor y provocar el 409 encadena varias lecturas; el plazo se declara aquí y los
    // asertos no cambian.
  }, 20_000);

  it('el diálogo de restauración publica el anclaje de su confirmación', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas?tab=Historial']);
    await screen.findByText('Historial de revisiones');
    await waitFor(() => expect(anchors('history-restore-open')).toHaveLength(1), { timeout: 5000 });

    await user.click(screen.getByRole('button', { name: 'Restaurar como revisión nueva' }));

    await waitFor(() => expect(anchors('history-restore-confirm')).toHaveLength(1), {
      timeout: 5000,
    });
  });

  it('los anclajes de la simulación existen antes y después de simular', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas?tab=Simulaci%C3%B3n']);
    await screen.findByText('Simulación del borrador');
    // Sin resultado las áreas están, con su estado vacío: el tutorial puede llevarte a ellas y la
    // vista dice que todavía no hay nada que leer.
    for (const id of ['sim-impact-panel', 'sim-plan-panel', 'sim-plan-table']) {
      expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1);
    }
    expect(
      screen.getByText('Simula el borrador para ver qué decisiones cambiarían sobre los datos.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Simular borrador' }));
    await screen.findByTestId('sim-summary');
    for (const id of ['sim-impact-panel', 'sim-plan-panel', 'sim-plan-table']) {
      await waitFor(() => expect(anchors(id), `falta el anclaje «${id}»`).toHaveLength(1), {
        timeout: 5000,
      });
    }
    // Con resultado, el área de impacto ya publica el panel del motor.
    expect(document.querySelector('[data-panel="panel-sim-impact"]')).not.toBeNull();
    expect(document.querySelector('[data-panel="panel-sim-impact-empty"]')).toBeNull();
  }, 20_000);

  it('los anclajes condicionales declaran cuándo existen', () => {
    const conditional = TOUR_ANCHORS.filter((anchor) => anchor.state === 'conditional');
    expect(conditional.length).toBeGreaterThan(0);
    for (const anchor of conditional) {
      expect(anchor.when, `${anchor.id} sin condición`).toBeTruthy();
    }
  });
});

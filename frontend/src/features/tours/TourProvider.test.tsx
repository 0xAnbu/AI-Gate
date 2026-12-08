import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '../../app/router';
import { CARD_HEIGHT_ESTIMATE, overlapArea, placeCard, type TourRect } from './placement';
import { PROGRESS_STORAGE_KEY, readProgress, type ProgressStorage } from './storage';
import { TourProvider, useTour, type TourContextValue } from './TourProvider';
import type { TourCatalog } from './types';
import { pendingResponse, stubApi } from '../../../tests/support';

const CATALOG: TourCatalog = {
  version: 1,
  features: [
    { id: 't-topbar', label: 'Barra superior y chips', view: 'trafico' },
    { id: 't-table', label: 'Tabla de eventos', view: 'trafico' },
    { id: 'r-tabs', label: 'Pestañas de Reglas', view: 'reglas' },
  ],
  tours: [
    {
      id: 'seccion-trafico',
      level: 2,
      title: 'Vista Tráfico',
      section: 'Tráfico',
      summary: 'Fuentes, tabla y detalle.',
      view: 'trafico',
      steps: [
        {
          id: 't-chips',
          title: 'La barra superior',
          body: 'Cada chip es una garantía que puedes citar.',
          section: 'Tráfico · cabecera',
          view: 'trafico',
          target: 'topbar-chips',
          position: 'bottom',
          interactive: true,
          covers: ['t-topbar'],
        },
        {
          id: 't-panel',
          title: 'Las conexiones analizadas',
          body: 'La tabla con las decisiones del motor.',
          section: 'Tráfico · tabla',
          view: 'trafico',
          target: 'events-panel',
          position: 'top',
          covers: ['t-table'],
        },
      ],
    },
    {
      id: 'seccion-reglas',
      level: 2,
      title: 'Reglas',
      section: 'Reglas',
      summary: 'Borrador y simulación.',
      view: 'reglas',
      steps: [
        {
          id: 'r-tabs',
          title: 'Las cuatro pestañas',
          body: 'Borrador, simulación, aplicación e historial.',
          section: 'Reglas',
          view: 'reglas',
          tab: 'Simulación',
          target: 'rules-tabs',
          covers: ['r-tabs'],
        },
        {
          id: 'r-filters',
          title: 'Buscar en el borrador',
          body: 'Filtra por identificador, destino o motivo.',
          section: 'Reglas · borrador',
          view: 'reglas',
          target: 'rules-filters',
        },
      ],
    },
  ],
};

function rect(top: number, left: number, width: number, height: number): TourRect {
  return { top, left, width, height };
}

function memoryStorage(): ProgressStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

/** Sonda que expone el contexto del tutorial al test. */
let tour: TourContextValue;

function Probe() {
  tour = useTour();
  return null;
}

interface HarnessOptions {
  readonly storage?: ProgressStorage;
  readonly targetTimeoutMs?: number;
}

function renderTour(initial: string[] = ['/'], options: HarnessOptions = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      {
        element: (
          <TourProvider
            catalog={CATALOG}
            storage={options.storage}
            targetTimeoutMs={options.targetTimeoutMs}
          >
            <Probe />
            <Outlet />
          </TourProvider>
        ),
        children: routes,
      },
    ],
    { initialEntries: initial },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client, router };
}

/**
 * jsdom no calcula layout: todo rectángulo mide 0×0 y el motor lo leería como «invisible». Se
 * simula la geometría real de dos formas: una caja por defecto para cualquier ancla y una caja
 * concreta cuando la prueba afirma sobre la colocación.
 */
const DEFAULT_ANCHOR_BOX = rect(200, 120, 420, 160);
const PINNED = new WeakMap<Element, TourRect>();

function domRect(box: TourRect): DOMRect {
  return {
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box,
  } as DOMRect;
}

beforeEach(() => {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ): DOMRect {
    const pinned = PINNED.get(this);
    if (pinned !== undefined) return domRect(pinned);
    if (this.hasAttribute('data-tour-id')) return domRect(DEFAULT_ANCHOR_BOX);
    return original.call(this);
  });
});

/** Fija la geometría del ancla concreta sobre la que afirma la prueba. */
function pin(selector: string, box: TourRect): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`falta el ancla ${selector}`);
  PINNED.set(element, box);
  return element;
}

function cardBox(card: HTMLElement): TourRect {
  const style = getComputedStyle(card);
  return {
    top: Number.parseFloat(style.top),
    left: Number.parseFloat(style.left),
    width: Number.parseFloat(style.width),
    height: Number.parseFloat(style.height),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('motor del tutorial en la consola real', () => {
  it('resalta el objetivo real y coloca la tarjeta a su lado, sin taparlo', async () => {
    stubApi();
    renderTour();
    await screen.findByText('Tráfico observado');

    const target = rect(40, 120, 300, 48);
    pin('[data-tour-id="topbar-chips"]', target);

    act(() => tour.start('seccion-trafico'));

    const card = await screen.findByTestId('tour-card');
    expect(within(card).getByText('La barra superior')).toBeInTheDocument();
    expect(card).toHaveTextContent('Paso 1 de 2');
    expect(within(card).getByText(/Puedes probarlo aquí/)).toBeInTheDocument();

    // Cuatro bandas alrededor del objetivo, no un modal de pantalla completa.
    expect(screen.getAllByTestId('tour-shade')).toHaveLength(4);
    const ring = screen.getByTestId('tour-ring');
    expect(Number.parseFloat(getComputedStyle(ring).top)).toBe(30);
    expect(Number.parseFloat(getComputedStyle(ring).left)).toBe(110);

    const expected = placeCard(
      target,
      { width: 0, height: CARD_HEIGHT_ESTIMATE },
      { width: window.innerWidth, height: window.innerHeight },
      'bottom',
    );
    expect(cardBox(card)).toEqual({
      top: expected.top,
      left: expected.left,
      width: expected.width,
      height: expected.height,
    });
    expect(overlapArea(cardBox(card), target)).toBe(0);
  });

  it('navega a la vista y la pestaña que el paso necesita antes de medir', async () => {
    stubApi();
    const { router } = renderTour();
    await screen.findByText('Tráfico observado');

    act(() => tour.start('seccion-reglas'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/reglas'));
    expect(router.state.location.search).toBe('?tab=Simulaci%C3%B3n');

    const card = await screen.findByTestId('tour-card');
    expect(within(card).getByText('Las cuatro pestañas')).toBeInTheDocument();
    expect(within(card).getByText(/Paso 1 de 2/)).toBeInTheDocument();
  });

  it('avanza y retrocede con los botones y cierra con Escape dejando el paso guardado', async () => {
    const user = userEvent.setup();
    stubApi();
    const storage = memoryStorage();
    renderTour(['/'], { storage });
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="topbar-chips"]', rect(40, 120, 300, 48));
    pin('[data-tour-id="events-panel"]', rect(300, 60, 500, 300));

    act(() => tour.start('seccion-trafico'));
    const card = await screen.findByTestId('tour-card');

    await user.click(within(card).getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(screen.getByTestId('tour-card')).toHaveTextContent('Paso 2 de 2'));
    expect(
      within(screen.getByTestId('tour-card')).getByText('Las conexiones analizadas'),
    ).toBeInTheDocument();

    await user.click(
      within(screen.getByTestId('tour-card')).getByRole('button', { name: 'Anterior' }),
    );
    await waitFor(() => expect(screen.getByTestId('tour-card')).toHaveTextContent('Paso 1 de 2'));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('tour-card')).toBeNull());
    expect(tour.status).toBe('paused');

    expect(readProgress(storage, 1).tours['seccion-trafico']).toEqual({
      status: 'paused',
      step: 0,
    });
    expect(storage.data.has(PROGRESS_STORAGE_KEY)).toBe(true);
  });

  it('reanuda en el paso guardado después de recargar la consola', async () => {
    const user = userEvent.setup();
    stubApi();
    const storage = memoryStorage();
    const first = renderTour(['/'], { storage });
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="topbar-chips"]', rect(40, 120, 300, 48));
    pin('[data-tour-id="events-panel"]', rect(300, 60, 500, 300));

    act(() => tour.start('seccion-trafico'));
    const card = await screen.findByTestId('tour-card');
    await user.click(within(card).getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(screen.getByTestId('tour-card')).toHaveTextContent('Paso 2 de 2'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('tour-card')).toBeNull());
    first.client.clear();
    cleanup();

    stubApi();
    renderTour(['/'], { storage });
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="events-panel"]', rect(300, 60, 500, 300));

    act(() => tour.resume());

    const resumed = await screen.findByTestId('tour-card');
    expect(within(resumed).getByText('Las conexiones analizadas')).toBeInTheDocument();
    expect(resumed).toHaveTextContent('Paso 2 de 2');
  });

  it('declara el objetivo ausente en vez de omitir el paso', async () => {
    const user = userEvent.setup();
    // El borrador nunca llega: los filtros del listado no existen y el paso los promete.
    stubApi({ '/api/v1/rules/draft': { respond: pendingResponse } });
    renderTour(['/reglas'], { targetTimeoutMs: 40 });
    await screen.findByText('Reglas y revisiones');

    act(() => tour.start('seccion-reglas'));
    const first = await screen.findByTestId('tour-card');
    expect(within(first).getByText('Las cuatro pestañas')).toBeInTheDocument();

    await user.click(within(first).getByRole('button', { name: 'Siguiente' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No encuentro el elemento «rules-filters»');
    const shown = screen.getByTestId('tour-card');
    expect(within(shown).getByRole('button', { name: 'Finalizar' })).toBeDisabled();
    expect(within(shown).getByRole('button', { name: 'Reintentar' })).toBeEnabled();
    // El paso sigue siendo el dos: no se ha saltado nada.
    expect(tour.stepNumber).toBe(2);
    expect(tour.phase).toBe('missing');
  });

  it('contiene el foco en la tarjeta y no deja escapar el tabulador', async () => {
    const user = userEvent.setup();
    stubApi();
    renderTour();
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="topbar-chips"]', rect(40, 120, 300, 48));

    act(() => tour.start('seccion-trafico'));
    const card = await screen.findByTestId('tour-card');
    await waitFor(() => expect(card).toHaveFocus());

    const close = within(card).getByRole('button', { name: 'Cerrar' });
    await user.tab();
    expect(close).toHaveFocus();

    await user.tab();
    expect(within(card).getByRole('button', { name: 'Siguiente' })).toHaveFocus();

    await user.tab();
    expect(close).toHaveFocus();
  });

  it('no ejecuta ninguna mutación privilegiada durante el recorrido', async () => {
    const user = userEvent.setup();
    stubApi();
    renderTour();
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="topbar-chips"]', rect(40, 120, 300, 48));
    pin('[data-tour-id="events-panel"]', rect(300, 60, 500, 300));

    act(() => tour.start('seccion-trafico'));
    const card = await screen.findByTestId('tour-card');
    await user.click(within(card).getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(screen.getByTestId('tour-card')).toHaveTextContent('Paso 2 de 2'));
    await user.click(
      within(screen.getByTestId('tour-card')).getByRole('button', { name: 'Finalizar' }),
    );
    await waitFor(() => expect(tour.status).toBe('finished'));

    // MONITOR, VALIDATE y SIMULATE son POST con cuerpo: lecturas por contrato. Cualquier otro
    // POST, y todo PUT/PATCH/DELETE, sería una escritura, y aquí no puede aparecer ninguna.
    const bodiedReads = ['/api/v1/traffic/monitor', '/api/v1/rules/validate', '/api/v1/simulation'];
    const offending = vi
      .mocked(fetch)
      .mock.calls.map(([input, init]) => ({
        path: new URL(String(input), 'http://127.0.0.1').pathname,
        method: init?.method ?? 'GET',
      }))
      .filter(
        ({ path, method }) =>
          method === 'PUT' ||
          method === 'PATCH' ||
          method === 'DELETE' ||
          (method === 'POST' && !bodiedReads.includes(path)),
      );

    expect(offending).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(0);
  });

  it('no reabre el tutorial solo al recargar: el progreso queda en pausa', async () => {
    stubApi();
    const storage = memoryStorage();
    renderTour(['/'], { storage });
    await screen.findByText('Tráfico observado');
    pin('[data-tour-id="topbar-chips"]', rect(40, 120, 300, 48));

    act(() => tour.start('seccion-trafico'));
    await screen.findByTestId('tour-card');
    act(() => tour.close());
    await waitFor(() => expect(screen.queryByTestId('tour-card')).toBeNull());
    expect(tour.status).toBe('paused');
    expect(screen.queryByTestId('tour-root')).toBeNull();
  });

  it('falla si se usa el hook fuera del proveedor', () => {
    function Orphan() {
      useTour();
      return null;
    }
    expect(() => render(<Orphan />)).toThrow('useTour() necesita <TourProvider> por encima');
  });
});

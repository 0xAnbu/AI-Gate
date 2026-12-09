/**
 * El centro de ayuda como entrada real al motor.
 *
 * Lo que se comprueba aquí es la promesa del paso `intro-help` del contenido: el botón «?» abre
 * los tutoriales disponibles, su progreso y la forma de empezarlos, reanudarlos o repetirlos. Y lo
 * que **no** puede pasar: que la ayuda ofrezca un recorrido que el registro no tiene (los pasos
 * pendientes de `pending.ts` no aparecen) o que arranque un tutorial que no puede resaltar nada.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TraficoPage } from '../../pages/trafico/TraficoPage';
import { ReglasPage } from '../../pages/reglas/ReglasPage';
import { stubApi } from '../../../tests/support';
import { TOUR_CATALOG, TOUR_REGISTRY } from './content';
import { PENDING_STEPS } from './pending';
import { PROGRESS_STORAGE_KEY, readProgress, type ProgressStorage } from './storage';
import { TourHelp } from './TourHelp';
import { TourProvider, useTour, type TourContextValue } from './TourProvider';
import type { TourRect } from './placement';

let tour: TourContextValue;

function Probe() {
  tour = useTour();
  return null;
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

/**
 * Marco de prueba equivalente al real: proveedor + botón de ayuda + la vista. Se compone aquí en
 * lugar de montar `MainLayout` para poder espiar el contexto del tutorial con `Probe`.
 */
function renderHelp(initial: string[] = ['/'], storage: ProgressStorage = memoryStorage()) {
  // Almacén propio por render: el `localStorage` del entorno es compartido entre las pruebas del
  // fichero y el progreso que deja una (la tarjeta de primer acceso marca `skipped` al pintarse)
  // reaparecía en la siguiente, haciendo que una fila dijera «omitido» donde se espera un
  // recorrido intacto. Cada prueba arranca sin progreso, como un operador nuevo.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      {
        element: (
          <TourProvider storage={storage}>
            <Probe />
            <TourHelp />
            <Outlet />
          </TourProvider>
        ),
        children: [
          { index: true, element: <TraficoPage /> },
          { path: 'reglas', element: <ReglasPage /> },
        ],
      },
    ],
    { initialEntries: initial },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const DEFAULT_ANCHOR_BOX: TourRect = { top: 200, left: 120, width: 420, height: 160 };

beforeEach(() => {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ): DOMRect {
    if (this.hasAttribute('data-tour-id')) {
      const box = DEFAULT_ANCHOR_BOX;
      return {
        ...box,
        x: box.left,
        y: box.top,
        right: box.left + box.width,
        bottom: box.top + box.height,
        toJSON: () => box,
      } as DOMRect;
    }
    return original.call(this);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('centro de ayuda', () => {
  it('el botón está activo, se anuncia y refleja si el menú está abierto', async () => {
    const user = userEvent.setup();
    stubApi();
    renderHelp();
    await screen.findByText('Tráfico observado');

    const trigger = screen.getByTestId('tour-help');
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveAccessibleName('Ayuda y tutoriales');
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tour-help-menu')).toBeInTheDocument();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('tour-help-menu')).not.toBeInTheDocument();
  });

  it('ofrece el tutorial de la sección en la que está el operador', async () => {
    const user = userEvent.setup();
    stubApi();
    renderHelp(['/reglas']);
    await screen.findByText('Reglas y revisiones');

    await user.click(screen.getByTestId('tour-help'));
    expect(screen.getByTestId('tour-help-section')).toHaveTextContent('Tutorial de esta sección');
    expect(screen.getByTestId('tour-help-section')).toHaveTextContent(
      TOUR_REGISTRY.tours.get('seccion-reglas-borrador')?.title ?? '—',
    );
  });

  it('el centro lista exactamente los recorridos ejecutables y su progreso', async () => {
    const user = userEvent.setup();
    stubApi();
    renderHelp();
    await screen.findByText('Tráfico observado');

    await user.click(screen.getByTestId('tour-help'));
    await user.click(screen.getByTestId('tour-help-center'));

    const center = await screen.findByTestId('tour-center');
    const rows = within(center).getAllByTestId('tour-help-row');
    expect(rows).toHaveLength(TOUR_REGISTRY.tours.size);
    expect(TOUR_REGISTRY.tours.size).toBe(TOUR_CATALOG.tours.length);

    const offered = within(center)
      .getAllByTestId('tour-help-start')
      .map((button) => button.getAttribute('data-tour-step'));
    expect(offered).toEqual(TOUR_CATALOG.tours.map((candidate) => candidate.id));
    // Los títulos son los del registro, uno por fila: ni un recorrido inventado ni uno pendiente
    // (que no está en el catálogo) se cuelan en el centro de ayuda.
    for (const [index, row] of rows.entries()) {
      const title = TOUR_CATALOG.tours[index]?.title ?? '—';
      expect(row).toHaveTextContent(title);
    }
    for (const step of PENDING_STEPS) expect(center.textContent).not.toContain(step.stepId);
    expect(within(center).getAllByTestId('tour-help-row')[0]).toHaveTextContent('sin empezar');
  });

  it('empezar desde el centro arranca el recorrido y lo ancla a un objetivo real', async () => {
    const user = userEvent.setup();
    stubApi();
    renderHelp();
    await screen.findByText('Tráfico observado');

    await user.click(screen.getByTestId('tour-help'));
    await user.click(screen.getByTestId('tour-help-section'));

    const card = await screen.findByTestId('tour-card');
    // El primer paso del recorrido de Tráfico resalta la cabecera de la vista.
    expect(
      within(card).getByText(TOUR_REGISTRY.tours.get('seccion-trafico')?.steps[0]?.title ?? '—'),
    ).toBeInTheDocument();
    // El resaltado se mide sobre el anclaje real (la geometría llega en el siguiente fotograma).
    expect(await screen.findByTestId('tour-ring')).toBeInTheDocument();
    expect(screen.queryByTestId('tour-center')).not.toBeInTheDocument();
  });

  it('reanuda en el paso guardado y «Esc» cierra devolviendo el foco al botón', async () => {
    const user = userEvent.setup();
    stubApi();
    const storage = memoryStorage();
    storage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        schema: 2,
        content: TOUR_CATALOG.version,
        tours: { 'seccion-trafico': { status: 'paused', step: 3 } },
      }),
    );
    renderHelp(['/'], storage);
    await screen.findByText('Tráfico observado');

    await user.click(screen.getByTestId('tour-help'));
    await user.click(screen.getByTestId('tour-help-center'));
    const center = await screen.findByTestId('tour-center');
    const resume = within(center)
      .getAllByTestId('tour-help-start')
      .find((button) => button.getAttribute('data-tour-step') === 'seccion-trafico');
    expect(resume).toHaveTextContent('Reanudar');
    expect(within(center).getByText(/en curso · paso 4/)).toBeInTheDocument();

    await user.click(resume as HTMLElement);
    const card = await screen.findByTestId('tour-card');
    expect(card).toHaveTextContent('Paso 4 de');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('tour-card')).not.toBeInTheDocument());
    expect(tour.status).toBe('paused');

    // El foco vuelve al botón de ayuda, no se queda en el portal cerrado.
    await user.click(screen.getByTestId('tour-help'));
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('tour-help')).toHaveFocus();
  });

  it('reiniciar el progreso exige dos pulsaciones y lo borra del almacén', async () => {
    const user = userEvent.setup();
    stubApi();
    const storage = memoryStorage();
    storage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        schema: 2,
        content: TOUR_CATALOG.version,
        tours: { intro: { status: 'finished', step: 0 } },
      }),
    );
    renderHelp(['/'], storage);
    await screen.findByText('Tráfico observado');

    await user.click(screen.getByTestId('tour-help'));
    await user.click(screen.getByTestId('tour-help-center'));
    const center = await screen.findByTestId('tour-center');
    const resetButton = within(center).getByRole('button', { name: 'Reiniciar todo el progreso' });

    await user.click(resetButton);
    // La primera pulsación solo arma la confirmación: el progreso sigue ahí.
    expect(readProgress(storage, TOUR_CATALOG.version).tours.intro).toBeDefined();
    expect(
      within(center).getByRole('button', { name: /Pulsa otra vez para borrar el progreso/ }),
    ).toBeInTheDocument();

    await user.click(
      within(center).getByRole('button', { name: /Pulsa otra vez para borrar el progreso/ }),
    );
    await waitFor(() => expect(screen.queryByTestId('tour-center')).not.toBeInTheDocument());
    expect(readProgress(storage, TOUR_CATALOG.version).tours).toEqual({});
    expect(tour.progress.tours).toEqual({});
  });

  it('un recorrido pausado se puede reanudar sin abrir el centro de ayuda', async () => {
    stubApi();
    const storage = memoryStorage();
    storage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        schema: 2,
        content: TOUR_CATALOG.version,
        tours: { 'seccion-trafico': { status: 'paused', step: 1 } },
      }),
    );
    renderHelp(['/'], storage);
    await screen.findByText('Tráfico observado');

    act(() => tour.resume());
    const card = await screen.findByTestId('tour-card');
    expect(card).toHaveTextContent('Paso 2 de');
  });
});

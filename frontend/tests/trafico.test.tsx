import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  CSRF_HEADER,
  CSRF_TOKEN,
  DECISIONS,
  MONITOR,
  jsonResponse,
  pendingResponse,
  renderApp,
  requestedPaths,
  stubApi,
} from './support';
import { forgetSession } from '../src/api/client';

describe('marco de la consola', () => {
  it('rinde en el menú lateral las dos vistas del baseline y marca la activa', async () => {
    stubApi();
    renderApp(['/']);

    const nav = screen.getByRole('navigation', { name: 'Operaciones' });
    expect(within(nav).getByRole('link', { name: 'Tráfico' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Reglas' })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('AIGATE · E8 · LABORATORIO LOCAL')).toBeInTheDocument();
    expect(await screen.findByText('Tráfico observado')).toBeInTheDocument();
  });

  it('marca Reglas cuando la ruta es la de Reglas', async () => {
    stubApi();
    renderApp(['/reglas']);

    const nav = screen.getByRole('navigation', { name: 'Operaciones' });
    expect(within(nav).getByRole('link', { name: 'Reglas' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByText('Reglas y revisiones')).toBeInTheDocument();
  });

  it('la ruta /trafico del baseline lleva a la vista de Tráfico', async () => {
    stubApi();
    const { router } = renderApp(['/trafico']);

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByText('Tráfico observado')).toBeInTheDocument();
  });

  it('una ruta inexistente declara que no existe y ofrece la vista real', async () => {
    stubApi();
    renderApp(['/no-existe']);

    expect(await screen.findByText('Esta vista no existe en la consola')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Tráfico' })).toHaveAttribute('href', '/');
  });
});

describe('vista Tráfico · cabecera y tabla', () => {
  it('publica los chips del baseline y las cifras reales del motor', async () => {
    stubApi();
    renderApp(['/']);

    expect(await screen.findByText('MODO MONITOR')).toBeInTheDocument();
    expect(await screen.findByText('FIXTURE SINTÉTICO')).toBeInTheDocument();
    expect(await screen.findByText('CONTEXTO NOT_RUNNING')).toBeInTheDocument();
    expect(screen.getByText('LOOPBACK · SIN PRIVILEGIOS')).toBeInTheDocument();

    const observed = (await screen.findByText('FLUJOS OBSERVADOS')).closest('article');
    expect(observed).toHaveTextContent('6');
    expect(observed).toHaveTextContent('6 filtrados');
    expect(observed).toHaveTextContent('flujos completados · 5 s de capturas');

    const blocked = screen.getByText('DECISIONES BLOCK').closest('article');
    expect(blocked).toHaveTextContent('6 ALLOW');
    expect(blocked).toHaveTextContent('decisión de política, no bloqueo efectivo');

    const review = screen.getByText('REVIEW / ALERT').closest('article');
    expect(review).toHaveTextContent('0 / 0');
    expect(review).toHaveTextContent('revisión r0002');
  });

  it('pinta la tabla con las doce columnas del baseline y una fila por evento', async () => {
    stubApi();
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([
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
    ]);
    expect(within(table).getAllByRole('row')).toHaveLength(DECISIONS.length + 1);
    expect(screen.getByText('6 de 6 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument();
  });

  it('filtra por faceta y actualiza el pie con el total filtrado', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    await user.click(screen.getByRole('combobox', { name: 'Protocolo' }));
    await user.click(screen.getByRole('option', { name: 'udp' }));

    expect(screen.getByText('3 de 6 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('3 filtrados')).toBeInTheDocument();
    // El filtro es del cliente sobre el resultado del motor: no se vuelve a pedir MONITOR.
    const monitors = requestedPaths().filter((path) => path.includes('/traffic/monitor'));
    expect(monitors).toHaveLength(1);
  });

  it('no pinta paginador cuando todo cabe en una página', async () => {
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(screen.queryByRole('group', { name: 'Paginación' })).toBeNull();
  });

  it('pagina de 25 en 25 cuando hay más eventos', async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      ...DECISIONS[0],
      event_id: `evt-${index}`,
      ts: 1767225600 + index,
    }));
    stubApi({
      '/api/v1/traffic/monitor': { body: { ...MONITOR, decisions: many, events: 30 } },
    });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Página siguiente'));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(6);
  });

  it('abre el detalle del evento elegido y su traza', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const inspector = screen.getByLabelText('Inspeccionar evento');
    await user.selectOptions(inspector, 'lab-agent-18080-1');

    expect(await screen.findByText('Detalle del evento')).toBeInTheDocument();
    expect(screen.getByText('Evidencia determinista')).toBeInTheDocument();
    expect(
      screen.getByText('sin regla coincidente: política por defecto ALLOW con registro'),
    ).toBeInTheDocument();

    await user.click(
      screen.getByText('Traza de evaluación (resultado por regla hasta la ganadora)'),
    );
    expect(screen.getByText(/wl-demo-api/)).toBeInTheDocument();
  });

  it('el replay no arranca solo y no envía ninguna escritura al empezar', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    // El panel existe con el estado del primer acceso: en pausa, sin reproducir.
    expect(await screen.findByText('Replay histórico')).toBeInTheDocument();
    const summary = await screen.findByTestId('replay-summary');
    expect(summary).toHaveTextContent('en pausa');
    expect(summary).toHaveTextContent('histórico · Fixture sintético · events-lab-e7.json');
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeDisabled();
    const before = requestedPaths();

    await user.click(screen.getByRole('button', { name: 'Iniciar' }));
    expect(screen.getByRole('button', { name: 'Iniciar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeEnabled();
    // El replay es del cliente: no añade ni una petición (ni /traffic/replay ni mutaciones).
    expect(requestedPaths()).toEqual(before);
  });

  it('no ofrece controles de aplicación desde Tráfico: eso vive en Reglas', async () => {
    stubApi();
    renderApp(['/']);

    await screen.findByText('Replay histórico');
    expect(screen.queryByRole('button', { name: /Previsualizar aplicación/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Retirar filtro/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Recargar fuente' })).toBeInTheDocument();
  });
});

describe('vista Tráfico · estados', () => {
  it('muestra la carga mientras no llega la lista de fuentes', async () => {
    stubApi({ '/api/v1/sources': { respond: pendingResponse } });
    renderApp(['/']);

    expect(await screen.findByText('Evaluando la fuente elegida…')).toBeInTheDocument();
    expect(screen.queryByText('FLUJOS OBSERVADOS')).not.toBeInTheDocument();
  });

  it('muestra el error del contrato con su código estable', async () => {
    stubApi({
      '/api/v1/sources': {
        respond: () =>
          jsonResponse(
            { error: { code: 'service_unavailable', message: 'El almacén no está listo' } },
            503,
          ),
      },
    });
    renderApp(['/']);

    const alerts = await screen.findAllByRole('alert');
    const text = alerts.map((alert) => alert.textContent).join(' ');
    expect(text).toContain('No se pudo leer la lista de fuentes');
    expect(text).toContain('El almacén no está listo');
    expect(text).toContain('service_unavailable');
  });

  it('sin fuente publicada no pide MONITOR y lo dice', async () => {
    stubApi({ '/api/v1/sources': { body: [] } });
    renderApp(['/']);

    expect(await screen.findByText('Elige una fuente de tráfico.')).toBeInTheDocument();
    expect(screen.getByText('SIN FUENTE')).toBeInTheDocument();
    expect(requestedPaths().some((path) => path.includes('/traffic/monitor'))).toBe(false);
  });

  it('muestra el vacío cuando la fuente no tiene ningún evento', async () => {
    stubApi({
      '/api/v1/traffic/monitor': { body: { decisions: [], events: 0, revision: 'r0001' } },
    });
    renderApp(['/']);

    expect(await screen.findByText('La fuente no contiene eventos.')).toBeInTheDocument();
    // La tira de métricas publica ceros: hay cálculo real, con cero eventos.
    const observed = (await screen.findByText('FLUJOS OBSERVADOS')).closest('article');
    expect(observed).toHaveTextContent('0');
    expect(screen.queryByRole('table', { name: 'Eventos y decisiones' })).toBeNull();
  });

  it('declara los eventos ilegibles en vez de pintarlos a medias', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        body: { decisions: [{ event_id: 'x' }, { ...DECISIONS[0] }], events: 2 },
      },
    });
    renderApp(['/']);

    expect(
      await screen.findByText(
        '1 evento(s) de la fuente no traían la identidad mínima (event_id y action) y no se representan.',
      ),
    ).toBeInTheDocument();
  });
});

describe('sesión local y testigo CSRF', () => {
  it('manda el testigo de la sesión en la mutación de MONITOR', async () => {
    forgetSession();
    stubApi();
    renderApp(['/']);
    await screen.findByText('FLUJOS OBSERVADOS');

    const monitor = vi
      .mocked(fetch)
      .mock.calls.find(([input]) => String(input).includes('/traffic/monitor'));
    expect(monitor?.[1]?.method).toBe('POST');
    expect(monitor?.[1]?.headers).toMatchObject({ [CSRF_HEADER]: CSRF_TOKEN });
    expect(requestedPaths().some((path) => path.endsWith('/session'))).toBe(true);
  });

  it('publica el rechazo del contrato como error, sin reintentar la mutación', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        respond: () =>
          jsonResponse(
            {
              error: {
                code: 'csrf_invalid',
                message: 'Falta la sesión local o su testigo de seguridad.',
              },
            },
            403,
          ),
      },
    });
    renderApp(['/']);

    const alerts = await screen.findAllByRole('alert');
    const text = alerts.map((alert) => alert.textContent).join(' ');
    expect(text).toContain('csrf_invalid');
    expect(text).toContain('Falta la sesión local');
    const attempts = requestedPaths().filter((path) => path.includes('/traffic/monitor'));
    expect(attempts).toHaveLength(1);
  });
});

describe('garantías de pintado', () => {
  it('pinta los datos del backend como texto y nunca como HTML', async () => {
    const injected = '<img src=x onerror="alert(1)">';
    stubApi({
      '/api/v1/sources': {
        body: [{ id: 'fixture:events-lab-e7.json', kind: 'fixture', label: injected, detail: '' }],
      },
    });
    renderApp(['/']);

    expect(await screen.findByText(`Fuente ${injected}`)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.innerHTML).toContain('&lt;img');
  });

  it('no monta la tabla de eventos cuando solo hay estado vacío', async () => {
    stubApi({ '/api/v1/sources': { body: [] } });
    renderApp(['/']);

    await screen.findByText('Elige una fuente de tráfico.');
    expect(screen.queryByRole('table', { name: 'Eventos y decisiones' })).toBeNull();
  });
});

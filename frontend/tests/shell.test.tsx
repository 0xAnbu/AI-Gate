import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { forgetSession } from '../src/api/client';

import {
  CSRF_HEADER,
  CSRF_TOKEN,
  HELPER_NOT_CONSULTED,
  jsonResponse,
  pendingResponse,
  renderApp,
  stubApi,
} from './support';

describe('marco de la consola', () => {
  it('rinde en el menú lateral las dos vistas del baseline y marca la activa', async () => {
    stubApi();
    renderApp(['/']);

    const nav = screen.getByRole('navigation', { name: 'Operaciones' });
    const tráfico = within(nav).getByRole('link', { name: 'Tráfico' });
    const reglas = within(nav).getByRole('link', { name: 'Reglas' });

    expect(tráfico).toHaveAttribute('aria-current', 'page');
    expect(reglas).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Operaciones')).toBeInTheDocument();
    expect(screen.getByText('NETWORK SECURITY')).toBeInTheDocument();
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
    expect(within(nav).getByRole('link', { name: 'Tráfico' })).not.toHaveAttribute('aria-current');
    expect(await screen.findByText('Reglas y revisiones')).toBeInTheDocument();
  });

  it('publica el estado del helper y el backend activo que devuelve la API', async () => {
    stubApi();
    renderApp(['/']);

    expect(await screen.findByText('Helper sin consultar')).toBeInTheDocument();
    expect(screen.getByText('Estado del laboratorio desconocido')).toBeInTheDocument();
    expect(screen.queryByText(/Helper responde/)).not.toBeInTheDocument();

    expect(await screen.findByText('Backend activo')).toBeInTheDocument();
    expect(screen.getByText('Plataforma linux · transporte sudo')).toBeInTheDocument();
    expect(
      screen.getByText('Ejecución: cgroup v2 (systemd-run --user --scope)'),
    ).toBeInTheDocument();
    expect(screen.getByText('Enforcement: nftables (helper con sudo)')).toBeInTheDocument();
    expect(screen.getByText('Ámbito: network namespace')).toBeInTheDocument();
  });

  it('dice que no se ha consultado cuando la API falla, sin inventar un estado', async () => {
    stubApi({ '/api/v1/enforcement/status': { respond: () => jsonResponse({}, 500) } });
    renderApp(['/']);

    expect(await screen.findByText('Helper sin consultar')).toBeInTheDocument();
    expect(screen.queryByText('Helper responde')).not.toBeInTheDocument();
  });
});

describe('vista Tráfico', () => {
  it('rinde los chips de cabecera y la tira de métricas con las cifras del motor', async () => {
    stubApi();
    renderApp(['/']);

    expect(await screen.findByText('MODO MONITOR')).toBeInTheDocument();
    expect(await screen.findByText('FIXTURE SINTÉTICO')).toBeInTheDocument();
    expect(await screen.findByText('CONTEXTO NOT_RUNNING')).toBeInTheDocument();
    expect(screen.getByText('LOOPBACK · SIN PRIVILEGIOS')).toBeInTheDocument();

    const observed = (await screen.findByText('FLUJOS OBSERVADOS')).closest('article');
    expect(observed).not.toBeNull();
    expect(observed).toHaveTextContent('6 filtrados');
    expect(observed).toHaveTextContent('flujos completados');

    const blocked = screen.getByText('DECISIONES BLOCK').closest('article');
    expect(blocked).toHaveTextContent('6 ALLOW');
    expect(blocked).toHaveTextContent('decisión de política, no bloqueo efectivo');

    const review = screen.getByText('REVIEW / ALERT').closest('article');
    expect(review).toHaveTextContent('0 / 0');
    expect(review).toHaveTextContent('revisión r0002');
    expect(review).toHaveTextContent('requieren atención del operador');
  });

  it('declara no disponible lo que todavía no está migrado', async () => {
    stubApi();
    renderApp(['/']);

    expect(await screen.findByText('Conexiones analizadas')).toBeInTheDocument();
    expect(screen.getByText(/todavía no están disponibles en esta entrega/)).toBeInTheDocument();
    // Ni una tabla ni una métrica inventada: no hay tabla en el DOM.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('muestra la carga mientras no llega la lista de fuentes', async () => {
    stubApi({ '/api/v1/sources': { respond: pendingResponse } });
    renderApp(['/']);

    expect(await screen.findByText('Consultando las fuentes disponibles…')).toBeInTheDocument();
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

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo leer la lista de fuentes');
    expect(alert).toHaveTextContent('El almacén no está listo');
    expect(alert).toHaveTextContent('service_unavailable');
  });

  it('sin fuente seleccionable no pide MONITOR y lo dice', async () => {
    stubApi({ '/api/v1/sources': { body: [] } });
    renderApp(['/']);

    expect(await screen.findByText('No hay ninguna fuente seleccionable')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('SIN FUENTE')).toBeInTheDocument());
    const paths = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(paths.some((path) => path.includes('/traffic/monitor'))).toBe(false);
  });

  it('muestra el vacío cuando la fuente no tiene ningún evento', async () => {
    stubApi({
      '/api/v1/traffic/monitor': { body: { decisions: [], events: 0, revision: 'r0001' } },
    });
    renderApp(['/']);

    expect(await screen.findByText('La fuente no tiene eventos')).toBeInTheDocument();
    expect(screen.queryByText('FLUJOS OBSERVADOS')).not.toBeInTheDocument();
  });
});

describe('vista Reglas', () => {
  it('abre la pestaña que nombra la URL', async () => {
    stubApi();
    renderApp(['/reglas?tab=Simulación']);

    expect(await screen.findByRole('tab', { name: 'Simulación' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Borrador y reglas' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('tabpanel')).toHaveTextContent('La simulación del borrador');
  });

  it('escribe la pestaña elegida en la URL y la primera no deja parámetro', async () => {
    stubApi();
    const { router } = renderApp(['/reglas']);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: 'Historial' }));
    expect(router.state.location.search).toBe('?tab=Historial');
    expect(screen.getByRole('tab', { name: 'Historial' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('tab', { name: 'Borrador y reglas' }));
    expect(router.state.location.search).toBe('');
  });

  it('una pestaña desconocida cae en la primera', async () => {
    stubApi();
    renderApp(['/reglas?tab=Inventada']);

    expect(await screen.findByRole('tab', { name: 'Borrador y reglas' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-label', 'Borrador y reglas');
  });

  it('se mueve entre pestañas con el teclado', async () => {
    stubApi();
    const { router } = renderApp(['/reglas']);
    const user = userEvent.setup();

    const first = await screen.findByRole('tab', { name: 'Borrador y reglas' });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(router.state.location.search).toBe('?tab=Simulaci%C3%B3n');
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
    expect(monitor).toBeDefined();
    expect(monitor?.[1]?.method).toBe('POST');
    expect(monitor?.[1]?.headers).toMatchObject({ [CSRF_HEADER]: CSRF_TOKEN });
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).endsWith('/session'))).toBe(
      true,
    );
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

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('csrf_invalid');
    expect(alert).toHaveTextContent('Falta la sesión local');
    const attempts = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) => String(input).includes('/traffic/monitor'));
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

  it('un helper consultado no oculta el estado del laboratorio en otras vistas', async () => {
    stubApi({
      '/api/v1/enforcement/status': {
        body: {
          ...HELPER_NOT_CONSULTED,
          record: {
            at: '2026-01-02T03:04:05Z',
            reason: null,
            response: {
              ok: true,
              scope_verified: false,
              kernel_consistent: true,
              effective: { revision: 'r0002', digest: null },
            },
          },
        },
      },
    });
    renderApp(['/reglas']);

    expect(await screen.findByText('Helper responde')).toBeInTheDocument();
    expect(screen.getByText('Efectiva: r0002')).toBeInTheDocument();
    expect(screen.getByText('Consulta: 2026-01-02T03:04:05Z')).toBeInTheDocument();
  });
});

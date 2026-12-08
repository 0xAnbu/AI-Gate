import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { SystemPage } from '../src/pages/system/SystemPage';

const HEALTH = {
  status: 'ok',
  service: 'aigate',
  instance_id: 'abc123def456',
  version: '0.1.0',
  api_version: 'v1',
  started_at: '2024-05-01T10:20:30Z',
  uptime_seconds: 74,
};

const CAPABILITIES = {
  platform: 'linux',
  transport: 'sudo',
  capabilities: [
    {
      name: 'execution',
      implementation: 'cgroup v2',
      state: 'available',
      reason: '',
      evidence: { capability: 'execution' },
    },
    {
      name: 'capture',
      implementation: 'tcpdump/tshark → Zeek',
      state: 'unavailable',
      reason: 'faltan herramientas de captura en PATH: tcpdump',
      evidence: { capability: 'capture' },
    },
    {
      name: 'scope',
      implementation: 'network namespace',
      state: 'unvalidated',
      reason: 'no acreditado en esta plataforma',
      evidence: { capability: 'scope' },
    },
  ],
};

const fetchMock = vi.fn();

function respond(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SystemPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('SystemPage', () => {
  it('muestra datos reales del contrato: identidad, plataforma y cada capacidad', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/system/health')) return respond(HEALTH);
      if (url.endsWith('/system/capabilities')) return respond(CAPABILITIES);
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPage();

    expect(await screen.findByText('abc123def456')).toBeInTheDocument();
    expect(screen.getByText('1 min 14 s')).toBeInTheDocument();
    expect(screen.getByText('linux')).toBeInTheDocument();
    expect(screen.getByText('sudo')).toBeInTheDocument();

    expect(await screen.findByText('execution')).toBeInTheDocument();
    expect(screen.getByText('cgroup v2')).toBeInTheDocument();
    expect(screen.getByText('disponible')).toBeInTheDocument();
    expect(screen.getByText('faltan herramientas de captura en PATH: tcpdump')).toBeInTheDocument();
    expect(screen.getByText('sin acreditar')).toBeInTheDocument();
    expect(screen.getByText('sin incidencias declaradas')).toBeInTheDocument();
  });

  it('muestra el error del contrato con su código y permite reintentar', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/system/health')) return respond(HEALTH);
      return respond(
        {
          error: {
            code: 'internal_error',
            message: 'Error interno del servidor. Revisa el registro de la consola.',
          },
        },
        500,
      );
    });

    renderPage();

    // La consulta de capacidades alimenta dos tarjetas: ambas muestran el error.
    const title = await screen.findByText('No se pudieron leer las capacidades');
    const alert = title.closest('[role="alert"]');
    expect(alert).not.toBeNull();
    const scope = within(alert as HTMLElement);
    expect(scope.getByText(/Error interno del servidor/)).toBeInTheDocument();
    expect(scope.getByText('internal_error')).toBeInTheDocument();

    const calls = fetchMock.mock.calls.length;
    await userEvent.click(scope.getByRole('button', { name: /volver a consultar/i }));
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls);
  });

  it('indica que está consultando mientras el backend no responde todavía', () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    renderPage();
    expect(
      screen.getByText('Consultando la salud de la instancia', { selector: 'p' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });
});

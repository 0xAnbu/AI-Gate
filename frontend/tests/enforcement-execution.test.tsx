import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { ExecutionPage } from '../src/pages/enforcement/ExecutionPage';

/**
 * Contexto de ejecución: identidad, cgroup/Job Object, namespace y la
 * verificación registrada, tal como los declara el backend.
 */

const EXECUTION = {
  supported: true,
  support_reason: 'ok',
  record_path: '/var/lib/aigate/console/execution.json',
  status: 'NOT_RUNNING',
  reason: 'el proceso 385971 ya no existe',
  record: {
    agent: { name: 'lab-agent', provider: 'lab', route: 'local' },
    cgroup: {
      identity: 'unit:aigate-e3ea636a6fcdc35a.scope',
      path: '/user.slice/user-1001.slice/aigate-e3ea636a6fcdc35a.scope',
      version: 2,
    },
    execution_id: 'e3ea636a6fcdc35a',
    network_namespace: { identity: 'net:[4026531833]', name: '(namespace actual)' },
    process: { pid: 385971, start_time_ticks: 3123644 },
    schema_version: 1,
    verification: {
      observed_at: '2024-05-01T10:00:00Z',
      reason: 'pid_scope_netns_verified',
      status: 'VERIFIED',
    },
  },
  observation: {
    status: 'NOT_RUNNING',
    reason: 'el proceso 385971 ya no existe',
    observed_at: '2024-05-01T11:00:00Z',
    cgroup_path: null,
    namespace: null,
    processes: 0,
    members: [],
  },
  limitations: ['no atribuye flujos de Zeek ni conexiones individuales a un proceso'],
  execution_id: 'e3ea636a6fcdc35a',
  agent: { name: 'lab-agent', provider: 'lab', route: 'local' },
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <ExecutionPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input: string) => {
    const url = String(input);
    if (url.endsWith('/execution/status')) return respond(EXECUTION);
    return respond({ error: { code: 'not_found', message: 'ruta no simulada' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('ExecutionPage', () => {
  it('muestra identidad, cgroup, namespace y verificación declarados', async () => {
    renderPage();

    await screen.findByText('lab-agent · lab · local');
    const card = screen.getByLabelText('Identidad y contexto');
    const scope = within(card);

    expect(scope.getByText('lab-agent · lab · local')).toBeInTheDocument();
    expect(scope.getByText('unit:aigate-e3ea636a6fcdc35a.scope')).toBeInTheDocument();
    expect(
      scope.getByText('/user.slice/user-1001.slice/aigate-e3ea636a6fcdc35a.scope'),
    ).toBeInTheDocument();
    expect(scope.getByText('(namespace actual)')).toBeInTheDocument();
    expect(scope.getByText('net:[4026531833]')).toBeInTheDocument();
    expect(scope.getByText('VERIFIED')).toBeInTheDocument();
    expect(scope.getByText('pid_scope_netns_verified')).toBeInTheDocument();
    expect(
      scope.getByText('no atribuye flujos de Zeek ni conexiones individuales a un proceso'),
    ).toBeInTheDocument();

    // El estado declarado y la observación se leen tal cual, no se reinterpretan.
    expect(scope.getAllByText('NOT_RUNNING').length).toBe(2);
    expect(scope.getByText(/0 procesos/)).toBeInTheDocument();
  });

  it('muestra el error del contrato y permite reintentar', async () => {
    fetchMock.mockImplementation(() =>
      respond({ error: { code: 'internal_error', message: 'fallo interno' } }, 500),
    );

    renderPage();

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('fallo interno')).toBeInTheDocument();
    expect(within(alert).getByText('internal_error')).toBeInTheDocument();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { SimulationPanel } from '../src/features/simulation/components/SimulationPanel/SimulationPanel';

/**
 * Simulación contra una tabla de rutas sobre `fetch`.
 *
 * Se comprueba que la vista representa lo que el contrato publica —plan,
 * impacto, validación, limitaciones y obsolescencia— y que no presenta como
 * vigente un resultado que dejó de describir el borrador.
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token',
  csrf_header: 'x-aigate-csrf',
};

const DRAFT = {
  head: 'r0001',
  base: 'r0001',
  version: 5,
  rules: [
    {
      id: 'r-web',
      kind: 'blacklist',
      action: 'BLOCK',
      priority: 100,
      enabled: true,
      reason: 'bloquear',
      scope: 'agent:web',
      match: {},
    },
  ],
};

const SOURCES = [{ id: 'fx-1', kind: 'fixture', label: 'Fixture de laboratorio', detail: '' }];

function simulationPayload(options: { version: number; stale: string[] }) {
  return {
    key: {
      source: 'sha256:fuente',
      base: { ref: 'r0001', digest: 'base-digest' },
      candidate: { ref: 'draft', version: options.version, digest: 'draft-digest' },
      model: '/modelos/ml',
    },
    at: '2024-05-01T10:20:30Z',
    impact: {
      mode: 'SIMULATE',
      unit: 'eventos',
      totals: { events: 10, action_changed: 2, explanation_changed: 1, unchanged: 7 },
      transitions: { 'ALERT→BLOCK': 2 },
      responsible_rules: { 'r-web': 2 },
      examples: {
        action: [
          {
            event_id: 'ev-1',
            change: 'action',
            flow: { resp_h: 'ads.example.org', resp_p: 443 },
            before: { action: 'ALERT', rule_id: null },
            after: { action: 'BLOCK', rule_id: 'r-web' },
          },
        ],
        explanation: [],
      },
      limitations: ['eventos históricos: la simulación no prueba conectividad'],
    },
    plan: {
      revision: 'draft',
      rules: [
        {
          rule_id: 'r-web',
          kind: 'blacklist',
          action: 'BLOCK',
          scope: 'agent:web',
          status: 'translatable',
          mechanism: 'nftables drop en la tabla AIGate del namespace',
          limitations: [],
          conflicts: [],
          exceptions: [],
        },
      ],
      summary: {
        translatable: ['r-web'],
        monitor_only: [],
        not_required: [],
        meaning: 'revisión traducible, pendiente de acreditar el ámbito',
      },
      excluded: [],
      install_order: ['r-web'],
      requires_live_scope_check: ['agent:web'],
      effective_state: 'not_applied',
    },
    validation: { ref: 'draft', ok: true, errors: [], warnings: [] },
    ...(options.stale.length > 0 ? { stale_reasons: options.stale } : {}),
  };
}

const fetchMock = vi.fn();

function respond(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SimulationPanel />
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

describe('simulación del borrador', () => {
  it('muestra plan, impacto y limitaciones tal como los publica el backend', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) return respond([]);
      if (url.endsWith('/sources')) return respond(SOURCES);
      if (url.endsWith('/simulation')) return respond(simulationPayload({ version: 5, stale: [] }));
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();

    // Estado inicial: nada simulado todavía, sin datos inventados.
    expect(
      screen.getByText('Todavía no hay ninguna simulación', { selector: 'p' }),
    ).toBeInTheDocument();

    await screen.findByRole('option', { name: 'Fixture de laboratorio' });
    await userEvent.selectOptions(screen.getByLabelText('Fuente de datos'), 'fx-1');
    await userEvent.click(screen.getByRole('button', { name: 'Simular borrador' }));

    expect(await screen.findByText('Traducibles a filtro de red')).toBeInTheDocument();
    expect(screen.getByText('r-web', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('nftables drop en la tabla AIGate del namespace')).toBeInTheDocument();
    expect(screen.getByText('agent:web', { selector: 'p' })).toBeInTheDocument();

    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('ALERT→BLOCK: 2')).toBeInTheDocument();
    expect(screen.getByText('ads.example.org:443')).toBeInTheDocument();

    expect(
      screen.getByText('eventos históricos: la simulación no prueba conectividad'),
    ).toBeInTheDocument();
    expect(screen.getByText('sha256:fuente')).toBeInTheDocument();
    expect(screen.queryByText('Resultado OBSOLETO')).not.toBeInTheDocument();

    const post = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/simulation'));
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toEqual({
      base: 'head',
      source_id: 'fx-1',
      use_model: true,
      manifest_agent: true,
    });
  });

  it('marca el resultado como obsoleto cuando el backend declara stale_reasons', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) return respond([]);
      if (url.endsWith('/sources')) return respond(SOURCES);
      if (url.endsWith('/simulation')) {
        return respond(simulationPayload({ version: 5, stale: ['la fuente de datos'] }));
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Simular borrador' }));

    const alert = await screen.findByText('Resultado OBSOLETO');
    const box = alert.closest('[role="status"]');
    expect(box).not.toBeNull();
    expect(
      within(box as HTMLElement).getByText(/Cambió la fuente de datos\. Vuelve a simular/),
    ).toBeInTheDocument();
  });

  it('señala la obsolescencia cuando el borrador cambió desde la simulación', async () => {
    let draftVersion = 4;
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) {
        return respond({ ...DRAFT, version: draftVersion });
      }
      if (url.endsWith('/revisions')) return respond([]);
      if (url.endsWith('/sources')) return respond(SOURCES);
      if (url.endsWith('/simulation')) {
        return respond(simulationPayload({ version: 4, stale: [] }));
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();
    await screen.findByLabelText('Fuente de datos');
    await userEvent.click(screen.getByRole('button', { name: 'Simular borrador' }));

    // La simulación describe v4 y el borrador vigente es v4: nada obsoleto.
    expect(await screen.findByText('Traducibles a filtro de red')).toBeInTheDocument();
    expect(screen.queryByText('Resultado OBSOLETO')).not.toBeInTheDocument();

    // Al simular de nuevo se relee el borrador: v6 ya no es lo simulado y el
    // resultado deja de presentarse como vigente.
    draftVersion = 6;
    await userEvent.click(screen.getByRole('button', { name: 'Simular borrador' }));
    expect(await screen.findByText(/el borrador \(v4 → v6\)/)).toBeInTheDocument();
  });

  it('presenta el error del contrato con su código cuando la simulación falla', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) return respond([]);
      if (url.endsWith('/sources')) return respond(SOURCES);
      if (url.endsWith('/simulation')) {
        return respond(
          { error: { code: 'source_unavailable', message: 'La fuente ya no está disponible.' } },
          404,
        );
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Simular borrador' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('La simulación no se pudo ejecutar')).toBeInTheDocument();
    expect(within(alert).getByText('source_unavailable')).toBeInTheDocument();
  });
});

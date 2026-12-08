import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { RevisionsPanel } from '../src/features/rules/components/RevisionsPanel/RevisionsPanel';

/**
 * Historial de revisiones contra una tabla de rutas sobre `fetch`.
 *
 * Se comprueba lo que el operador ve y lo que viaja al backend: `expected_version`
 * en cada mutación, la diferencia calculada en backend y la restauración del
 * borrador (que nunca aplica nada en el sistema).
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token',
  csrf_header: 'x-aigate-csrf',
};

const RULE = {
  id: 'r-web',
  kind: 'blacklist',
  action: 'BLOCK',
  priority: 100,
  enabled: true,
  reason: 'bloquear el anunciante',
  scope: 'agent:web',
  match: { domain: ['ads.example.org'] },
};

const DRAFT = { head: 'r0001', base: 'r0001', version: 3, rules: [RULE] };

const REVISION_R1 = {
  id: 'r0001',
  parent: null,
  created_at: '2024-05-01T10:20:30Z',
  message: 'política inicial',
  restored_from: null,
  rules: 1,
  enabled: 1,
  digest: 'd1',
  seq: 1,
  is_head: true,
  saved: true,
  applied: false,
};

const REVISION_R2 = {
  ...REVISION_R1,
  id: 'r0002',
  parent: 'r0001',
  message: 'alta de r-web',
  digest: 'd2',
  seq: 2,
  created: true,
  outcome: 'saved',
  effective_state: 'not_applied',
};

const DIFF = {
  from: 'r0001',
  to: 'draft',
  added: [RULE],
  removed: [],
  changed: [],
  unchanged: 1,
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

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <RevisionsPanel />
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

describe('historial de revisiones', () => {
  it('publica el borrador como revisión con la versión esperada', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) {
        if (init?.method === 'POST') return respond({ revision: REVISION_R2, created: true }, 201);
        return respond([REVISION_R1]);
      }
      if (url.includes('/revisions/diff')) return respond(DIFF);
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();

    expect(await screen.findByText('r0001')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Mensaje de la revisión'), 'alta de r-web');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }));

    expect(await screen.findByText(/Revisión r0002 publicada/i)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/revisions') && (init as RequestInit | undefined)?.method === 'POST',
    );
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toEqual({ message: 'alta de r-web', expected_version: 3 });
  });

  it('muestra la diferencia calculada en backend entre dos referencias', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) return respond([REVISION_R1]);
      if (url.includes('/revisions/diff')) return respond(DIFF);
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();

    expect(await screen.findByText('1 alta(s)')).toBeInTheDocument();
    expect(screen.getByText('0 baja(s)')).toBeInTheDocument();
    expect(screen.getByText('Añadidas')).toBeInTheDocument();
    const diffCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/revisions/diff'));
    expect(String(diffCall?.[0])).toContain('old=head');
    expect(String(diffCall?.[0])).toContain('new=draft');
  });

  it('restaura una revisión en el borrador con expected_version', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) return respond([REVISION_R1]);
      if (url.includes('/revisions/diff')) return respond(DIFF);
      if (url.includes('/revisions/r0001/restore') && init?.method === 'POST') {
        return respond({ revision: { ...REVISION_R1, seq: 4, restored_from: 'r0001' } }, 201);
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Restaurar la revisión r0001' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Restaurar una revisión en el borrador',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restaurar en el borrador' }));

    expect(await screen.findByText(/Borrador sustituido por r0001/i)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('/revisions/r0001/restore'),
    );
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body.expected_version).toBe(3);
  });

  it('presenta el conflicto de versión sin reintentar por su cuenta', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/draft')) return respond(DRAFT);
      if (url.endsWith('/revisions')) {
        if (init?.method === 'POST') {
          return respond(
            { error: { code: 'revision_conflict', message: 'el borrador cambió' } },
            409,
          );
        }
        return respond([REVISION_R1]);
      }
      if (url.includes('/revisions/diff')) return respond(DIFF);
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderPanel();
    await screen.findByText('r0001');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('La operación no se aplicó')).toBeInTheDocument();
    expect(within(alert).getByText('revision_conflict')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/revisions')),
      ).toHaveLength(2),
    );
  });
});

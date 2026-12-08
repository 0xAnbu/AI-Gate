import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { EnforcementPage } from '../src/pages/enforcement/EnforcementPage';

/**
 * Preparar y confirmar: la confirmación caducada (`409 stale`) no reenvía nada
 * y el aviso `removes_all` exige reconocimiento explícito antes de habilitar el
 * envío.
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token-de-prueba',
  csrf_header: 'x-aigate-csrf',
};

const STATUS = {
  record: {
    at: '2024-05-01T10:20:30Z',
    error: null,
    identity: { ok: true, problem: null },
    response: { ok: true },
  },
  correlation: { state: 'reconciled', label: 'Reconciliada con la revisión efectiva' },
  checks: [{ check: 'helper', ok: true, detail: 'helper respondió' }],
  apply_ready: true,
  unresolved: [],
};

const OPERATION = {
  id: '0123456789abcdef0123',
  kind: 'Aplicar revisión',
  created_at: '2024-05-01T12:00:00Z',
  state: 'success',
  label: 'Aplicación exitosa',
  resolved: true,
  historical: false,
  result: 'applied',
  error: null,
  attempts: 1,
  request_id: 'e8-0123456789abcdef0123',
  helper_op_id: 'h-1',
  revision: 'r0001',
};

function confirmation(overrides: Record<string, unknown> = {}) {
  return {
    confirmation: {
      format: 1,
      id: 'fedcba9876543210fedc',
      kind: 'apply',
      agent: 'lab-agent',
      created_at: '2024-05-01T12:00:00Z',
      expires_at: '2024-05-01T12:15:00Z',
      state: 'open',
      request: { op: 'apply', agent: 'lab-agent', request_id: 'e8-fedcba9876543210fedc' },
      context: {
        agent: 'lab-agent',
        namespace: 'aigate-e1',
        process: 'lab-agent',
        status_at: '2024-05-01T12:00:00Z',
        token: 'token',
        revision: 'r0001',
        digest: 'sha256:aaa',
        plan_digest: 'sha256:bbb',
        entries: 2,
        excluded: 1,
        removes_all: false,
        preview: {
          changes: [],
          excluded: [],
          already_effective: [],
          scope: 'agent',
          op_id: 'p-1',
          at: '2024-05-01T12:00:00Z',
        },
      },
      invalid_reasons: [],
      ...overrides,
    },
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

interface Call {
  url: string;
  method: string;
  body: string | null;
}

function calls(): Call[] {
  return fetchMock.mock.calls.map(([input, init]) => ({
    url: String(input),
    method: (init as RequestInit | undefined)?.method ?? 'GET',
    body:
      typeof (init as RequestInit | undefined)?.body === 'string'
        ? ((init as RequestInit).body as string)
        : null,
  }));
}

function posts(path: string): Call[] {
  return calls().filter((call) => call.method === 'POST' && call.url.endsWith(path));
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <EnforcementPage />
    </QueryClientProvider>,
  );
}

/** Prepara una operación y abre el diálogo de confirmación. */
async function prepareAndOpenDialog(ref = 'r0001') {
  renderPage();
  const field = await screen.findByLabelText('Revisión a aplicar');
  await userEvent.type(field, ref);
  await userEvent.click(screen.getByRole('button', { name: /preparar petición/i }));
  return screen.findByRole('dialog', { name: 'Confirmar operación' });
}

let prepareResponse: () => Promise<Response>;
let confirmResponse: () => Promise<Response>;

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  prepareResponse = () => respond(confirmation(), 201);
  confirmResponse = () => respond({ operation: OPERATION, view: OPERATION });

  fetchMock.mockImplementation((input: string) => {
    const url = String(input);
    if (url.endsWith('/session')) return respond(SESSION);
    if (url.endsWith('/enforcement/status')) return respond(STATUS);
    if (url.endsWith('/operations')) return respond({ operations: [], unresolved: [] });
    if (url.endsWith('/enforcement/prepare')) return prepareResponse();
    if (url.endsWith('/enforcement/confirm')) return confirmResponse();
    return respond({ error: { code: 'not_found', message: 'ruta no simulada' } }, 404);
  });

  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('PreparePanel + ConfirmDialog', () => {
  it('prepara la petición exacta sin enviarla y confirma una única vez', async () => {
    const dialog = await prepareAndOpenDialog();

    const prepare = posts('/enforcement/prepare');
    expect(prepare).toHaveLength(1);
    expect(JSON.parse(prepare[0]?.body ?? '{}')).toEqual({ kind: 'apply', ref: 'r0001' });
    // Preparar no envía: todavía no hay confirmación enviada.
    expect(posts('/enforcement/confirm')).toHaveLength(0);

    const scope = within(dialog);
    expect(scope.getByText('Aplicar revisión')).toBeInTheDocument();
    expect(scope.getByText('e8-fedcba9876543210fedc')).toBeInTheDocument();
    expect(scope.getByText('sha256:aaa')).toBeInTheDocument();

    await userEvent.click(scope.getByRole('button', { name: /confirmar y enviar/i }));

    await waitFor(() => expect(posts('/enforcement/confirm')).toHaveLength(1));
    expect(JSON.parse(posts('/enforcement/confirm')[0]?.body ?? '{}')).toEqual({
      confirmation_id: 'fedcba9876543210fedc',
      acknowledge_removal: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('una confirmación caducada (409 stale) se muestra como tal y no reenvía', async () => {
    confirmResponse = () =>
      respond(
        {
          error: {
            code: 'stale',
            message: 'la confirmación caducó; prepárala de nuevo',
          },
        },
        409,
      );

    const dialog = await prepareAndOpenDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: /confirmar y enviar/i }));

    await waitFor(() => expect(posts('/enforcement/confirm')).toHaveLength(1));
    expect(await within(dialog).findByText('Confirmación caducada')).toBeInTheDocument();
    expect(
      within(dialog).getByText('la confirmación caducó; prepárala de nuevo'),
    ).toBeInTheDocument();
    // El envío queda cerrado: no hay segunda petición de confirmación.
    expect(within(dialog).getByRole('button', { name: /confirmar y enviar/i })).toBeDisabled();
    expect(posts('/enforcement/confirm')).toHaveLength(1);
  });

  it('exige reconocer removes_all antes de confirmar la retirada total', async () => {
    prepareResponse = () =>
      respond(
        confirmation({ context: { ...confirmation().confirmation.context, removes_all: true } }),
        201,
      );

    const dialog = await prepareAndOpenDialog();
    const scope = within(dialog);

    expect(scope.getByText('Esta petición retira todas las reglas vigentes')).toBeInTheDocument();
    const confirmButton = scope.getByRole('button', { name: /confirmar y enviar/i });
    expect(confirmButton).toBeDisabled();

    await userEvent.click(
      scope.getByRole('checkbox', {
        name: /entiendo que se retiran todas las reglas vigentes/i,
      }),
    );
    expect(confirmButton).toBeEnabled();

    await userEvent.click(confirmButton);
    await waitFor(() => expect(posts('/enforcement/confirm')).toHaveLength(1));
    expect(JSON.parse(posts('/enforcement/confirm')[0]?.body ?? '{}')).toEqual({
      confirmation_id: 'fedcba9876543210fedc',
      acknowledge_removal: true,
    });
  });

  it('muestra el error de preparación del backend', async () => {
    prepareResponse = () =>
      respond(
        {
          error: {
            code: 'precondition_failed',
            message: 'no disponible: helper (helper_missing)',
          },
        },
        409,
      );

    renderPage();
    await userEvent.type(await screen.findByLabelText('Revisión a aplicar'), 'r0001');
    await userEvent.click(screen.getByRole('button', { name: /preparar petición/i }));

    expect(await screen.findByText('no disponible: helper (helper_missing)')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

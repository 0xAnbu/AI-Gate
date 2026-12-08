import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { EnforcementPage } from '../src/pages/enforcement/EnforcementPage';

/**
 * Journal y estado conocido contra la tabla de rutas del contrato.
 *
 * Comprueba tres garantías del ticket: el estado se pinta tal como lo declaró el
 * backend (con el `detail` de cada check), consultar la página NO dispara el
 * `POST` de refresco, y una operación sin resolver ofrece su resolución explícita
 * sin reenviar la operación original.
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token-de-prueba',
  csrf_header: 'x-aigate-csrf',
};

const STATUS = {
  record: {
    at: '2024-05-01T10:20:30Z',
    error: 'helper_missing: /usr/local/libexec/aigate-enforcer no existe',
    identity: { ok: false, problem: 'agente de laboratorio no disponible' },
    response: null,
  },
  correlation: { state: 'unknown', label: 'Desconocida: sin consulta al helper' },
  checks: [
    { check: 'helper', ok: false, detail: 'helper_missing: no existe el ejecutable' },
    { check: 'versión', ok: false, detail: 'helper None / checkout 943363e7e3eb56d8' },
    { check: 'recuperación', ok: true, detail: 'sin recuperación bloqueante' },
  ],
  apply_ready: false,
  unresolved: [],
};

const PENDING_OPERATION = {
  id: 'aa11bb22cc33dd44ee55',
  kind: 'Aplicar revisión',
  created_at: '2024-05-01T11:00:00Z',
  state: 'persisted',
  label: 'Pendiente de envío',
  resolved: false,
  historical: false,
  result: null,
  error: null,
  attempts: 0,
  request_id: 'e8-aa11bb22cc33dd44ee55',
  helper_op_id: null,
  revision: 'r0001',
};

const FAILED_OPERATION = {
  id: 'ff66ee77dd88cc99bb00',
  kind: 'Aplicar revisión',
  created_at: '2024-04-30T09:00:00Z',
  state: 'failed',
  label: 'Fallida; el estado anterior se conserva',
  resolved: true,
  historical: false,
  result: 'failed',
  error: 'sudo denegado',
  attempts: 2,
  request_id: 'e8-ff66ee77dd88cc99bb00',
  helper_op_id: null,
  revision: 'r0001',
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

/** Estado del journal que la prueba puede hacer avanzar tras resolver. */
let unresolved: unknown[];
let operations: unknown[];

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  unresolved = [PENDING_OPERATION];
  operations = [PENDING_OPERATION, FAILED_OPERATION];

  fetchMock.mockImplementation((input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';

    if (url.endsWith('/session')) return respond(SESSION);
    if (url.endsWith('/enforcement/status')) return respond(STATUS);
    if (url.endsWith('/enforcement/status/refresh')) {
      return respond({ ...STATUS, correlation: { state: 'reconciled', label: 'Reconciliada' } });
    }
    if (url.endsWith('/operations')) return respond({ operations, unresolved });
    if (url.endsWith(`/operations/${PENDING_OPERATION.id}/resolve`)) {
      const resolved = {
        ...PENDING_OPERATION,
        state: 'unknown',
        label: 'Resultado desconocido',
        resolved: true,
      };
      unresolved = [];
      operations = [resolved, FAILED_OPERATION];
      return respond({ operation: resolved, view: resolved });
    }
    if (url.includes('/operations/')) {
      return respond({ operation: FAILED_OPERATION, view: FAILED_OPERATION });
    }
    if (method === 'POST') {
      return respond({ error: { code: 'not_found', message: 'ruta no simulada' } }, 404);
    }
    return respond({ error: { code: 'not_found', message: 'ruta no simulada' } }, 404);
  });

  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('EnforcementPage: estado conocido', () => {
  it('pinta el último estado y el detail de cada comprobación', async () => {
    renderPage();

    expect(await screen.findByText('Desconocida: sin consulta al helper')).toBeInTheDocument();
    expect(screen.getByText('no declarada disponible')).toBeInTheDocument();
    expect(screen.getByText('helper')).toBeInTheDocument();
    expect(screen.getByText('helper_missing: no existe el ejecutable')).toBeInTheDocument();
    expect(screen.getByText('helper None / checkout 943363e7e3eb56d8')).toBeInTheDocument();
    expect(screen.getByText('sin recuperación bloqueante')).toBeInTheDocument();
    expect(screen.getAllByText('cumple').length).toBeGreaterThan(0);
    expect(screen.getAllByText('no cumple').length).toBeGreaterThan(0);
    // El error registrado de la última consulta se muestra como aviso.
    expect(
      screen.getByText('helper_missing: /usr/local/libexec/aigate-enforcer no existe'),
    ).toBeInTheDocument();
  });

  it('consultar no refresca: el POST de refresco solo ocurre tras la acción explícita', async () => {
    renderPage();

    await screen.findByText('Desconocida: sin consulta al helper');
    expect(posts('/enforcement/status/refresh')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: /refrescar estado del helper/i }));

    await waitFor(() => expect(posts('/enforcement/status/refresh')).toHaveLength(1));
    expect(await screen.findByText('Reconciliada')).toBeInTheDocument();
  });
});

describe('EnforcementPage: journal', () => {
  it('muestra las operaciones con su estado de seguridad y resuelve la no resuelta sin reenviar', async () => {
    renderPage();

    // Operación sin resolver primero, con su acción explícita de resolución.
    expect(await screen.findByText('Una operación sigue sin resolver')).toBeInTheDocument();
    const pendingSection = screen.getByRole('region', { name: 'Operaciones sin resolver' });
    expect(within(pendingSection).getByText('Pendiente de envío')).toBeInTheDocument();

    // La operación fallida conserva el texto del backend.
    const table = screen.getByRole('table', {
      name: /historial de operaciones registradas/i,
    });
    expect(within(table).getByText('Fallida; el estado anterior se conserva')).toBeInTheDocument();
    expect(within(table).getByText('Pendiente de envío')).toBeInTheDocument();

    await userEvent.click(
      within(pendingSection).getByRole('button', {
        name: `Resolver operación ${PENDING_OPERATION.id}`,
      }),
    );

    await waitFor(() =>
      expect(posts(`/operations/${PENDING_OPERATION.id}/resolve`)).toHaveLength(1),
    );
    // Resolver no reenvía: no hay ninguna llamada a /enforcement/confirm.
    expect(posts('/enforcement/confirm')).toHaveLength(0);
    await waitFor(() =>
      expect(screen.queryByText('Una operación sigue sin resolver')).not.toBeInTheDocument(),
    );
    expect(await screen.findAllByText('Resultado desconocido')).not.toHaveLength(0);
  });

  it('muestra el detalle de la operación seleccionada', async () => {
    renderPage();

    const table = await screen.findByRole('table', {
      name: /historial de operaciones registradas/i,
    });
    await userEvent.click(within(table).getByText(FAILED_OPERATION.id));

    const detail = await screen.findByLabelText('Detalle de la operación');
    await waitFor(() =>
      expect(within(detail).getByText('e8-ff66ee77dd88cc99bb00')).toBeInTheDocument(),
    );
    expect(within(detail).getByText('sudo denegado')).toBeInTheDocument();
  });
});

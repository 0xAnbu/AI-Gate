import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { RulesBoard } from '../src/features/rules/components/RulesBoard/RulesBoard';

/**
 * Tablero del borrador contra una tabla de rutas sobre `fetch`.
 *
 * Cada caso declara qué responde el contrato a cada método y ruta; lo que se
 * comprueba es el comportamiento visible (roles, texto, teclado) y el cuerpo que
 * el navegador envía al backend, nunca detalles internos del componente.
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token',
  csrf_header: 'x-aigate-csrf',
};

const SCHEMA = {
  kinds: ['whitelist', 'blacklist', 'deterministic', 'ml'],
  actions: ['ALLOW', 'ALERT', 'BLOCK', 'REVIEW'],
  allowed_actions: {
    whitelist: ['ALLOW'],
    blacklist: ['BLOCK'],
    deterministic: ['BLOCK', 'ALERT', 'REVIEW'],
    ml: ['ALERT', 'REVIEW'],
  },
  protocols: ['tcp', 'udp', 'icmp'],
  directions: ['outbound', 'inbound', 'internal', 'external'],
  categories: ['WEB', 'DNS'],
  default_priority: 100,
  selector_table: [
    {
      selector: 'dst_net (IP/CIDR)',
      decision: 'ALLOW/BLOCK',
      mechanism: 'nftables daddr',
      limitation: 'una IP compartida afecta a todos sus servicios',
    },
  ],
  requires_empty_selector_ack: true,
  empty_selector_code: 'no_selectors',
};

const EMPTY_DRAFT = { head: null, base: null, version: 1, rules: [] };

const CREATED_DRAFT = {
  head: null,
  base: null,
  version: 2,
  rules: [
    {
      id: 'r-web',
      kind: 'blacklist',
      action: 'BLOCK',
      priority: 100,
      enabled: true,
      reason: 'bloquear el dominio del anunciante',
      scope: 'agent:web',
      match: { domain: ['ads.example.org'] },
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

function renderBoard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <RulesBoard />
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

describe('tablero del borrador', () => {
  it('muestra el estado vacío real del borrador y el contrato del editor', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/schema')) return respond(SCHEMA);
      if (url.endsWith('/rules/draft')) return respond(EMPTY_DRAFT);
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderBoard();

    expect(await screen.findByText('Todavía no hay reglas en el borrador')).toBeInTheDocument();
    expect(screen.getByText('versión 1')).toBeInTheDocument();
    expect(
      screen.getByText(
        'El borrador no tiene reglas: añade la primera para que una revisión pueda publicarse.',
      ),
    ).toBeInTheDocument();
    // La tabla de límites viene del backend, no de una copia en TypeScript.
    expect(await screen.findByText('nftables daddr')).toBeInTheDocument();
    expect(screen.getByText('una IP compartida afecta a todos sus servicios')).toBeInTheDocument();
  });

  it('da de alta una regla válida y la publica en el borrador', async () => {
    let draft: unknown = EMPTY_DRAFT;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/schema')) return respond(SCHEMA);
      if (url.endsWith('/rules/draft')) return respond(draft);
      if (url.includes('/rules') && init?.method === 'POST') {
        draft = CREATED_DRAFT;
        return respond({ draft: CREATED_DRAFT, rule_id: 'r-web' }, 201);
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Nueva regla' }));

    const editor = screen.getByRole('form', { name: 'Nueva regla' });
    await userEvent.type(within(editor).getByLabelText('Id'), 'r-web');
    await userEvent.selectOptions(within(editor).getByLabelText('Tipo'), 'blacklist');
    // La acción la ofrece el contrato para ese tipo: no se elige a mano.
    expect(within(editor).getByLabelText('Acción')).toHaveValue('BLOCK');
    await userEvent.type(within(editor).getByLabelText('Ámbito'), 'agent:web');
    await userEvent.type(
      within(editor).getByLabelText('Motivo'),
      'bloquear el dominio del anunciante',
    );

    await userEvent.click(within(editor).getByRole('button', { name: 'Añadir al borrador' }));

    expect(await screen.findByText('r-web')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).includes('/rules') && (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(post).toBeDefined();
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: 'r-web',
      kind: 'blacklist',
      action: 'BLOCK',
      scope: 'agent:web',
      priority: 100,
      enabled: true,
    });
    expect(body).not.toHaveProperty('match');
    expect(String(post?.[0])).toContain('expected_version=1');
  });

  it('presenta el rechazo 422 rule_invalid con su código y sus campos', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/schema')) return respond(SCHEMA);
      if (url.endsWith('/rules/draft')) return respond(EMPTY_DRAFT);
      if (url.includes('/rules') && init?.method === 'POST') {
        return respond(
          {
            error: {
              code: 'rule_invalid',
              message: 'r-web: invalid_id: id: [a-z0-9][a-z0-9._-]{0,63}',
              fields: { 'r-web.id': 'invalid_id: id: [a-z0-9][a-z0-9._-]{0,63}' },
            },
          },
          422,
        );
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const editor = screen.getByRole('form', { name: 'Nueva regla' });
    await userEvent.type(within(editor).getByLabelText('Id'), 'R_Mayusculas');
    await userEvent.selectOptions(within(editor).getByLabelText('Tipo'), 'blacklist');
    await userEvent.type(within(editor).getByLabelText('Ámbito'), 'agent:web');
    await userEvent.type(within(editor).getByLabelText('Motivo'), 'motivo');
    await userEvent.click(within(editor).getByRole('button', { name: 'Añadir al borrador' }));

    const alert = await screen.findByRole('alert');
    const scope = within(alert);
    expect(scope.getByText('El backend rechazó la regla')).toBeInTheDocument();
    expect(scope.getAllByText('rule_invalid').length).toBeGreaterThan(0);
    expect(scope.getByText('r-web.id')).toBeInTheDocument();
    expect(scope.getByText('invalid_id: id: [a-z0-9][a-z0-9._-]{0,63}')).toBeInTheDocument();
    // La regla rechazada no aparece en el borrador: nada se aplicó.
    expect(within(editor).getByLabelText('Id')).toHaveValue('R_Mayusculas');
    expect(screen.queryByText('versión 2')).not.toBeInTheDocument();
  });

  it('exige reconocimiento explícito cuando la regla no declara selectores', async () => {
    let posted: unknown = null;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/schema')) return respond(SCHEMA);
      if (url.endsWith('/rules/draft')) return respond(EMPTY_DRAFT);
      if (url.includes('/rules') && init?.method === 'POST') {
        posted = init.body;
        return respond({ draft: CREATED_DRAFT, rule_id: 'r-web' }, 201);
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const editor = screen.getByRole('form', { name: 'Nueva regla' });
    await userEvent.type(within(editor).getByLabelText('Id'), 'r-web');
    await userEvent.selectOptions(within(editor).getByLabelText('Tipo'), 'blacklist');
    await userEvent.type(within(editor).getByLabelText('Ámbito'), 'agent:web');
    await userEvent.type(within(editor).getByLabelText('Motivo'), 'todo el ámbito');

    const ack = within(editor).getByRole('checkbox', {
      name: /Reconozco que la regla se aplica a todo el ámbito/i,
    });
    expect(ack).not.toBeChecked();
    expect(within(editor).getByText(/cubre/i)).toBeInTheDocument();

    await userEvent.click(ack);
    await userEvent.click(within(editor).getByRole('button', { name: 'Añadir al borrador' }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toBeTypeOf('string');
    const url = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(String(url?.[0])).toContain('acknowledge_empty_selector=true');
  });

  it('abre el diálogo de conflicto ante 409 revision_conflict y ofrece releer el borrador', async () => {
    let draftCalls = 0;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/session')) return respond(SESSION);
      if (url.endsWith('/rules/schema')) return respond(SCHEMA);
      if (url.endsWith('/rules/draft')) {
        draftCalls += 1;
        return respond({ ...EMPTY_DRAFT, version: draftCalls });
      }
      if (url.includes('/rules') && init?.method === 'POST') {
        return respond(
          {
            error: {
              code: 'revision_conflict',
              message: 'el borrador cambió: versión esperada 1, vigente 2',
            },
          },
          409,
        );
      }
      return respond({ error: { code: 'not_found', message: 'no' } }, 404);
    });

    renderBoard();
    await userEvent.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const editor = screen.getByRole('form', { name: 'Nueva regla' });
    await userEvent.type(within(editor).getByLabelText('Id'), 'r-web');
    await userEvent.selectOptions(within(editor).getByLabelText('Tipo'), 'blacklist');
    await userEvent.type(within(editor).getByLabelText('Ámbito'), 'agent:web');
    await userEvent.type(within(editor).getByLabelText('Motivo'), 'motivo');
    await userEvent.click(within(editor).getByRole('button', { name: 'Añadir al borrador' }));

    const dialog = await screen.findByRole('dialog', {
      name: 'El borrador cambió mientras editabas',
    });
    expect(within(dialog).getByText('revision_conflict')).toBeInTheDocument();
    expect(within(dialog).getByText(/versión esperada 1, vigente 2/)).toBeInTheDocument();

    const before = draftCalls;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Releer el borrador' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(draftCalls).toBeGreaterThan(before));
  });
});

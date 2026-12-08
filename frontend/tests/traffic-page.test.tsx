import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { TrafficPage } from '../src/pages/traffic/TrafficPage';

/**
 * Vista de tráfico contra respuestas del contrato.
 *
 * La intercepción es de red, a nivel de `fetch`: no se dobla ningún módulo del
 * paquete. Cada caso declara la tabla de rutas que el backend devolvería.
 */

const SOURCES = [
  {
    id: 'fixture:events-lab.json',
    kind: 'fixture',
    label: 'Fixture sintético · events-lab.json',
    detail: 'FIXTURE público, no captura',
  },
];

const DECISION_API = {
  event_id: 'evt-001',
  ts: 1714556000,
  flow: {
    orig_h: '10.0.0.5',
    orig_p: 51000,
    resp_h: '93.184.216.34',
    resp_p: 443,
    proto: 'tcp',
    direction: 'outbound',
  },
  observed: { category: 'PROVIDER_API' },
  scope: { agent: 'lab-agent', provenance: 'historical', evidence: 'manifiesto v2' },
  action: 'ALLOW',
  basis: 'rule',
  rule_id: 'r-allow-provider',
  reason: 'whitelist r-allow-provider: destino declarado por el operador',
  ml: { status: 'ok' },
};

const DECISION_DNS = {
  ...DECISION_API,
  event_id: 'evt-002',
  observed: { category: null },
  scope: { agent: null, provenance: 'unknown', evidence: 'sin manifiesto' },
  action: 'BLOCK',
  basis: 'default',
  rule_id: null,
  reason: 'ninguna regla aplica al flujo',
};

const MONITOR = {
  key: { source: 'abc123fingerprint', ref: { ref: 'head', digest: 'sha256:aaa' } },
  decisions: [DECISION_API, DECISION_DNS],
  counts: { PROVIDER_API: 1, 'sin evidencia': 1 },
  facets: {
    scope: ['lab-agent (historical)'],
    category: ['PROVIDER_API', 'sin evidencia'],
    action: ['ALLOW', 'BLOCK'],
    rule: ['por defecto', 'r-allow-provider'],
    protocol: ['tcp'],
    direction: ['outbound'],
  },
  notes: ['procedencia FIXTURE: sin captura real'],
  provenance: { kind: 'FIXTURE', note: 'sin captura real' },
  session: null,
};

const REPLAY = {
  position: 0,
  frame: { revealed: [], duration: 12.5, untimed: 0, done: false },
  visible: [DECISION_API, DECISION_DNS],
};

function respond(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token-abc',
  csrf_header: 'x-aigate-csrf',
};

type Handler = (url: string, init?: RequestInit) => Promise<Response>;

interface Route {
  needle: string;
  handler: Handler;
}

const fetchMock = vi.fn();

function installFetch(routes: Route[]) {
  fetchMock.mockImplementation((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/session')) return respond(SESSION);
    const route = routes.find((candidate) => url.includes(candidate.needle));
    if (!route) {
      return respond({ error: { code: 'not_found', message: `ruta no simulada: ${url}` } }, 404);
    }
    return route.handler(url, init);
  });
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TrafficPage />
    </QueryClientProvider>,
  );
}

/** Cuerpo JSON de la última petición a un endpoint concreto. */
function lastBody(needle: string): Record<string, unknown> {
  const call = [...fetchMock.mock.calls]
    .reverse()
    .find(([url]) => String(url).includes(needle) && String(url).includes(needle));
  const init = call?.[1] as RequestInit | undefined;
  const body = init?.body;
  if (typeof body !== 'string') return {};
  return JSON.parse(body) as Record<string, unknown>;
}

function monitorCalls(): Array<RequestInit | undefined> {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes('/traffic/monitor'))
    .map(([, init]) => init as RequestInit | undefined);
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

describe('TrafficPage', () => {
  it('muestra el estado vacío cuando el servidor no publica ninguna fuente', async () => {
    installFetch([{ needle: '/sources', handler: () => respond([]) }]);

    renderPage();

    expect(
      await screen.findByText('El servidor no declara ninguna fuente de tráfico'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /monitorizar/i })).toBeDisabled();
    expect(screen.getByText('Todavía no hay resumen')).toBeInTheDocument();
  });

  it('muestra el error de red con el código estable del contrato', async () => {
    installFetch([
      {
        needle: '/sources',
        handler: () => Promise.reject(new TypeError('Failed to fetch')),
      },
    ]);

    renderPage();

    const alert = await screen.findByText('No se pudo leer la lista de fuentes');
    const region = alert.closest('[role="alert"]');
    expect(region).not.toBeNull();
    const scope = within(region as HTMLElement);
    expect(scope.getByText('network_error')).toBeInTheDocument();
    expect(scope.getByText(/No se pudo contactar con la API local/)).toBeInTheDocument();
  });

  it('monitoriza la fuente elegida y pinta las decisiones que devuelve el motor', async () => {
    installFetch([
      { needle: '/traffic/monitor', handler: () => respond(MONITOR) },
      { needle: '/traffic/replay', handler: () => respond(REPLAY) },
      { needle: '/traffic/evidence', handler: () => respond({ event_id: 'evt-001', classes: [] }) },
      { needle: '/sources', handler: () => respond(SOURCES) },
    ]);

    renderPage();

    await userEvent.click(await screen.findByRole('radio', { name: /events-lab\.json/i }));
    await userEvent.click(screen.getByRole('button', { name: /monitorizar/i }));

    const table = await screen.findByRole('table');
    expect(within(table).getByText('evt-001')).toBeInTheDocument();
    expect(within(table).getByText('PROVIDER_API')).toBeInTheDocument();
    expect(within(table).getByText('ALLOW')).toBeInTheDocument();
    expect(within(table).getByText('lab-agent')).toBeInTheDocument();
    expect(within(table).getByText(/whitelist r-allow-provider/)).toBeInTheDocument();
    // La fuente y su ref viajan en el cuerpo: el backend decide qué se evalúa.
    expect(lastBody('/traffic/monitor')).toEqual({
      source_id: 'fixture:events-lab.json',
      ref: 'head',
    });
    // Recuentos y facetas llegan del backend, no se recalculan aquí.
    expect(screen.getByText('Eventos por categoría')).toBeInTheDocument();
    const counts = within(screen.getByRole('list', { name: 'Recuento de eventos por categoría' }));
    expect(counts.getByText('PROVIDER_API')).toBeInTheDocument();
    expect(counts.getByText('sin evidencia')).toBeInTheDocument();
    expect(screen.getByText('procedencia FIXTURE: sin captura real')).toBeInTheDocument();
  });

  it('el filtro de la consulta se envía al backend y no se aplica en el navegador', async () => {
    installFetch([
      { needle: '/traffic/monitor', handler: () => respond(MONITOR) },
      { needle: '/traffic/replay', handler: () => respond(REPLAY) },
      { needle: '/sources', handler: () => respond(SOURCES) },
    ]);

    renderPage();

    await userEvent.click(await screen.findByRole('radio', { name: /events-lab\.json/i }));
    await userEvent.clear(screen.getByLabelText('Referencia de revisión'));
    await userEvent.type(screen.getByLabelText('Referencia de revisión'), 'draft');
    await userEvent.click(screen.getByRole('button', { name: /monitorizar/i }));

    const table = await screen.findByRole('table');
    // Las dos categorías siguen visibles: el frontend no filtra por su cuenta.
    expect(within(table).getByText('PROVIDER_API')).toBeInTheDocument();
    expect(within(table).getByText('sin evidencia')).toBeInTheDocument();

    const calls = monitorCalls();
    expect(calls).toHaveLength(1);
    const body = calls[0]?.body;
    expect(typeof body).toBe('string');
    expect(JSON.parse(body as string)).toEqual({
      source_id: 'fixture:events-lab.json',
      ref: 'draft',
    });
  });

  it('informa de que el evento no tiene evidencias de clasificación', async () => {
    installFetch([
      { needle: '/traffic/monitor', handler: () => respond(MONITOR) },
      { needle: '/traffic/replay', handler: () => respond(REPLAY) },
      { needle: '/traffic/evidence', handler: () => respond({ event_id: 'evt-001', classes: [] }) },
      { needle: '/sources', handler: () => respond(SOURCES) },
    ]);

    renderPage();

    await userEvent.click(await screen.findByRole('radio', { name: /events-lab\.json/i }));
    await userEvent.click(screen.getByRole('button', { name: /monitorizar/i }));

    const table = await screen.findByRole('table');
    await userEvent.click(within(table).getByText('evt-001'));

    expect(await screen.findByText('Sin evidencias de clasificación')).toBeInTheDocument();
    expect(
      screen.getByText(/El backend no devolvió ninguna distinción para este evento/),
    ).toBeInTheDocument();
  });

  it('distingue tráfico ausente de error al monitorizar', async () => {
    installFetch([
      {
        needle: '/traffic/monitor',
        handler: () =>
          respond({
            key: { source: 'abc123fingerprint', ref: { ref: 'head', digest: null } },
            decisions: [],
            counts: {},
            facets: {},
            notes: ['sin manifiesto v2: el ámbito queda unknown (evidencia ausente)'],
            provenance: null,
            session: null,
          }),
      },
      { needle: '/traffic/replay', handler: () => respond(REPLAY) },
      { needle: '/sources', handler: () => respond(SOURCES) },
    ]);

    renderPage();

    await userEvent.click(await screen.findByRole('radio', { name: /events-lab\.json/i }));
    await userEvent.click(screen.getByRole('button', { name: /monitorizar/i }));

    expect(
      await screen.findByText('Tráfico ausente: la fuente no produjo ninguna decisión'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('sin manifiesto v2: el ámbito queda unknown (evidencia ausente)'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

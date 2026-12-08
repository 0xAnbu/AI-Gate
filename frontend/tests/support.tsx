import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

import { routes } from '../src/app/router';

/** Respuesta mínima que el cliente consume: `ok`, `status` y `json()`. */
export interface FakeResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
}

/** Doble de una ruta: cuerpo JSON inmediato, o respuesta construida por el test. */
export type Stub =
  { readonly body: unknown } | { readonly respond: () => FakeResponse | Promise<FakeResponse> };

export function jsonResponse(body: unknown, status = 200): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** Respuesta que nunca llega: fija el estado de carga de una lectura. */
export function pendingResponse(): Promise<FakeResponse> {
  return new Promise<FakeResponse>(() => undefined);
}

export const CAPABILITIES = {
  platform: 'linux',
  transport: 'sudo',
  capabilities: [
    {
      name: 'execution',
      implementation: 'cgroup v2 (systemd-run --user --scope)',
      state: 'available',
    },
    { name: 'enforcement', implementation: 'nftables (helper con sudo)', state: 'available' },
    { name: 'scope', implementation: 'network namespace', state: 'available' },
  ],
};

export const EXECUTION_NOT_RUNNING = {
  supported: true,
  support_reason: '',
  status: 'NOT_RUNNING',
  reason: 'sin ejecución registrada',
};

/** Nadie ha consultado al helper todavía: es el estado del baseline sin laboratorio. */
export const HELPER_NOT_CONSULTED = {
  record: null,
  checks: [],
  correlation: { state: 'none' },
  apply_ready: false,
  unresolved: [],
};

export const SOURCES = [
  {
    id: 'fixture:events-lab-e7.json',
    kind: 'fixture',
    label: 'Fixture sintético · events-lab-e7.json',
    detail: 'FIXTURE público, no captura',
  },
];

export const MONITOR = {
  key: {},
  decisions: [{}, {}, {}, {}, {}, {}],
  counts: {},
  facets: {},
  notes: [],
  events: 6,
  actions: { ALLOW: 6 },
  revision: 'r0002',
};

export const CSRF_HEADER = 'x-aigate-csrf';
export const CSRF_TOKEN = 'testigo-de-prueba';

const DEFAULT_TABLE: Record<string, Stub> = {
  '/api/v1/session': {
    body: { session_cookie: 'aigate_session', csrf_token: CSRF_TOKEN, csrf_header: CSRF_HEADER },
  },
  '/api/v1/system/capabilities': { body: CAPABILITIES },
  '/api/v1/execution/status': { body: EXECUTION_NOT_RUNNING },
  '/api/v1/enforcement/status': { body: HELPER_NOT_CONSULTED },
  '/api/v1/sources': { body: SOURCES },
  '/api/v1/traffic/monitor': { body: MONITOR },
};

/** Sustituye `fetch` por una tabla de rutas; las no declaradas contestan 404 del contrato. */
export function stubApi(overrides: Record<string, Stub> = {}): void {
  const table: Record<string, Stub> = { ...DEFAULT_TABLE, ...overrides };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const path = new URL(String(input), 'http://127.0.0.1').pathname;
      const entry = table[path];
      if (entry === undefined) {
        return jsonResponse({ error: { code: 'not_found', message: `no existe ${path}` } }, 404);
      }
      return 'respond' in entry ? entry.respond() : jsonResponse(entry.body);
    }),
  );
}

/** Monta la consola completa en memoria; devuelve el router para inspeccionar la URL. */
export function renderApp(initialEntries: readonly string[] = ['/']) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [...initialEntries] });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client, router };
}

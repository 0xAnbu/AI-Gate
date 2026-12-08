import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { EvidenceList } from '../src/features/verification/components/EvidenceList/EvidenceList';
import { toEvidenceCollection } from '../src/features/verification/types';
import { VerificationPage } from '../src/pages/enforcement/VerificationPage';

/**
 * Evidencia de verificación: la vigencia la declara el backend (`current`) y
 * cada veredicto se pinta con su texto. Un `201` no se interpreta como «la
 * política funciona».
 */

const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'token-de-prueba',
  csrf_header: 'x-aigate-csrf',
};

const CURRENT_EVIDENCE = {
  id: 'cur1111111111111111',
  created_at: '2024-05-01T12:00:00Z',
  started_at: '2024-05-01T11:59:00Z',
  finished_at: '2024-05-01T12:00:00Z',
  agent: 'lab-agent',
  process: 'lab-agent',
  namespace: { scope_id: 'net:1', not_host: true },
  helper_version: '943363e7e3eb56d8',
  helper_error: null,
  stable: true,
  kernel_consistent: true,
  correlation: { state: 'reconciled', label: 'Reconciliada con la revisión efectiva' },
  effective: { revision: 'r0001', digest: 'sha256:aaa' },
  note: 'destinos del laboratorio',
  endpoints: { host: '10.0.0.1', allowed_port: 8080, blocked_port: 443 },
  verdicts: [
    {
      port: '443',
      kind: 'block',
      verdict: 'bloqueo verificado',
      verified: true,
      rule_id: 'r-web',
      missing: [],
    },
    {
      port: '8080',
      kind: 'exception',
      verdict: 'excepción verificada',
      verified: true,
      rule_id: 'r-lab',
      missing: [],
    },
  ],
};

const HISTORICAL_EVIDENCE = {
  ...CURRENT_EVIDENCE,
  id: 'old2222222222222222',
  created_at: '2024-04-30T12:00:00Z',
  finished_at: '2024-04-30T12:00:00Z',
  effective: null,
  verdicts: [
    {
      port: '443',
      kind: 'block',
      verdict: 'bloqueo no verificado',
      verified: false,
      rule_id: 'r-web',
      missing: ['el contador de r-web no creció con los intentos'],
    },
  ],
};

const COLLECTION = {
  evidences: [
    { evidence: CURRENT_EVIDENCE, current: true },
    { evidence: HISTORICAL_EVIDENCE, current: false },
  ],
  status_at: '2024-05-01T10:20:30Z',
};

const RUN_EVIDENCE = {
  id: 'run3333333333333333',
  created_at: '2024-05-01T13:00:00Z',
  started_at: '2024-05-01T12:59:00Z',
  finished_at: '2024-05-01T13:00:00Z',
  agent: 'lab-agent',
  process: 'lab-agent',
  namespace: null,
  helper_version: null,
  helper_error: 'helper_missing: no existe el ejecutable',
  stable: false,
  kernel_consistent: false,
  correlation: { state: 'unknown', label: 'Desconocida: sin consulta al helper' },
  effective: null,
  note: 'destinos del laboratorio',
  endpoints: { host: '10.0.0.1', allowed_port: 8080, blocked_port: 443 },
  verdicts: [
    {
      port: '443',
      kind: 'block',
      verdict: 'bloqueo no verificado',
      verified: false,
      rule_id: 'r-web',
      missing: ['agente o hijo no fallaron por timeout'],
    },
  ],
};

/** La colección ya estrechada, como la recibe la vista desde la página. */
const COLLECTION_VIEW = toEvidenceCollection(COLLECTION);

const fetchMock = vi.fn();

function respond(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

function renderWithClient(node: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

function verificationPosts(): number {
  return fetchMock.mock.calls.filter(([input, init]) => {
    const request = init as RequestInit | undefined;
    return String(input).endsWith('/verification') && request?.method === 'POST';
  }).length;
}

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/session')) return respond(SESSION);
    if (url.endsWith('/verification/evidence')) return respond(COLLECTION);
    if (url.endsWith('/verification') && method === 'POST') {
      return respond({ evidence: RUN_EVIDENCE }, 201);
    }
    return respond({ error: { code: 'not_found', message: 'ruta no simulada' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('EvidenceList', () => {
  it('separa la evidencia vigente del histórico según el campo current', () => {
    renderWithClient(
      <EvidenceList
        collection={COLLECTION_VIEW}
        loading={false}
        error={null}
        onRetry={() => undefined}
      />,
    );

    const vigentes = screen.getByRole('region', { name: 'Evidencias vigentes' });
    const historico = screen.getByRole('region', { name: 'Evidencias históricas' });

    expect(within(vigentes).getByText(CURRENT_EVIDENCE.id)).toBeInTheDocument();
    expect(within(vigentes).queryByText(HISTORICAL_EVIDENCE.id)).not.toBeInTheDocument();
    expect(within(historico).getByText(HISTORICAL_EVIDENCE.id)).toBeInTheDocument();
    expect(within(historico).queryByText(CURRENT_EVIDENCE.id)).not.toBeInTheDocument();
  });

  it('distingue bloqueo verificado, excepción verificada e inconcluso', () => {
    renderWithClient(
      <EvidenceList
        collection={COLLECTION_VIEW}
        loading={false}
        error={null}
        onRetry={() => undefined}
      />,
    );

    // Veredictos literales del backend, con su puerto.
    expect(screen.getByText('bloqueo verificado · 443')).toBeInTheDocument();
    expect(screen.getByText('excepción verificada · 8080')).toBeInTheDocument();
    expect(screen.getByText('bloqueo no verificado · 443')).toBeInTheDocument();

    // Resumen por evidencia: el histórico con un veredicto negativo es inconcluso.
    expect(screen.getAllByText('bloqueo verificado').length).toBeGreaterThan(0);
    expect(screen.getByText('inconcluso (1)')).toBeInTheDocument();
    expect(screen.getByText('sin revisión correlacionada')).toBeInTheDocument();
  });

  it('describe la ausencia real cuando no hay evidencias', () => {
    renderWithClient(
      <EvidenceList
        collection={{ evidences: [], statusAt: null }}
        loading={false}
        error={null}
        onRetry={() => undefined}
      />,
    );

    expect(screen.getByText('Sin evidencias registradas')).toBeInTheDocument();
  });
});

describe('VerificationPage', () => {
  it('lanza la verificación con un POST explícito y presenta el veredicto del backend', async () => {
    renderWithClient(<VerificationPage />);

    // La lista ya está cargada y nada se ha lanzado por montar la vista.
    expect(await screen.findByText(CURRENT_EVIDENCE.id)).toBeInTheDocument();
    expect(verificationPosts()).toBe(0);

    await userEvent.click(screen.getByRole('button', { name: /lanzar verificación/i }));

    await waitFor(() => expect(verificationPosts()).toBe(1));
    const result = await screen.findByRole('region', { name: 'Resultado de la verificación' });
    expect(within(result).getByText('bloqueo no verificado')).toBeInTheDocument();
    expect(within(result).getByText('inconcluso (1)')).toBeInTheDocument();
    expect(within(result).getByText(/agente o hijo no fallaron por timeout/)).toBeInTheDocument();
    // El `201` no se traduce en un bloqueo verificado.
    expect(within(result).queryByText('bloqueo verificado')).not.toBeInTheDocument();
    expect(
      within(result).getByText('El helper no respondió durante la verificación'),
    ).toBeInTheDocument();
  });
});

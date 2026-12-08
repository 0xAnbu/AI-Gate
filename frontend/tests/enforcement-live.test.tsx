import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { EnforcementPage } from '../src/pages/enforcement/EnforcementPage';

/**
 * Comprobación contra el backend REAL (sin dobles).
 *
 * Solo se ejecuta con `AIGATE_LIVE=1` y un backend en marcha:
 *
 *   .venv/bin/python -m aigate.api --port 8501              # API
 *   cd frontend && npm run dev                              # proxy /api → 8501
 *   AIGATE_LIVE=1 AIGATE_DEV_PROXY=http://127.0.0.1:5173/api/v1 npm test
 */
const LIVE = process.env.AIGATE_LIVE === '1';
const PROXY = process.env.AIGATE_DEV_PROXY ?? 'http://127.0.0.1:5173/api/v1';

describe.skipIf(!LIVE)('vista de enforcement contra el backend real', () => {
  beforeEach(() => {
    setApiBaseUrl(PROXY);
    resetSession();
  });

  afterEach(() => {
    resetSession();
  });

  it('renderiza /enforcement y consulta el estado y el journal', async () => {
    const requested: string[] = [];
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      requested.push(String(input));
      return realFetch(input, init);
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <EnforcementPage />
      </QueryClientProvider>,
    );

    // El estado conocido y los checks del contrato llegan a la vista.
    expect(await screen.findByText('Estado del helper')).toBeInTheDocument();
    expect(await screen.findByText('Comprobación')).toBeInTheDocument();
    expect(
      await screen.findByRole('table', { name: /comprobaciones de disponibilidad/i }),
    ).toBeInTheDocument();
    // El journal es la fuente: o lista operaciones, o dice que no hay ninguna.
    const journalCard = await screen.findByLabelText('Journal de operaciones');
    await waitFor(() => {
      const table = within(journalCard).queryByRole('table', {
        name: /historial de operaciones registradas/i,
      });
      const empty = within(journalCard).queryByText('El journal no registra operaciones');
      expect(table ?? empty).not.toBeNull();
    });

    const urls = requested.map((url) => new URL(url, PROXY).pathname);
    expect(urls.some((path) => path.endsWith('/enforcement/status'))).toBe(true);
    expect(urls.some((path) => path.endsWith('/operations'))).toBe(true);
    // Consultar la vista no dispara el refresco privilegiado.
    expect(urls.some((path) => path.endsWith('/enforcement/status/refresh'))).toBe(false);

    spy.mockRestore();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { fetchCapabilities, fetchHealth } from '../src/api/system';
import { SystemPage } from '../src/pages/system/SystemPage';

/**
 * Comprobación contra el backend REAL (no hay dobles aquí).
 *
 * Se ejecuta solo con `AIGATE_LIVE=1`, porque necesita un backend en marcha:
 *
 *   .venv/bin/python -m aigate.api --port 8501          # API
 *   npm run dev                                         # proxy /api → 8501
 *   AIGATE_LIVE=1 AIGATE_DEV_PROXY=http://127.0.0.1:5173/api/v1 npm test
 *
 * Verifica que el contrato vivo y la vista de sistema coinciden: los nombres de
 * capacidad que devuelve la API aparecen en el DOM y las plataformas coinciden.
 */
const LIVE = process.env.AIGATE_LIVE === '1';
const PROXY = process.env.AIGATE_DEV_PROXY ?? 'http://127.0.0.1:5173/api/v1';

describe.skipIf(!LIVE)('vista de sistema contra el backend real', () => {
  it('pinta las capacidades que declara la máquina', async () => {
    setApiBaseUrl(PROXY);
    const [health, report] = await Promise.all([fetchHealth(), fetchCapabilities()]);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SystemPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(health.instance_id)).toBeInTheDocument();
    expect(screen.getByText(report.platform)).toBeInTheDocument();
    expect(screen.getByText(report.transport)).toBeInTheDocument();

    for (const capability of report.capabilities) {
      expect(await screen.findByText(capability.name)).toBeInTheDocument();
      expect(screen.getByText(capability.implementation)).toBeInTheDocument();
    }
  });
});

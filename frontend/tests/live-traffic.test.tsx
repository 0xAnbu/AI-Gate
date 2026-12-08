import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { fetchSources } from '../src/features/traffic/api';
import { TrafficPage } from '../src/pages/traffic/TrafficPage';

/**
 * Comprobación de tráfico contra el backend REAL (sin dobles de red).
 *
 * Se ejecuta solo con `AIGATE_LIVE=1`, porque necesita API y proxy en marcha:
 *
 *   .venv/bin/python -m aigate.api --port 8501
 *   cd frontend && npm run dev
 *   AIGATE_LIVE=1 AIGATE_DEV_PROXY=http://127.0.0.1:5173/api/v1 npm test
 *
 * Verifica que la vista pide `/api/v1/sources` de verdad y que pinta las fuentes
 * que el servidor publica en ese momento.
 */
const LIVE = process.env.AIGATE_LIVE === '1';
const PROXY = process.env.AIGATE_DEV_PROXY ?? 'http://127.0.0.1:5173/api/v1';

describe.skipIf(!LIVE)('vista de tráfico contra el backend real', () => {
  it('pinta las fuentes que publica `/api/v1/sources`', async () => {
    setApiBaseUrl(PROXY);
    const sources = await fetchSources();

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <TrafficPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Monitorización de tráfico')).toBeInTheDocument();

    const first = sources[0];
    if (!first) {
      expect(
        screen.getByText('El servidor no declara ninguna fuente de tráfico'),
      ).toBeInTheDocument();
      return;
    }

    for (const source of sources) {
      expect(await screen.findByText(source.label)).toBeInTheDocument();
      expect(screen.getAllByText(source.id).length).toBeGreaterThan(0);
    }

    // Seleccionar la primera fuente por teclado: la elección es local, pero el
    // estado que la acompaña (reproducción) ya se pide al backend real.
    const firstRadio = screen.getByRole('radio', {
      name: new RegExp(escapeRegExp(first.label)),
    });
    await userEvent.click(firstRadio);
    expect(firstRadio).toBeChecked();
  });
});

/** El nombre accesible del radio incluye la etiqueta literal de la fuente. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

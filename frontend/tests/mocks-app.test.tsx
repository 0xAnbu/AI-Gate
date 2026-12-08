import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { resetSession } from '../src/api/session';
import { MockBadge } from '../src/components/feedback/MockBadge/MockBadge';
import { handlers } from '../src/mocks/handlers';
import { resetMockState } from '../src/mocks/state';
import { SystemPage } from '../src/pages/system/SystemPage';

/**
 * La consola completa (indicador + vista real) contra los handlers simulados.
 * Demuestra lo que debe verse sin backend: el aviso inconfundible de datos
 * simulados y las cifras que declara el escenario, no las de una máquina real.
 */
const server = setupServer(...handlers);

function renderConsole(scenario: string, name: 'baseline' | 'empty' | 'windows' | 'degraded') {
  resetMockState(name);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MockBadge scenario={scenario} />
      <SystemPage />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  resetSession();
  setApiBaseUrl('http://mock.local/api/v1');
});

afterEach(() => {
  server.resetHandlers();
  resetSession();
});

describe('consola en modo simulado', () => {
  it('muestra el aviso de datos simulados y las cifras del escenario', async () => {
    renderConsole('baseline', 'baseline');

    expect(screen.getByText('Modo simulado (MSW)')).toBeInTheDocument();
    expect(screen.getByText(/no se ejecuta ninguna operación real/)).toBeInTheDocument();
    expect(screen.getByText('escenario baseline')).toBeInTheDocument();

    expect(await screen.findByText('simulado-baseline')).toBeInTheDocument();
    expect(screen.getByText('linux')).toBeInTheDocument();
    expect(screen.getByText('sudo')).toBeInTheDocument();
  });

  it('declara la plataforma del escenario de Windows sin datos de Linux', async () => {
    renderConsole('windows', 'windows');

    expect(await screen.findByText('simulado-windows')).toBeInTheDocument();
    expect(screen.getByText('windows')).toBeInTheDocument();
    expect(screen.getByText('pipe')).toBeInTheDocument();
    expect(await screen.findByText('Job Objects')).toBeInTheDocument();
    expect(screen.getByText('no soportada')).toBeInTheDocument();
  });

  it('sin fuente ni reglas sigue mostrando el aviso y los datos del contrato', async () => {
    renderConsole('empty', 'empty');

    expect(await screen.findByText('simulado-empty')).toBeInTheDocument();
    expect(screen.getByText(/no se ejecuta ninguna operación real/)).toBeInTheDocument();
    expect(
      screen.getByText('helper privilegiado no instalado en /usr/local/lib/aigate/aigate-helper'),
    ).toBeInTheDocument();
  });
});

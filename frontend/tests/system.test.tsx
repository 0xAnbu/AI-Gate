import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { forgetSession } from '../src/api/client';
import {
  CSRF_TOKEN,
  HEALTH,
  jsonResponse,
  pendingResponse,
  renderApp,
  requestedPaths,
  stubApi,
} from './support';

/**
 * Panel «Sistema y capacidades» (F01 salud/identificación del sistema, F34 capacidades).
 *
 * Lo que se exige no es un adorno: cada uno de los cinco estados del mandato se pinta con su
 * palabra **y** con el motivo que publica el backend, Windows se lee como `unvalidated` con su
 * razón, y ningún valor se rellena cuando el contrato no lo publica. El testigo CSRF nunca aparece
 * en pantalla: es la credencial de las mutaciones.
 */

/** Informe con los cinco estados del mandato, incluido el de Windows. */
const FIVE_STATES = {
  platform: 'windows',
  transport: 'pipe',
  capabilities: [
    {
      name: 'execution',
      implementation: 'cgroup v2 (systemd-run --user --scope)',
      state: 'available',
      reason: '',
    },
    {
      name: 'observation',
      implementation: 'tabla de conexiones + ETW',
      state: 'implemented',
      reason: 'sin sondeo de disponibilidad para esta responsabilidad',
    },
    {
      name: 'enforcement',
      implementation: 'nftables (helper con sudo)',
      state: 'unavailable',
      reason: 'nft no está en PATH: no hay motor de enforcement disponible',
    },
    {
      name: 'capture',
      implementation: 'Pktmon → PCAP → Zeek',
      state: 'unsupported',
      reason: 'no hay implementación de captura para esta plataforma',
    },
    {
      name: 'scope',
      implementation: 'identidad de seguridad dedicada (SID)',
      state: 'unvalidated',
      reason: 'el ámbito por SID está implementado; no acreditado en Windows real',
    },
  ],
};

// El cliente guarda la sesión emitida para no pedirla en cada mutación: entre pruebas se olvida
// para que cada una observe su propio `/session`.
beforeEach(() => forgetSession());

function rowsOf(): HTMLElement[] {
  const table = screen.getByTestId('capabilities-table');
  return within(table).getAllByRole('row').slice(1);
}

/** El panel del sistema se publica como `[data-panel]` (contrato visual del shell), no como
 * `data-testid`: se busca por ese atributo, que es el que consumen el arnés y los tutoriales. */
function systemPanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>('[data-panel="panel-system"]');
  if (panel === null) throw new Error('el panel «Sistema y capacidades» no está publicado');
  return panel;
}

describe('capacidades de la plataforma', () => {
  it('pinta los cinco estados del mandato con el motivo que publica el backend', async () => {
    stubApi({ '/api/v1/system/capabilities': { body: FIVE_STATES } });
    renderApp(['/']);

    await screen.findByTestId('capabilities-table');
    const rows = rowsOf();
    expect(rows).toHaveLength(5);

    // Cada estado se nombra en castellano y lleva su motivo al lado: no basta una insignia.
    expect(rows[0]).toHaveTextContent('disponible');
    expect(rows[0]).toHaveTextContent('cgroup v2');
    expect(rows[1]).toHaveTextContent('implementada');
    expect(rows[1]).toHaveTextContent('sin sondeo de disponibilidad para esta responsabilidad');
    expect(rows[2]).toHaveTextContent('no disponible');
    expect(rows[2]).toHaveTextContent('nft no está en PATH');
    expect(rows[3]).toHaveTextContent('no soportada');
    expect(rows[3]).toHaveTextContent('no hay implementación de captura');
    expect(rows[4]).toHaveTextContent('no validada');
  });

  it('declara Windows como no validada con su razón, sin convertirla en un fallo', async () => {
    stubApi({ '/api/v1/system/capabilities': { body: FIVE_STATES } });
    renderApp(['/']);

    await screen.findByTestId('capabilities-table');
    const scope = rowsOf().find((row) => row.textContent?.includes('SID'));
    expect(scope).toBeDefined();
    expect(scope).toHaveTextContent('no validada');
    // La razón concreta: implementado y sin acreditar en Windows real.
    expect(scope).toHaveTextContent('no acreditado en Windows real');
    // «no validada» no es «no soportada» ni «no disponible»: la distinción se mantiene.
    expect(scope).not.toHaveTextContent('no soportada');
    expect(scope).not.toHaveTextContent('no disponible');
    // La cabecera declara plataforma y transporte reales del informe, y el recuento por estado.
    expect(systemPanel()).toHaveTextContent('Plataforma windows');
    expect(systemPanel()).toHaveTextContent('5 responsabilidades');
    expect(systemPanel()).toHaveTextContent('1 no validadas');
  });

  it('un estado sin motivo se declara en vez de dejar la celda vacía', async () => {
    stubApi({
      '/api/v1/system/capabilities': {
        body: {
          platform: 'linux',
          transport: 'sudo',
          capabilities: [
            { name: 'install', implementation: 'bash', state: 'implemented', reason: '' },
          ],
        },
      },
    });
    renderApp(['/']);

    await screen.findByTestId('capabilities-table');
    expect(rowsOf()[0]).toHaveTextContent('sin motivo publicado');
  });

  it('muestra el error del contrato con su código estable', async () => {
    stubApi({
      '/api/v1/system/capabilities': {
        respond: () =>
          jsonResponse({ error: { code: 'internal_error', message: 'El sondeo falló' } }, 500),
      },
    });
    renderApp(['/']);

    await waitFor(() =>
      expect(systemPanel()).toHaveTextContent('No se pudo leer el informe de capacidades'),
    );
    expect(systemPanel()).toHaveTextContent('internal_error');
  });
});

describe('identificación de la instancia', () => {
  it('publica la identidad real de `/system/health`', async () => {
    stubApi();
    renderApp(['/']);

    const identity = await screen.findByTestId('system-identity');
    await waitFor(() => expect(identity).toHaveTextContent(HEALTH.instance_id));
    expect(identity).toHaveTextContent('ok · aigate');
    expect(identity).toHaveTextContent(HEALTH.version);
    expect(identity).toHaveTextContent(HEALTH.api_version);
    expect(identity).toHaveTextContent(HEALTH.started_at);
    expect(identity).toHaveTextContent('42 s');
    expect(identity).toHaveTextContent('coherente');
  });

  it('no inventa el artefacto servido cuando el contrato no lo publica', async () => {
    stubApi({
      '/api/v1/system/health': { body: { ...HEALTH, frontend: null } },
    });
    renderApp(['/']);

    const identity = await screen.findByTestId('system-identity');
    await waitFor(() => expect(identity).toHaveTextContent(HEALTH.instance_id));
    // «Artefacto servido» y «Aviso del artefacto» quedan declarados como sin dato.
    const absent = within(identity).getAllByText('sin dato');
    expect(absent.length).toBeGreaterThanOrEqual(2);
  });

  it('declara la carga y el error, sin rellenar la versión', async () => {
    stubApi({ '/api/v1/system/health': { respond: () => pendingResponse() } });
    renderApp(['/']);

    expect(
      await screen.findByText('Consultando la identificación de la instancia…'),
    ).toBeInTheDocument();
    // El rótulo del baseline sigue ahí y la versión se declara sin consultar.
    expect(screen.getByText('AIGATE · CONSOLA · LABORATORIO LOCAL')).toBeInTheDocument();
    expect(screen.getByText('versión sin consultar')).toBeInTheDocument();
  });

  it('un fallo de salud deja la versión no disponible con su código', async () => {
    stubApi({
      '/api/v1/system/health': {
        respond: () =>
          jsonResponse({ error: { code: 'service_unavailable', message: 'sin proceso' } }, 503),
      },
    });
    renderApp(['/']);

    expect(
      await screen.findByText('versión no disponible (service_unavailable)'),
    ).toBeInTheDocument();
    expect(systemPanel()).toHaveTextContent('No se pudo leer la identificación del sistema');
    expect(systemPanel()).toHaveTextContent('service_unavailable');
  });
});

describe('sesión local', () => {
  it('publica el nombre de la cookie y el de la cabecera, nunca el testigo', async () => {
    stubApi();
    renderApp(['/']);

    const session = await screen.findByTestId('system-session');
    await waitFor(() => expect(session).toHaveTextContent('aigate_session'));
    expect(session).toHaveTextContent('x-aigate-csrf');
    expect(session).toHaveTextContent('emitido (su valor no se publica)');
    // El valor del testigo no está en ninguna parte del documento.
    expect(document.body.textContent).not.toContain(CSRF_TOKEN);
  });

  it('si la sesión no se puede emitir, lo dice con su código', async () => {
    stubApi({
      '/api/v1/session': {
        respond: () =>
          jsonResponse({ error: { code: 'csrf_invalid', message: 'sin sesión' } }, 403),
      },
    });
    renderApp(['/']);

    await waitFor(() =>
      expect(systemPanel()).toHaveTextContent('No se pudo emitir la sesión local'),
    );
    expect(systemPanel()).toHaveTextContent('csrf_invalid');
  });

  it('consultar salud, capacidades y sesión son lecturas: ninguna mutación', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('system-identity');

    const paths = requestedPaths().map((url) => new URL(url, 'http://127.0.0.1').pathname);
    expect(paths).toContain('/api/v1/system/health');
    expect(paths).toContain('/api/v1/system/capabilities');
    // `/session` emite la sesión local del contrato; no es una mutación privilegiada.
    expect(paths).toContain('/api/v1/session');
    for (const write of ['/api/v1/enforcement/confirm', '/api/v1/sources/upload']) {
      expect(paths).not.toContain(write);
    }
  });
});

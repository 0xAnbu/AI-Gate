import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchEvidence, fetchReplayFrame, runMonitor, uploadSource } from '../../src/api/traffic';
import { pickOption } from '../select';
import { renderApp } from '../support';
import { bridge, startApi, type ApiServer, type Bridge } from './server';

/**
 * Integración de filtros, paginación, detalle y replay contra **la aplicación real** (F06–F10).
 *
 * `python -m aigate.api` sirve el motor sobre una copia del almacén demo; la única fuente sintética
 * que se añade son **30 eventos** subidos por el endpoint real de carga, porque la paginación de 25
 * en 25 necesita más de una página y los fixtures del almacén tienen seis. Nada se sustituye: las
 * decisiones, las facetas, la evidencia de un evento y los fotogramas los produce el backend.
 */

let api: ApiServer;
let net: Bridge;

beforeAll(async () => {
  api = await startApi();
  net = bridge(api.base);
}, 120_000);

afterAll(async () => {
  await api?.stop();
}, 60_000);

beforeEach(() => {
  vi.stubGlobal('fetch', net.fetch);
});

const START = 1767225600;

/** 30 eventos del contrato válidos, con las dimensiones variadas y un instante por evento. */
function eventsFixture(): File {
  const events = Array.from({ length: 30 }, (_, index) => ({
    event_id: `int-${String(index).padStart(2, '0')}`,
    origin: { kind: 'synthetic', source: 'harness:t07' },
    ts: START + index * 0.5,
    orig_h: '10.203.7.2',
    orig_p: 42000 + index,
    resp_h: index % 3 === 0 ? '10.203.7.9' : '10.203.7.1',
    resp_p: 18080,
    proto: index % 2 === 0 ? 'tcp' : 'udp',
    direction: index % 5 === 0 ? 'internal' : 'outbound',
    service: ['http'],
    http_host: index % 3 === 0 ? null : 'fixture',
    scope:
      index % 4 === 0
        ? { agent: 'lab-child', provenance: 'historical', evidence: 'arnés T07' }
        : { agent: 'lab-agent', provenance: 'historical', evidence: 'arnés T07' },
  }));
  const body = JSON.stringify({ synthetic: 'ARNÉS T07: 30 eventos sintéticos', events });
  return new File([body], 'treinta-eventos.json', { type: 'application/json' });
}

const countOf = (path: string): number => net.calls.filter((call) => call.path === path).length;

describe('filtros y paginación contra la API real', () => {
  it('pagina un origen de 30 eventos de 25 en 25 y el filtro no vuelve a pedir nada al motor', async () => {
    const source = await uploadSource(eventsFixture());
    const selection = { sourceId: source.id, ref: 'head', manifestAgent: true, useModel: false };
    const monitor = await runMonitor(selection);
    expect(monitor.decisions).toHaveLength(30);

    renderApp([`/?fuente=${encodeURIComponent(source.id)}`]);
    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('30 de 30 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Página siguiente'));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(6);

    // Filtrar es presentación: el motor no recibe ninguna petición nueva.
    const monitorsBefore = countOf('/api/v1/traffic/monitor');
    const expected = monitor.decisions.filter((decision) => decision.flow.direction === 'internal');
    fireEvent.click(screen.getByRole('combobox', { name: 'Dirección' }));
    fireEvent.click(screen.getByRole('option', { name: 'internal' }));

    expect(
      screen.getByText(`${expected.length} de 30 eventos (filtrados / total)`),
    ).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument();
    expect(countOf('/api/v1/traffic/monitor')).toBe(monitorsBefore);

    // Y las filas son las decisiones del motor con esa dirección, en su orden.
    const painted = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[2]?.textContent ?? '');
    expect(painted).toHaveLength(expected.length);
    expect(painted).toEqual(
      expected.map((decision) => `${decision.flow.respHost}:${decision.flow.respPort}`),
    );
  }, 180_000);

  it('el detalle pide la evidencia del evento elegido y la pinta como la sirve el motor', async () => {
    const source = await uploadSource(eventsFixture());
    const selection = { sourceId: source.id, ref: 'head', manifestAgent: true, useModel: false };
    const monitor = await runMonitor(selection);
    const chosen = monitor.decisions[3];
    if (chosen === undefined) throw new Error('el motor no devolvió el cuarto evento');
    const evidence = await fetchEvidence(selection, chosen.eventId);
    expect(evidence.classes.length).toBeGreaterThan(0);

    renderApp([`/?fuente=${encodeURIComponent(source.id)}`]);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const evidenceBefore = countOf('/api/v1/traffic/evidence');
    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Inspeccionar evento'), chosen.eventId);

    const panel = await waitFor(() => {
      const node = document.querySelector('[data-panel="panel-events-detail"]');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    // El evento correlacionado es el elegido, con su flujo y su decisión.
    expect(panel).toHaveTextContent(chosen.eventId);
    expect(panel).toHaveTextContent(`${chosen.flow.respHost}:${chosen.flow.respPort}`);
    // Las distinciones son las que resolvió el servidor para ese evento, en su orden.
    const rows = await waitFor(() => {
      const table = document.querySelector('[data-testid="detail-evidence"]');
      expect(table).not.toBeNull();
      return Array.from((table as HTMLElement).querySelectorAll('tbody tr')).map((row) =>
        Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent ?? ''),
      );
    });
    expect(rows).toEqual(evidence.classes.map((item) => [item.className, item.basis]));
    // La evidencia se pidió al servidor para el evento inspeccionado, no para otro.
    expect(countOf('/api/v1/traffic/evidence')).toBe(evidenceBefore + 1);
  }, 180_000);

  it('los fotogramas del replay avanzan con el reloj y el servidor decide qué se ve', async () => {
    const source = await uploadSource(eventsFixture());
    const selection = { sourceId: source.id, ref: 'head', manifestAgent: true, useModel: false };
    const monitor = await runMonitor(selection);
    const seen = {
      sourceFingerprint: monitor.sourceFingerprint,
      refDigest: monitor.ref?.digest ?? null,
    };
    // El motor publica el fotograma: en el instante 0 solo el primer evento tiene su mismo `ts`.
    const atZero = await fetchReplayFrame(selection, 0, 5, seen);
    const later = await fetchReplayFrame(selection, 5, 5, seen);
    expect(later.revealed.length).toBeGreaterThan(atZero.revealed.length);
    expect(later.duration).toBeGreaterThan(5);

    renderApp([`/?fuente=${encodeURIComponent(source.id)}`]);
    await screen.findByTestId('replay-summary');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('rp-start'));

    // El reloj del cliente pide fotogramas al servidor y la posición avanza con él.
    const framesBefore = countOf('/api/v1/traffic/replay');
    const startedAt = Date.now();
    const summary = screen.getByTestId('replay-summary');
    await waitFor(
      () => {
        expect(countOf('/api/v1/traffic/replay')).toBeGreaterThan(framesBefore);
        expect(summary).toHaveTextContent(/[1-9]\d*\.\d s de /);
      },
      { timeout: 20_000 },
    );
    // Un fotograma por segundo de reloj de pared, no uno por fotograma del navegador: en ~3 s de
    // reproducción no puede haber más de cuatro peticiones (una por segundo, más el arranque).
    const elapsed = Date.now() - startedAt;
    const issued = countOf('/api/v1/traffic/replay') - framesBefore;
    expect(issued).toBeLessThanOrEqual(Math.ceil(elapsed / 1000) + 2);

    const revealed = await waitFor(() => {
      const table = document.querySelector('[data-panel="panel-events-replay"] tbody');
      expect(table?.querySelectorAll('tr').length ?? 0).toBeGreaterThan(atZero.revealed.length);
      return table as HTMLElement;
    });
    // El panel publica los ocho últimos flujos revelados, como el baseline.
    expect(revealed.querySelectorAll('tr').length).toBeLessThanOrEqual(8);

    // En pausa el reloj deja de pedir fotogramas: la espera es real a propósito, porque lo que se
    // comprueba es que el reloj de pared se detiene contra el servidor en marcha.
    await user.click(screen.getByTestId('rp-pause'));
    const afterPause = countOf('/api/v1/traffic/replay');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(countOf('/api/v1/traffic/replay')).toBe(afterPause);
    // Y el reloj y el fotograma no pueden discrepar: la posición pintada no adelanta al fotograma
    // que el servidor acaba de servir.
    const pausedSummary = screen.getByTestId('replay-summary');
    const painted = /([0-9.]+) s de ([0-9.]+) s/.exec(pausedSummary.textContent ?? '');
    expect(painted).not.toBeNull();
    expect(Number(painted?.[1])).toBeLessThanOrEqual(Number(painted?.[2]));
  }, 240_000);
});

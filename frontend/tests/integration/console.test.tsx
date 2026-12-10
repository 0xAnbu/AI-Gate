import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../src/api/errors';
import { fetchReplayFrame, runMonitor, type MonitorSelection } from '../../src/api/traffic';
import { closeOptions, pickOption, selectedValue } from '../select';
import { renderApp } from '../support';
import { bridge, fixtureBytes, startApi, type ApiServer, type Bridge } from './server';

/**
 * Integración de la consola contra **la aplicación real** (F01–F04, F34, F38).
 *
 * `python -m aigate.api` monta `create_app` sobre una copia del almacén demo y se sirve en un
 * puerto local; jsdom habla con él por HTTP con el cliente de la consola (`src/api/*`). No hay
 * mocks del servicio bajo prueba: las fuentes, las huellas, la deduplicación por `sha256` y los
 * códigos `stale` los produce el backend.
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
  // `tests/setup.ts` retira los dobles después de cada prueba: el puente se vuelve a montar.
  vi.stubGlobal('fetch', net.fetch);
});

async function publishedSources(): Promise<{ id: string; kind: string; label: string }[]> {
  const response = await net.fetch('/api/v1/sources');
  return sourcesOf(await response.json());
}

/** Lista de fuentes publicada por el servidor, estrechada sin confiar en la forma del JSON. */
function sourcesOf(raw: unknown): { id: string; kind: string; label: string }[] {
  if (!Array.isArray(raw)) return [];
  const sources: { id: string; kind: string; label: string }[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const id = 'id' in item && typeof item.id === 'string' ? item.id : '';
    const kind = 'kind' in item && typeof item.kind === 'string' ? item.kind : '';
    const label = 'label' in item && typeof item.label === 'string' ? item.label : '';
    if (id !== '') sources.push({ id, kind, label });
  }
  return sources;
}

/** `source_id` de un cuerpo de MONITOR observado, si lo trae. */
function sourceIdOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  return 'source_id' in body && typeof body.source_id === 'string' ? body.source_id : null;
}

describe('fuentes contra la API real', () => {
  it('descubre, selecciona y evalúa MONITOR con la fuente elegida', async () => {
    const user = userEvent.setup();
    const published = await publishedSources();
    expect(published.length).toBeGreaterThan(1);
    const chosen = published[1];
    if (chosen === undefined) throw new Error('el almacén demo publica una sola fuente');

    const { router } = renderApp(['/']);
    const select = await screen.findByLabelText('Fuente de tráfico');
    // El selector es un combobox: el valor vigente se lee de la opción marcada al desplegarlo.
    await waitFor(async () => expect(await selectedValue(user, select)).toBe(published[0]?.id));

    await pickOption(user, select, chosen.id);

    // La selección queda en la URL y MONITOR viaja con el id publicado por el servidor.
    await waitFor(() =>
      expect(router.state.location.search).toBe(`?fuente=${encodeURIComponent(chosen.id)}`),
    );
    await waitFor(() => {
      const monitors = net.calls.filter((call) => call.path === '/api/v1/traffic/monitor');
      expect(monitors.map((call) => sourceIdOf(call.body))).toContain(chosen.id);
    });
    // La tabla se pinta con las decisiones que devolvió el motor.
    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    // Y la identidad del cálculo es la que publicó el servidor: fuente, revisión y digest reales.
    const identity = await screen.findByTestId('source-identity');
    await waitFor(() => expect(identity).toHaveTextContent(chosen.id));
    expect(identity).toHaveTextContent('Revisión evaluadar0002');
    expect(identity).toHaveTextContent(/[0-9a-f]{16}/);
  }, 120_000);

  it('subir dos veces los mismos bytes deja una sola fuente y lo declara', async () => {
    const before = await publishedSources();
    const bytes = fixtureBytes('events-port.json');

    renderApp(['/']);
    const input = await screen.findByTestId('upload-events');

    const first = new File([bytes], 'eventos.json', { type: 'application/json' });
    await userEvent.upload(input, first, { applyAccept: false });
    const created = await screen.findByTestId('upload-notice');
    await waitFor(() =>
      expect(created, created.textContent ?? '').toHaveAttribute('data-code', 'source_created'),
    );

    const second = new File([bytes], 'copia-con-otro-nombre.json', {
      type: 'application/json',
    });
    await userEvent.upload(input, second, { applyAccept: false });
    await waitFor(() =>
      expect(screen.getByTestId('upload-notice')).toHaveAttribute('data-code', 'source_duplicate'),
    );
    expect(screen.getByTestId('upload-notice')).toHaveTextContent('misma huella sha256');

    // El servidor publica **una** fuente nueva, no dos: el nombre lo pone el sha256 del contenido.
    const after = await publishedSources();
    const added = after.filter((source) => !before.some((old) => old.id === source.id));
    expect(added).toHaveLength(1);
    expect(added[0]?.kind).toBe('upload');
    // Y la segunda carga no añadió otra: el total subió exactamente una.
    expect(after.length).toBe(before.length + 1);
  }, 120_000);

  it('una huella obsoleta produce el error explícito del contrato (stale)', async () => {
    const published = await publishedSources();
    const sourceId = published[0]?.id ?? '';
    const selection: MonitorSelection = {
      sourceId,
      ref: 'head',
      manifestAgent: true,
      useModel: false,
    };
    const monitor = await runMonitor(selection);
    expect(monitor.sourceFingerprint).not.toBeNull();

    // Con la identidad del cálculo, el fotograma del replay responde.
    const fresh = await fetchReplayFrame(selection, 0, 1, {
      sourceFingerprint: monitor.sourceFingerprint,
      refDigest: monitor.ref?.digest ?? null,
    });
    expect(fresh.duration).toBeGreaterThanOrEqual(0);

    // Con una huella que no es la vigente, el servidor **no** sirve el fotograma: contesta `stale`.
    const stale: unknown = await fetchReplayFrame(selection, 0, 1, {
      sourceFingerprint: '0000000000000000',
      refDigest: null,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(stale).toBeInstanceOf(ApiError);
    if (!(stale instanceof ApiError)) throw new Error('el servidor no devolvió un ApiError');
    expect(stale.code).toBe('stale');
    expect(stale.message).toContain('Vuelve a ejecutar MONITOR');
  }, 120_000);
});

describe('detalle y explicaciones contra la API real', () => {
  it('pinta la clasificación de evidencia que resuelve el servidor y los recuentos del motor', async () => {
    const user = userEvent.setup();
    const sourceId = (await publishedSources())[0]?.id ?? '';
    const monitor = await runMonitor({
      sourceId,
      ref: 'head',
      manifestAgent: true,
      useModel: false,
    });
    const eventId = monitor.decisions[0]?.eventId ?? '';
    expect(eventId).not.toBe('');

    renderApp(['/']);
    const inspector = await screen.findByTestId('detail-event');
    // El inspector es un combobox: sus opciones solo existen desplegado, así que se abre para
    // esperar a que el motor publique la del evento y se cierra antes de elegirla.
    await user.click(inspector);
    await waitFor(
      () => expect(screen.getByTestId(`detail-event-option-${eventId}`)).toBeInTheDocument(),
      { timeout: 20_000 },
    );
    await closeOptions(user, inspector);
    await pickOption(user, inspector, eventId);

    // La consola pide la evidencia del evento a la API y pinta lo que llega: el servidor resuelve
    // las distinciones del maestro §2, no el navegador.
    const served = await net.fetch(
      `/api/v1/traffic/evidence?source_id=${encodeURIComponent(sourceId)}` +
        `&ref=head&manifest_agent=true&use_model=false&event_id=${encodeURIComponent(eventId)}`,
    );
    const payload: unknown = await served.json();
    const classes =
      typeof payload === 'object' &&
      payload !== null &&
      Array.isArray((payload as { classes?: unknown }).classes)
        ? ((payload as { classes: { class: string; basis: string }[] }).classes ?? [])
        : [];
    expect(classes.length).toBeGreaterThan(0);

    const evidence = await screen.findByTestId('detail-evidence');
    for (const item of classes) {
      expect(evidence).toHaveTextContent(item.class);
      expect(evidence).toHaveTextContent(item.basis);
    }

    // Y los recuentos por categoría del resumen son los del motor, no un recuento del cliente.
    const categories = await screen.findByRole('table', { name: 'Categorías' });
    for (const [category, amount] of Object.entries(monitor.categories)) {
      expect(categories).toHaveTextContent(category);
      expect(categories).toHaveTextContent(`${amount}`);
    }
  }, 120_000);
});

describe('sistema y capacidades contra la API real', () => {
  it('publica la identidad de la instancia y el informe de capacidades del servidor', async () => {
    const health: unknown = await (await net.fetch('/api/v1/system/health')).json();
    const report: unknown = await (await net.fetch('/api/v1/system/capabilities')).json();
    const instanceId =
      typeof health === 'object' && health !== null && 'instance_id' in health
        ? String(health.instance_id)
        : '';
    const version =
      typeof health === 'object' && health !== null && 'version' in health
        ? String(health.version)
        : '';
    const apiVersion =
      typeof health === 'object' && health !== null && 'api_version' in health
        ? String(health.api_version)
        : '';
    const platform =
      typeof report === 'object' && report !== null && 'platform' in report
        ? String(report.platform)
        : '';
    const capabilities =
      typeof report === 'object' && report !== null && 'capabilities' in report
        ? report.capabilities
        : [];
    expect(instanceId).not.toBe('');
    expect(Array.isArray(capabilities)).toBe(true);
    const total = Array.isArray(capabilities) ? capabilities.length : 0;

    renderApp(['/']);
    const identity = await screen.findByTestId('system-identity');
    await waitFor(() => expect(identity).toHaveTextContent(instanceId));
    expect(identity).toHaveTextContent(version);
    expect(identity).toHaveTextContent(apiVersion);

    const table = await screen.findByTestId('capabilities-table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(total);
    const labels = ['implementada', 'disponible', 'no disponible', 'no soportada', 'no validada'];
    for (const row of rows) {
      expect(labels.some((label) => row.textContent?.includes(label))).toBe(true);
    }
    // Ninguna capacidad se queda sin plataforma ni sin la palabra que nombra su estado.
    expect(document.querySelector('[data-panel="panel-system"]')).toHaveTextContent(
      `Plataforma ${platform}`,
    );
  }, 120_000);
});

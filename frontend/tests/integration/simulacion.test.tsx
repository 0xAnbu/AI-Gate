import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ensureSession } from '../../src/api/client';
import { createRule, fetchDraft, type RuleInput } from '../../src/api/rules';
import { rulesKeys } from '../../src/hooks/useRules';
import { closeOptions, pickOption } from '../select';
import { renderApp } from '../support';
import { bridge, startApi, type ApiServer, type Bridge } from './server';

/**
 * Integración de la simulación y la previsualización del plan contra **la aplicación real**
 * (F20–F22).
 *
 * `python -m aigate.api` monta `create_app` sobre una copia del almacén demo y se sirve en un
 * puerto local; la consola habla con él por HTTP con el mismo cliente que usa en producción. Lo
 * que se compara es lo que el motor publica con lo que la vista pinta: impacto, huellas, plan y
 * motivos salen del servidor, no de un cálculo del cliente. Cambiar la fuente, la revisión base o
 * el borrador tiene que marcar el resultado como OBSOLETO, y ninguna lectura puede mutar nada.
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

/** Cuerpo JSON de una ruta del contrato, sin pasar por el cliente de la consola. */
async function raw<T>(route: string, init?: RequestInit): Promise<T> {
  // Las lecturas del contrato son POST: llevan el testigo CSRF de la sesión y el `Origin` local.
  const session = await ensureSession();
  const response = await net.fetch(`/api/v1${route}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      [session.header]: session.token,
      origin: api.base,
      ...init?.headers,
    },
  });
  expect(response.ok, `${route} respondió ${response.status}`).toBe(true);
  return (await response.json()) as T;
}

interface SimulationJson {
  readonly at: string;
  readonly key: {
    readonly source: string | null;
    readonly base: { readonly ref: string; readonly digest: string } | null;
    readonly candidate: { readonly ref: string; readonly version: number } | null;
    readonly model: string | null;
  };
  readonly impact: {
    readonly unit: string;
    readonly totals: Record<string, number>;
    readonly limitations: readonly string[];
    readonly examples: Record<string, readonly unknown[]>;
    readonly changes: readonly ProbabilityRow[];
  } | null;
  readonly ml_probability: {
    readonly model: string | null;
    readonly states: Record<string, number>;
    readonly reasons: readonly string[];
    readonly model_versions: readonly string[];
  } | null;
  readonly plan: {
    readonly install_order: readonly string[];
    readonly excluded: readonly { rule_id: string; reason: string }[];
    readonly rules: readonly { rule_id: string; status: string; limitations: string[] }[];
    readonly summary: { meaning: string };
  } | null;
}

/** Una fila de `impact.changes` con la probabilidad informativa que publica el motor. */
interface ProbabilityRow {
  readonly event_id: string;
  readonly ml_probability: {
    readonly probability: number | null;
    readonly state: string;
    readonly reason: string;
  };
}

interface SourceJson {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
}

/** El impacto y el plan que el motor devuelve para esa fuente, sin pasar por la vista. */
function engineResult(sourceId: string): Promise<SimulationJson> {
  return raw<SimulationJson>('/simulation', {
    method: 'POST',
    body: JSON.stringify({ source_id: sourceId, base: 'head', manifest_agent: true }),
  });
}

/**
 * Abre la pestaña de simulación con la fuente pedida y simula.
 *
 * Devuelve el cliente de consultas para que la prueba pueda releer el borrador cuando lo cambia
 * fuera de la vista (es lo que hace la consola tras una mutación: `refreshRules`).
 */
async function simulateThroughUi(sourceId: string) {
  const user = userEvent.setup();
  const app = renderApp(['/reglas?tab=simulacion']);
  await screen.findByText('Simulación del borrador');
  const select = screen.getByLabelText('Fuente de datos');
  // Las opciones de un combobox solo existen desplegado: se abre para esperar a que el motor
  // publique la fuente pedida y se cierra antes de elegirla.
  await user.click(select);
  await waitFor(
    () => expect(screen.getByTestId(`sim-source-option-${sourceId}`)).toBeInTheDocument(),
    { timeout: 20_000 },
  );
  await closeOptions(user, select);
  await pickOption(user, select, sourceId);
  await user.click(screen.getByRole('button', { name: 'Simular borrador' }));
  await screen.findByTestId('sim-summary', undefined, { timeout: 20_000 });
  return { client: app.client, user };
}

/** Las filas término → valor que la vista pinta dentro de un panel. */
function rowsOf(panel: HTMLElement): Record<string, string> {
  const rows: Record<string, string> = {};
  for (const row of Array.from(panel.querySelectorAll('dl > div'))) {
    const term = row.querySelector('dt')?.textContent?.trim() ?? '';
    rows[term] = row.querySelector('dd')?.textContent?.trim() ?? '';
  }
  return rows;
}

describe('F20 · la vista pinta el resultado del motor', () => {
  it('el impacto, las huellas y las limitaciones son los que devuelve SIMULATE', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    expect(sources.length).toBeGreaterThan(0);
    const engine = await engineResult(sources[0]!.id);
    expect(engine.impact).not.toBeNull();

    await simulateThroughUi(sources[0]!.id);

    const totals = engine.impact!.totals;
    const impactPanel = document.querySelector<HTMLElement>('[data-panel="panel-sim-impact"]');
    expect(impactPanel).not.toBeNull();
    const impact = rowsOf(impactPanel!);
    expect(impact['Eventos']).toContain(String(totals.events));
    expect(impact['Cambian de decisión']).toBe(String(totals.action_changed));
    expect(impact['Cambian de explicación']).toBe(String(totals.explanation_changed));
    expect(impact['Sin cambios']).toBe(String(totals.unchanged));
    // Las huellas son las del cálculo: fuente, revisión base, versión del borrador e instante.
    const summary = rowsOf(screen.getByTestId('sim-summary'));
    expect(summary['Fuente (huella)']).toBe(String(engine.key.source));
    expect(summary['Base']).toContain(engine.key.base!.ref);
    expect(summary['Borrador']).toBe(`v${engine.key.candidate!.version}`);
    // El instante lo pone el motor: la vista lo publica, sin inventarlo.
    expect(summary['Simulado']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    // La limitación del motor se pinta sin reescribirse.
    for (const limitation of engine.impact!.limitations) {
      expect(screen.getAllByText(limitation).length).toBeGreaterThan(0);
    }
  }, 120_000);

  it('la probabilidad la publica el servidor en cada fila, sin conmutador en la vista', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    const engine = await engineResult(sources[0]!.id);
    // La clave del cálculo describe lo que el motor consultó: sin modelo declarado, ninguno. La
    // identidad del bundle informativo viaja en el resumen de la columna, no en la clave.
    expect(engine.key.model).toBeNull();
    expect(engine.ml_probability?.model).not.toBeNull();
    // Y el motor adjunta una probabilidad a cada fila del impacto, sea número o `N/D` con motivo.
    const changes = engine.impact?.changes ?? [];
    for (const change of changes) {
      expect(change.ml_probability.state.length).toBeGreaterThan(0);
      if (change.ml_probability.state === 'ok') {
        expect(change.ml_probability.probability).toBeGreaterThanOrEqual(0);
      } else {
        expect(change.ml_probability.probability).toBeNull();
        expect(change.ml_probability.reason.length).toBeGreaterThan(0);
      }
    }
    // El resumen cuenta los estados de todos los eventos evaluados: no se recalcula en el cliente.
    expect(
      Object.values(engine.ml_probability?.states ?? {}).reduce(
        (total, amount) => total + amount,
        0,
      ),
    ).toBe(engine.impact?.totals.events);

    await simulateThroughUi(sources[0]!.id);

    // La fila declara «desactivado» cuando el motor no consultó modelo, y su ruta cuando sí.
    const modelRow = rowsOf(screen.getByTestId('sim-summary'))['Modelo ML'];
    expect(modelRow).toBe(engine.key.model === null ? 'desactivado' : engine.key.model);
    // El conmutador manual desapareció, y con él su aviso de modelo ausente.
    expect(screen.queryByTestId('sim-model')).toBeNull();
    expect(screen.queryByTestId('sim-model-absent')).toBeNull();
    // La tabla de cambios publica la columna cuando hay ejemplos que comparar, y cada celda es el
    // número del motor (dos decimales) o el `N/D` de la fila.
    const hasExamples =
      (engine.impact?.examples.action?.length ?? 0) +
        (engine.impact?.examples.explanation?.length ?? 0) >
      0;
    const table = screen.queryByRole('table', { name: 'Ejemplos' });
    if (!hasExamples) {
      expect(table).toBeNull();
      return;
    }
    if (table === null) throw new Error('la simulación tiene ejemplos pero la tabla no se pintó');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toContain('Prob. IA (ML)');
    const cells = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[5]?.textContent ?? '');
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toMatch(/^(\d\.\d{2}|N\/D)$/);
  }, 120_000);
});

describe('F21 · obsolescencia por cambio de borrador, revisión o fuente', () => {
  it('un alta en el borrador invalida el resultado y la vista no lo presenta como actual', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    const { client } = await simulateThroughUi(sources[0]!.id);
    expect(screen.queryByTestId('sim-stale')).toBeNull();

    // El borrador cambia fuera de esta pestaña (otra pestaña del operador) y la vista lo relee.
    const draft = await fetchDraft();
    await createRule(
      {
        id: 'it-sim-obsoleto',
        kind: 'blacklist',
        action: 'BLOCK',
        scope: 'agent:lab-demo',
        priority: 100,
        enabled: true,
        reason: 'alta que invalida la simulación',
        match: { dst_net: ['198.51.100.9'] },
      } satisfies RuleInput,
      { expectedVersion: draft.version },
    );
    await client.refetchQueries({ queryKey: rulesKeys.draft });

    const stale = await screen.findByTestId('sim-stale', undefined, { timeout: 20_000 });
    expect(within(stale).getByText(/Resultado OBSOLETO/)).toBeInTheDocument();
    expect(within(stale).getByText(/cambió el borrador/)).toBeInTheDocument();
    expect(within(stale).getByText(/No se recalcula solo/)).toBeInTheDocument();
  }, 120_000);

  it('cambiar la revisión base invalida el resultado', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    const { user } = await simulateThroughUi(sources[0]!.id);
    // El resultado arranca vigente: la obsolescencia se calcula con la huella de MONITOR, que
    // llega en su propia lectura, así que se espera a que el cálculo quede asentado.
    await waitFor(() => expect(screen.queryByTestId('sim-stale')).toBeNull(), {
      timeout: 20_000,
    });

    await pickOption(user, screen.getByLabelText('Revisión base'), 'empty');

    const stale = await screen.findByTestId('sim-stale', undefined, { timeout: 20_000 });
    expect(within(stale).getByText(/cambió la revisión base/)).toBeInTheDocument();
    // El resultado viejo sigue a la vista, con su instante: no se ha sustituido por otro.
    expect(screen.getByText('Simulado')).toBeInTheDocument();
  }, 120_000);

  it('cambiar la fuente de datos invalida el resultado', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    expect(sources.length).toBeGreaterThan(1);
    const { user } = await simulateThroughUi(sources[0]!.id);
    await waitFor(() => expect(screen.queryByTestId('sim-stale')).toBeNull(), {
      timeout: 20_000,
    });

    await pickOption(user, screen.getByLabelText('Fuente de datos'), sources[1]!.id);

    // La huella de la fuente la publica MONITOR: la obsolescencia se anuncia cuando llega.
    const stale = await screen.findByTestId('sim-stale', undefined, { timeout: 30_000 });
    expect(within(stale).getByText(/cambió la fuente de datos/)).toBeInTheDocument();
  }, 120_000);
});

describe('F22 · paridad de la previsualización del plan', () => {
  it('el plan que se pinta es el que devuelve el motor, con las no traducibles y su motivo', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    const engine = await engineResult(sources[0]!.id);
    await simulateThroughUi(sources[0]!.id);

    const plan = engine.plan!;
    if (plan.install_order.length === 0) {
      expect(screen.getByText('Ninguna regla instalable')).toBeInTheDocument();
    } else {
      const installable = screen.getByRole('table', { name: 'Instalables (orden previsto)' });
      for (const ruleId of plan.install_order) {
        expect(within(installable).getByText(ruleId)).toBeInTheDocument();
      }
    }
    // Las no traducibles salen con su motivo, tal como las publica el motor.
    const excluded = screen.getByRole('table', { name: 'Excluidas y motivos' });
    for (const rule of plan.rules.filter((item) => item.status !== 'translatable')) {
      expect(within(excluded).getAllByText(rule.rule_id).length).toBeGreaterThan(0);
      for (const limitation of rule.limitations) {
        expect(
          within(excluded).getAllByText(new RegExp(limitation.slice(0, 40))).length,
        ).toBeGreaterThan(0);
      }
    }
    for (const rule of plan.excluded) {
      expect(within(excluded).getByText(rule.rule_id)).toBeInTheDocument();
      expect(within(excluded).getByText(rule.reason)).toBeInTheDocument();
    }
    expect(screen.getByText(plan.summary.meaning)).toBeInTheDocument();
    // La tabla de traducibilidad también es la del motor, no una reconstrucción del cliente.
    expect(screen.getByTestId('plan-table')).toBeInTheDocument();
  }, 120_000);

  it('ninguna ruta de lectura del panel muta el almacén', async () => {
    const sources = await raw<SourceJson[]>('/sources');
    const before = await fetchDraft();
    const mark = net.calls.length;

    await simulateThroughUi(sources[0]!.id);

    const observed = net.calls.slice(mark);
    const mutating = observed.filter((call) => ['PUT', 'PATCH', 'DELETE'].includes(call.method));
    expect(mutating).toEqual([]);
    // Los únicos POST son los que el contrato declara como cálculo sin efecto de red: SIMULATE,
    // la validación del borrador y MONITOR que aporta la huella de la fuente.
    const declaredReads = [
      '/api/v1/simulation',
      '/api/v1/rules/validate',
      '/api/v1/traffic/monitor',
    ];
    const posts = observed.filter((call) => call.method === 'POST').map((call) => call.path);
    expect(posts.every((path) => declaredReads.includes(path))).toBe(true);
    expect(posts).toContain('/api/v1/simulation');
    const after = await fetchDraft();
    expect(after.version).toBe(before.version);
    expect(after.rules?.length).toBe(before.rules?.length);
  }, 120_000);
});

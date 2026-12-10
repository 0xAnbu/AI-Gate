import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { causeLabel, staleReasons, type Simulation } from '../src/api/simulation';
import { SimulationTab, type SimulationTabProps } from '../src/pages/reglas/SimulationTab';
import { pickOption } from './select';

/**
 * La pestaña «Simulación» de F20–F22, sin red.
 *
 * Lo que se afirma es lo que la vista hace con lo que el motor publica: el impacto y el plan se
 * pintan tal cual llegan (nada se recalcula en TS), la probabilidad de cada fila es la que publicó
 * el motor —con `N/D` y su motivo cuando no hay número— y un resultado viejo se marca OBSOLETO
 * —con sus huellas y su instante— en lugar de presentarse como actual. Ninguna de esas
 * invalidaciones relanza SIMULATE sola: la petición solo sale si el operador pulsa «Simular
 * borrador» o «Recalcular».
 */

/** Resultado de `POST /simulation` con impacto real y un plan con una regla no traducible. */
const SIMULATION: Simulation = {
  at: '2026-12-08T21:40:41Z',
  key: {
    source: '41224daff84051db',
    base: { ref: 'r0002', digest: 'd61cd88c652bd1a4' },
    candidate: { ref: 'draft', version: 4 },
    model: null,
  },
  impact: {
    unit: 'eventos (flujos completados)',
    totals: { events: 10, actionChanged: 2, explanationChanged: 1, unchanged: 7 },
    transitions: { 'ALLOW→BLOCK': 2 },
    responsibleRules: { 'blk-endpoint': 2 },
    examples: [
      {
        eventId: 'lab-agent-18080-1',
        destination: '203.0.113.7:443',
        before: { action: 'ALLOW', ruleId: null },
        after: { action: 'BLOCK', ruleId: 'blk-endpoint' },
        change: 'action',
        mlProbability: { probability: 0.8712, state: 'ok', reason: '' },
      },
    ],
    limitations: [
      'eventos históricos: la simulación no prueba conectividad; el laboratorio de red lo demostrará',
    ],
  },
  plan: {
    revision: 'draft',
    effectiveState: 'not_applied',
    rules: [
      {
        ruleId: 'blk-endpoint',
        action: 'BLOCK',
        status: 'translatable',
        mechanism: 'nftables: ip daddr 203.0.113.7 tcp dport 443 drop',
        limitations: [],
        conflicts: [],
        exceptions: [],
      },
      {
        ruleId: 'blk-domain',
        action: 'BLOCK',
        status: 'not_translatable',
        mechanism: 'nftables',
        limitations: ['exige SNI: el adaptador no traduce nombres de dominio'],
        conflicts: [],
        exceptions: [],
      },
    ],
    installOrder: ['blk-endpoint'],
    excluded: [
      { ruleId: 'blk-off', reason: 'regla deshabilitada en el borrador', status: 'disabled' },
    ],
    selectorTable: [
      {
        selector: 'scope agent:<nombre>',
        decision: 'condición previa de cualquier regla de agente',
        mechanism: 'namespace/cgroup del agente',
        limitation: 'historical/declared/external no acreditan pertenencia actual',
      },
    ],
    summary: {
      meaning: 'revisión traducida salvo las reglas con motivo: no autoriza a aplicar',
    },
  },
  mlProbability: {
    model: 'models/flow-classifier',
    states: { ok: 10 },
    reasons: [],
    modelVersions: ['flow-classifier-5'],
  },
};

const CONTROLS = {
  correlation: { state: 'none', label: 'Sin helper' },
  effectiveRevision: null,
  running: false,
  error: null,
};

function props(overrides: Partial<SimulationTabProps> = {}): SimulationTabProps {
  return {
    sources: [
      { id: 'demo', label: 'demo' },
      { id: 'otra', label: 'otra' },
    ],
    sourceId: 'demo',
    onSelectSource: () => undefined,
    revisions: [{ id: 'r0001', message: 'base' }],
    head: 'r0001',
    bases: ['head', 'empty'],
    base: 'head',
    onSelectBase: () => undefined,
    onUpload: () => undefined,
    uploading: false,
    uploadNotice: null,
    simulation: SIMULATION,
    stale: [],
    recomputed: 'operator',
    onRefresh: () => undefined,
    onRun: () => undefined,
    ...CONTROLS,
    ...overrides,
  };
}

const BASIS = {
  source: '41224daff84051db',
  baseDigest: 'd61cd88c652bd1a4',
  draftVersion: 4,
};

describe('F20 · impacto, huellas y estado del modelo', () => {
  it('pinta el impacto del motor: eventos, cambios de decisión y sin cambios', () => {
    render(<SimulationTab {...props()} />);

    expect(screen.getByText('Eventos')).toBeInTheDocument();
    expect(screen.getByText('10 (eventos (flujos completados))')).toBeInTheDocument();
    expect(screen.getByText('Cambian de decisión')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Cambian de explicación')).toBeInTheDocument();
    expect(screen.getByText('Sin cambios')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('ALLOW→BLOCK: 2')).toBeInTheDocument();
    expect(screen.getByText('blk-endpoint: 2')).toBeInTheDocument();
    // El ejemplo se pinta con su evento, su destino y las dos decisiones.
    expect(screen.getByText('lab-agent-18080-1')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.7:443')).toBeInTheDocument();
  });

  it('publica las limitaciones y la explicación tal como las devuelve el motor', () => {
    render(<SimulationTab {...props()} />);

    expect(
      screen.getByText(
        'eventos históricos: la simulación no prueba conectividad; el laboratorio de red lo demostrará',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('revisión traducida salvo las reglas con motivo: no autoriza a aplicar'),
    ).toBeInTheDocument();
  });

  it('cada ejemplo publica su probabilidad con el mismo significado que la tabla de Tráfico', () => {
    render(<SimulationTab {...props()} />);

    const table = screen.getByRole('table', { name: 'Ejemplos' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Evento', 'Destino', 'Antes', 'Después', 'Cambio', 'Prob. IA (ML)']);
    const row = within(table).getAllByRole('row')[1] as HTMLElement;
    const cell = within(row).getAllByRole('cell')[5] as HTMLElement;
    expect(cell).toHaveTextContent('0.87');
    expect(cell.querySelector('[title]')?.getAttribute('title')).toBe(
      'Estimación estadística no calibrada de que el flujo presenta características propias de un agente de IA. Random Forest',
    );
  });

  it('un ejemplo sin puntuación declara N/D con el motivo del motor', () => {
    const withoutProbability: Simulation = {
      ...SIMULATION,
      impact: {
        ...SIMULATION.impact!,
        examples: [
          {
            ...SIMULATION.impact!.examples[0]!,
            mlProbability: {
              probability: null,
              state: 'no_features',
              reason: 'faltan features del flujo: sin duración observada',
            },
          },
        ],
      },
    };
    render(<SimulationTab {...props({ simulation: withoutProbability })} />);

    const table = screen.getByRole('table', { name: 'Ejemplos' });
    const cell = within(within(table).getAllByRole('row')[1] as HTMLElement).getAllByRole(
      'cell',
    )[5] as HTMLElement;
    expect(cell).toHaveTextContent('N/D');
    expect(cell.querySelector('[title]')?.getAttribute('title')).toBe(
      'Sin puntuación: faltan features del flujo: sin duración observada',
    );
  });

  it('la huella del modelo la publica el motor, no la vista', () => {
    const withModel: Simulation = {
      ...SIMULATION,
      key: { ...SIMULATION.key, model: '/opt/aigate/models/e5' },
    };
    render(<SimulationTab {...props({ simulation: withModel })} />);

    expect(screen.getByText('/opt/aigate/models/e5')).toBeInTheDocument();
  });

  it('sin resultado no hay impacto ni plan que enseñar: lo dice en vez de inventarlo', () => {
    render(<SimulationTab {...props({ simulation: null, recomputed: null })} />);

    expect(
      screen.getByText('Pulsa «Simular borrador» para comparar el borrador con la revisión base.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('sim-summary')).not.toBeInTheDocument();
  });
});

describe('F21 · obsolescencia e invalidación', () => {
  it('cambiar la fuente invalida el resultado y se dice qué cambió', () => {
    const reasons = staleReasons(SIMULATION, { ...BASIS, source: 'fff0001112223334' });
    render(<SimulationTab {...props({ stale: reasons })} />);

    const notice = screen.getByTestId('sim-stale');
    expect(within(notice).getByText(/Resultado OBSOLETO/)).toBeInTheDocument();
    expect(within(notice).getByText(/cambió la fuente de datos/)).toBeInTheDocument();
    expect(within(notice).getByText(/No se recalcula solo/)).toBeInTheDocument();
    // Las huellas del resultado viejo siguen a la vista: no se disfraza de resultado nuevo.
    expect(screen.getByText('41224daff84051db')).toBeInTheDocument();
    expect(screen.getByText('2026-12-08T21:40:41Z')).toBeInTheDocument();
  });

  it('cambiar la política o la revisión base invalida el resultado', () => {
    const reasons = staleReasons(SIMULATION, { ...BASIS, baseDigest: 'ffff0000ffff0000' });
    render(<SimulationTab {...props({ stale: reasons })} />);

    expect(reasons).toEqual(['la revisión base']);
    expect(within(screen.getByTestId('sim-stale')).getByText(/la revisión base/)).toBeVisible();
  });

  it('cambiar el borrador (su versión) invalida el resultado', () => {
    expect(staleReasons(SIMULATION, { ...BASIS, draftVersion: 5 })).toEqual(['el borrador']);
  });

  it('la revisión vacía no fabrica obsolescencia: el resultado es vigente', () => {
    // `empty` publica `digest: null` (no hay reglas que resumir) y la base actual tampoco tiene
    // digest: los dos lados son `null`. Antes se comparaba `null` contra `''` y el resultado
    // aparecía OBSOLETO para siempre, sin que nada hubiera cambiado.
    const empty: Simulation = {
      ...SIMULATION,
      key: { ...SIMULATION.key, base: { ref: 'empty', digest: null } },
    };
    const reasons = staleReasons(empty, { ...BASIS, baseDigest: null });

    expect(reasons).toEqual([]);
    render(<SimulationTab {...props({ simulation: empty, stale: reasons })} />);
    expect(screen.queryByTestId('sim-stale')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recalcular' })).not.toBeInTheDocument();
    expect(screen.getByText('empty · —')).toBeInTheDocument();
  });

  it('con la revisión vacía, un cambio real sigue invalidando el resultado', () => {
    const empty: Simulation = {
      ...SIMULATION,
      key: { ...SIMULATION.key, base: { ref: 'empty', digest: null } },
    };
    expect(staleReasons(empty, { ...BASIS, baseDigest: null, source: 'fff0001112223334' })).toEqual(
      ['la fuente de datos'],
    );
    expect(staleReasons(empty, { ...BASIS, baseDigest: 'ffff0000ffff0000' })).toEqual([
      'la revisión base',
    ]);
  });

  it('un resultado vigente no muestra aviso de obsolescencia', () => {
    render(<SimulationTab {...props({ stale: [] })} />);

    expect(screen.queryByTestId('sim-stale')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recalcular' })).not.toBeInTheDocument();
  });

  it('dice cuál de las dos cosas ha ocurrido: acción del operador o refresco explícito', () => {
    const { rerender } = render(<SimulationTab {...props({ recomputed: 'operator' })} />);
    expect(screen.getByTestId('sim-origin')).toHaveTextContent(
      'Origen del resultado: Acción del operador («Simular borrador»)',
    );

    rerender(<SimulationTab {...props({ recomputed: 'refresh' })} />);
    expect(screen.getByTestId('sim-origin')).toHaveTextContent(
      'Origen del resultado: Refresco explícito («Recalcular»)',
    );
    expect(causeLabel(null)).toBe('Sin declarar');
  });

  it('el refresco es explícito: solo sale si el operador pulsa «Recalcular»', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const onRun = vi.fn();
    render(
      <SimulationTab
        {...props({ stale: ['la fuente de datos'], onRefresh, onRun, recomputed: 'operator' })}
      />,
    );

    // Cambiar un control de la vista no relanza nada: se sigue viendo el resultado viejo.
    await pickOption(user, screen.getByLabelText('Fuente de datos'), 'otra');
    await pickOption(user, screen.getByLabelText('Revisión base'), 'empty');
    expect(onRun).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Recalcular' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
  });
});

describe('F22 · previsualización del plan', () => {
  it('pinta el plan tal cual, con las no traducibles y su motivo', () => {
    render(<SimulationTab {...props()} />);

    const excluded = screen.getByRole('table', { name: 'Excluidas y motivos' });
    expect(within(excluded).getByText('blk-domain')).toBeInTheDocument();
    expect(within(excluded).getByText('not_translatable')).toBeInTheDocument();
    expect(
      within(excluded).getByText('exige SNI: el adaptador no traduce nombres de dominio'),
    ).toBeInTheDocument();
    expect(within(excluded).getByText('blk-off')).toBeInTheDocument();
    expect(within(excluded).getByText('regla deshabilitada en el borrador')).toBeInTheDocument();
    // El instalable va con su orden y su mecanismo en la tabla de traducibilidad.
    expect(screen.getByRole('table', { name: 'Instalables (orden previsto)' })).toBeInTheDocument();
  });

  it('sin reglas instalables lo dice con esas palabras', () => {
    const empty: Simulation = {
      ...SIMULATION,
      plan: {
        ...SIMULATION.plan!,
        rules: [SIMULATION.plan!.rules[1]!],
        installOrder: [],
      },
    };
    render(<SimulationTab {...props({ simulation: empty })} />);

    expect(screen.getByText('Ninguna regla instalable')).toBeInTheDocument();
  });

  it('la tabla de traducibilidad se despliega con el anclaje del tutorial', () => {
    render(<SimulationTab {...props()} />);

    expect(document.querySelector('[data-tour-id="sim-plan-table"]')).not.toBeNull();
    expect(document.querySelector('[data-tour-id="sim-impact-panel"]')).not.toBeNull();
    expect(document.querySelector('[data-tour-id="sim-plan-panel"]')).not.toBeNull();
  });

  it('el plan no se calcula en TS: sin plan del motor no hay tabla', () => {
    render(<SimulationTab {...props({ simulation: { ...SIMULATION, plan: null } })} />);

    expect(screen.getByText('El plan no se pudo calcular para esta revisión.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Instalables (orden previsto)' })).toBeNull();
  });
});

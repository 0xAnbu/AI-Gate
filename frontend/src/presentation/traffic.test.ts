import { describe, expect, it } from 'vitest';

import type { Decision } from '../api/decisions';
import {
  clampPage,
  classThreshold,
  COLUMNS,
  endpoint,
  facetOptions,
  facetValues,
  filterDecisions,
  mlProbability,
  observedInterval,
  observedName,
  pageCount,
  pageSlice,
  PAGE_SIZE,
  pruneSelection,
  replayPosition,
  speedOf,
  SPEEDS,
  when,
} from './traffic';

/**
 * Semántica de los filtros, las facetas, la paginación y el reloj del replay.
 *
 * La autoridad es el baseline inmutable (`dashboard.services` y `dashboard.traffic`): estas
 * pruebas fijan una a una las reglas que se ejecutan también contra el código real del baseline en
 * `.aigate-evidence/T07/baseline_compare.py`.
 */

/** Una decisión mínima con la forma que publica el motor, para variar una dimensión cada vez. */
function decision(overrides: {
  eventId?: string;
  ts?: number | null;
  scope?: Partial<Decision['scope']>;
  observed?: Partial<Decision['observed']>;
  flow?: Partial<Decision['flow']>;
  action?: string;
  ruleId?: string | null;
  ml?: Partial<Decision['ml']>;
  mlProbability?: Partial<Decision['mlProbability']>;
}): Decision {
  return {
    eventId: overrides.eventId ?? 'evt-1',
    origin: { kind: 'synthetic', source: 'fixtures/policy/events-lab-e7.json', historical: true },
    ts: overrides.ts === undefined ? 1767225600 : overrides.ts,
    flow: {
      origHost: '10.203.7.2',
      origPort: 41000,
      respHost: '10.203.7.1',
      respPort: 18080,
      proto: 'tcp',
      direction: 'outbound',
      sessionId: null,
      flowIndex: null,
      uid: null,
      ...overrides.flow,
    },
    observed: {
      sni: null,
      httpHost: 'fixture',
      domain: 'fixture',
      domainConflict: false,
      service: ['http'],
      category: 'TOOL_LOCAL',
      ...overrides.observed,
    },
    scope: {
      agent: 'lab-agent',
      provenance: 'historical',
      evidence: 'FIXTURE: agente de laboratorio',
      creditsCurrentMembership: false,
      ...overrides.scope,
    },
    ml: {
      status: 'disabled',
      reason: 'clasificación ML no solicitada',
      score: null,
      predictedClass: null,
      modelThreshold: null,
      modelVersion: null,
      ...overrides.ml,
    },
    mlProbability: {
      probability: null,
      state: 'no_features',
      reason: 'sin puntuación para este evento',
      ...overrides.mlProbability,
    },
    revision: 'r0002',
    action: overrides.action ?? 'ALLOW',
    basis: 'default',
    ruleId: overrides.ruleId === undefined ? null : overrides.ruleId,
    reason: 'sin regla coincidente',
    wouldBe: null,
    overridden: [],
    missingEvidence: [],
    enforcement: {
      state: 'not_applied',
      networkEffect: false,
      translatable: false,
      meaning: 'sin traducción fiel al filtro de red',
      impediments: ['el motor de políticas no aplica cambios de red'],
    },
    trace: [],
  };
}

const ALL_OPTIONS = {
  scope: ['lab-agent (historical)', 'lab-child (historical)', 'sin agente (external)'],
  category: ['PROVIDER_API', 'TOOL_LOCAL', 'sin evidencia'],
  action: ['ALERT', 'ALLOW', 'BLOCK', 'REVIEW'],
  rule: ['por defecto', 'wl-demo-api'],
  protocol: ['sin dato', 'tcp', 'udp'],
  direction: ['internal', 'outbound'],
} as const;

const NO_SELECTION = { scope: [], category: [], action: [], rule: [], protocol: [], direction: [] };

const ids = (decisions: readonly Decision[]): string[] => decisions.map((item) => item.eventId);

describe('valor filtrable de una decisión (`services.facets`)', () => {
  it('compone el ámbito con su procedencia y conserva la evidencia ausente como valor', () => {
    const values = facetValues(
      decision({
        scope: { agent: null, provenance: 'external' },
        observed: { category: null },
        ruleId: null,
        flow: { proto: null, direction: null },
      }),
    );
    expect(values).toEqual({
      scope: 'sin agente (external)',
      category: 'sin evidencia',
      action: 'ALLOW',
      rule: 'por defecto',
      protocol: 'sin dato',
      direction: 'sin dato',
    });
  });
});

describe('filtrado por faceta (`services.filter_decisions`)', () => {
  const decisions = [
    decision({ eventId: 'a' }),
    decision({
      eventId: 'b',
      action: 'BLOCK',
      ruleId: 'blk-demo',
      flow: { proto: 'udp', direction: 'internal' },
      observed: { category: 'PROVIDER_API' },
    }),
    decision({ eventId: 'c', scope: { agent: 'lab-child' } }),
  ];

  it('sin selección no restringe nada: el total es el del motor', () => {
    expect(ids(filterDecisions(decisions, NO_SELECTION))).toEqual(['a', 'b', 'c']);
  });

  it('cada dimensión filtra por su valor exacto', () => {
    expect(ids(filterDecisions(decisions, { ...NO_SELECTION, action: ['BLOCK'] }))).toEqual(['b']);
    expect(
      ids(filterDecisions(decisions, { ...NO_SELECTION, category: ['PROVIDER_API'] })),
    ).toEqual(['b']);
    expect(ids(filterDecisions(decisions, { ...NO_SELECTION, rule: ['por defecto'] }))).toEqual([
      'a',
      'c',
    ]);
    expect(ids(filterDecisions(decisions, { ...NO_SELECTION, protocol: ['udp'] }))).toEqual(['b']);
    expect(ids(filterDecisions(decisions, { ...NO_SELECTION, direction: ['internal'] }))).toEqual([
      'b',
    ]);
    expect(
      ids(filterDecisions(decisions, { ...NO_SELECTION, scope: ['lab-child (historical)'] })),
    ).toEqual(['c']);
  });

  it('dentro de una dimensión es O: dos acciones devuelven las dos ramas', () => {
    expect(
      ids(filterDecisions(decisions, { ...NO_SELECTION, action: ['BLOCK', 'ALLOW'] })),
    ).toEqual(['a', 'b', 'c']);
  });

  it('entre dimensiones es Y: un valor de cada una tiene que coincidir a la vez', () => {
    expect(
      ids(
        filterDecisions(decisions, {
          ...NO_SELECTION,
          action: ['BLOCK'],
          protocol: ['tcp'],
        }),
      ),
    ).toEqual([]);
    expect(
      ids(filterDecisions(decisions, { ...NO_SELECTION, action: ['BLOCK'], protocol: ['udp'] })),
    ).toEqual(['b']);
  });

  it('un valor que la fuente no tiene no devuelve nada: no se aproxima la coincidencia', () => {
    expect(ids(filterDecisions(decisions, { ...NO_SELECTION, action: ['REVIEW'] }))).toEqual([]);
  });

  it('no reinterpreta decisiones: los eventos devueltos son los del motor, sin tocarlos', () => {
    const selected = filterDecisions(decisions, { ...NO_SELECTION, action: ['BLOCK'] });
    expect(selected[0]).toBe(decisions[1]);
  });
});

describe('filtro de intervalo temporal', () => {
  const decisions = [
    decision({ eventId: 'a', ts: 1767225600 }),
    decision({ eventId: 'b', ts: 1767225602 }),
    decision({ eventId: 'c', ts: 1767225605 }),
    decision({ eventId: 'd', ts: null }),
  ];

  it('el intervalo completo no filtra nada salvo los eventos sin instante', () => {
    expect(ids(filterDecisions(decisions, NO_SELECTION, [1767225600, 1767225605]))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('los extremos son inclusivos, como la comparación del baseline', () => {
    expect(ids(filterDecisions(decisions, NO_SELECTION, [1767225602, 1767225605]))).toEqual([
      'b',
      'c',
    ]);
  });

  it('un evento sin `ts` queda fuera del intervalo: no se le inventa un momento', () => {
    const wide = filterDecisions(decisions, NO_SELECTION, [0, Number.MAX_SAFE_INTEGER]);
    expect(ids(wide)).toEqual(['a', 'b', 'c']);
  });

  it('el intervalo se combina con las facetas con Y', () => {
    expect(
      ids(
        filterDecisions(
          decisions,
          { ...NO_SELECTION, action: ['BLOCK'] },
          [1767225600, 1767225605],
        ),
      ),
    ).toEqual([]);
  });
});

describe('intervalo observado de la fuente (`loaded.interval`)', () => {
  it('sin eventos con instante no hay intervalo, y sin intervalo no hay control temporal', () => {
    expect(observedInterval([decision({ ts: null })])).toBeNull();
    expect(observedInterval([])).toBeNull();
  });

  it('toma el primer y el último instante, en segundos', () => {
    expect(
      observedInterval([
        decision({ eventId: 'a', ts: 1767225603 }),
        decision({ eventId: 'b', ts: 1767225600 }),
        decision({ eventId: 'c', ts: 1767225608 }),
        decision({ eventId: 'd', ts: null }),
      ]),
    ).toEqual([1767225600, 1767225608]);
  });

  it('un solo instante deja un intervalo nulo y el control no se ofrece', () => {
    const only = observedInterval([decision({ ts: 1767225600 })]);
    expect(only).toEqual([1767225600, 1767225600]);
    expect(only !== null && only[1] > only[0]).toBe(false);
  });
});

describe('facetas: las opciones las publica el motor (`services.facet_options`)', () => {
  it('se presentan tal cual, sin deducirlas de las decisiones', () => {
    const served = { ...ALL_OPTIONS, protocol: ['icmp'] };
    expect(facetOptions(served)).toEqual(served);
    // El motor puede publicar un valor que ninguna decisión de esta página usa; se ofrece igual.
    expect(facetOptions(served).protocol).toEqual(['icmp']);
  });

  it('una dimensión que el motor no publicó queda vacía: no se adivina', () => {
    expect(facetOptions({ scope: ['lab-agent (historical)'] })).toEqual({
      scope: ['lab-agent (historical)'],
      category: [],
      action: [],
      rule: [],
      protocol: [],
      direction: [],
    });
  });

  it('conserva el orden que publicó el motor, sin reordenarlo aquí', () => {
    // El orden lo fija el servidor (`sorted` en `facet_options`); el cliente no lo reinterpreta.
    expect(facetOptions({ ...ALL_OPTIONS, protocol: ['udp', 'tcp'] }).protocol).toEqual([
      'udp',
      'tcp',
    ]);
  });
});

describe('descarte de valores que la fuente ya no ofrece (`traffic._filters`)', () => {
  it('quita solo los valores ausentes y conserva el resto de la selección', () => {
    const pruned = pruneSelection(
      { ...NO_SELECTION, action: ['BLOCK', 'REVIEW'], protocol: ['tcp'] },
      { ...ALL_OPTIONS, action: ['ALLOW', 'BLOCK'], protocol: ['tcp', 'udp'] },
    );
    expect(pruned.action).toEqual(['BLOCK']);
    expect(pruned.protocol).toEqual(['tcp']);
  });

  it('sin nada que descartar devuelve el mismo objeto (no repinta)', () => {
    const selection = { ...NO_SELECTION, action: ['ALLOW'] };
    expect(pruneSelection(selection, ALL_OPTIONS)).toBe(selection);
    expect(pruneSelection(NO_SELECTION, ALL_OPTIONS)).toBe(NO_SELECTION);
  });
});

describe('paginación de 25 en 25 (`PAGE_SIZE`)', () => {
  const events = Array.from({ length: 30 }, (_, index) =>
    decision({ eventId: `e${String(index).padStart(2, '0')}`, ts: 1767225600 + index }),
  );

  it('el tamaño de página es el del baseline', () => {
    expect(PAGE_SIZE).toBe(25);
  });

  it('cero eventos es una página vacía, no cero páginas', () => {
    expect(pageCount(0)).toBe(1);
    expect(pageSlice([], 1)).toEqual([]);
  });

  it('una sola página cuando todo cabe: no hay paginador que girar', () => {
    expect(pageCount(25)).toBe(1);
    expect(pageSlice(events.slice(0, 25), 1)).toHaveLength(25);
  });

  it('30 eventos ocupan dos páginas: 25 y 5, sin repetir ni perder ninguno', () => {
    expect(pageCount(30)).toBe(2);
    const first = pageSlice(events, 1).map((item) => item.eventId);
    const second = pageSlice(events, 2).map((item) => item.eventId);
    expect(first).toHaveLength(25);
    expect(second).toEqual(['e25', 'e26', 'e27', 'e28', 'e29']);
    expect([...first, ...second]).toEqual(events.map((item) => item.eventId));
  });

  it('una página fuera de rango se recorta al rango real, como el baseline', () => {
    expect(clampPage(0, 2)).toBe(1);
    expect(clampPage(9, 2)).toBe(2);
    expect(pageSlice(events, 9).map((item) => item.eventId)).toEqual([
      'e25',
      'e26',
      'e27',
      'e28',
      'e29',
    ]);
    expect(pageCount(0)).toBe(1);
    expect(clampPage(1, 1)).toBe(1);
  });

  it('el total del pie es el filtrado y la página conserva el orden del motor', () => {
    const filtered = events.slice(10);
    expect(pageCount(filtered.length)).toBe(1);
    expect(pageSlice(filtered, 1).map((item) => item.eventId)).toEqual(
      filtered.map((item) => item.eventId),
    );
  });
});

describe('reloj del replay (`services.replay_position`)', () => {
  it('con el reloj parado la posición es el desplazamiento acumulado', () => {
    expect(replayPosition(null, 12.5, 20, 99_999)).toBe(12.5);
  });

  it('con el reloj en marcha avanza con el tiempo monótono y la velocidad', () => {
    expect(replayPosition(1000, 0, 1, 4000)).toBe(3);
    expect(replayPosition(1000, 0, 5, 4000)).toBe(15);
    expect(replayPosition(1000, 2, 20, 3500)).toBe(52);
  });

  it('un instante anterior al arranque no retrocede el reloj', () => {
    expect(replayPosition(1000, 4, 5, 900)).toBe(4);
  });

  it('las cuatro velocidades del baseline son las del control', () => {
    expect(Object.keys(SPEEDS)).toEqual(['1×', '5×', '20×', '100×']);
    expect(speedOf('5×')).toBe(5);
    expect(speedOf('100×')).toBe(100);
    // Una etiqueta desconocida no acelera: no se inventa un multiplicador.
    expect(speedOf('nope')).toBe(5);
  });
});

describe('presentación de los datos del motor', () => {
  it('el momento se escribe en UTC, y sin instante se declara', () => {
    expect(when(1767225600)).toBe('2026-01-01 00:00:00');
    expect(when(null)).toBe('sin dato');
  });

  it('un extremo del flujo se compone host:puerto y ausente es nulo', () => {
    expect(endpoint('10.203.7.1', 18080)).toBe('10.203.7.1:18080');
    expect(endpoint('10.203.7.1', null)).toBe('10.203.7.1');
    expect(endpoint(null, 18080)).toBeNull();
  });

  it('clase y umbral van juntos o no van: nunca un cero falso', () => {
    expect(
      classThreshold(decision({ ml: { predictedClass: null, modelThreshold: 0.5 } })),
    ).toBeNull();
    expect(
      classThreshold(decision({ ml: { predictedClass: 1, modelThreshold: null } })),
    ).toBeNull();
    expect(classThreshold(decision({ ml: { predictedClass: 1, modelThreshold: 0.51234 } }))).toBe(
      '1 / 0.512',
    );
  });

  it('un nombre discrepante se declara y un dominio ausente no se inventa', () => {
    expect(observedName(decision({ observed: { domainConflict: true } }))).toEqual({
      text: 'SNI≠Host',
      conflict: true,
    });
    expect(observedName(decision({ observed: { domain: null } }))).toEqual({
      text: null,
      conflict: false,
    });
  });
});

describe('columna «Prob. IA (ML)»', () => {
  it('es la décima columna de la tabla de eventos', () => {
    expect(COLUMNS[9]).toBe('Prob. IA (ML)');
  });

  it('con número pinta dos decimales y el significado fijo de la estimación', () => {
    expect(
      mlProbability(decision({ mlProbability: { probability: 0.8712, state: 'ok' } })),
    ).toEqual({
      text: '0.87',
      title:
        'Estimación estadística no calibrada de que el flujo presenta características propias de un agente de IA. Random Forest',
      absent: false,
    });
  });

  it('sin número pinta N/D con el motivo que publicó el motor', () => {
    for (const state of ['absent', 'incompatible', 'no_features', 'invalid_input', 'disabled']) {
      const probability = mlProbability(
        decision({ mlProbability: { probability: null, state, reason: `motivo de ${state}` } }),
      );
      expect(probability).toEqual({
        text: 'N/D',
        title: `Sin puntuación: motivo de ${state}`,
        absent: true,
      });
    }
  });

  it('un «ok» sin número tampoco se convierte en una medición', () => {
    expect(
      mlProbability(decision({ mlProbability: { probability: null, state: 'ok', reason: '' } })),
    ).toEqual({ text: 'N/D', title: 'Sin puntuación', absent: true });
  });
});

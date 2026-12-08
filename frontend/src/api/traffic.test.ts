import { describe, expect, it } from 'vitest';

import { summariseMonitor } from './traffic';

describe('resumen de MONITOR', () => {
  it('lee las cifras que el contrato publica sin esquema', () => {
    // `events`, `actions` y `revision` son propiedades adicionales de `MonitorOut`: el motor las
    // publica y el contrato no las tipa, así que se leen aquí, en la frontera.
    const summary = summariseMonitor({
      decisions: [{}, {}, {}],
      events: 6,
      actions: { ALLOW: 4, BLOCK: 1, REVIEW: 1 },
      revision: 'r0002',
    });
    expect(summary).toEqual({
      events: 6,
      actions: { ALLOW: 4, BLOCK: 1, REVIEW: 1 },
      revision: 'r0002',
      decisions: 3,
    });
  });

  it('cae al recuento de decisiones cuando el motor no publica `events`', () => {
    const summary = summariseMonitor({ decisions: [{}, {}] });
    expect(summary.events).toBe(2);
    expect(summary.actions).toEqual({});
    expect(summary.revision).toBeNull();
  });

  it('descarta recuentos que no son números y revisiones que no son texto', () => {
    const summary = summariseMonitor({
      decisions: [],
      events: 'muchos',
      actions: { ALLOW: 2, BLOCK: 'uno' },
      revision: 7,
    });
    expect(summary.events).toBe(0);
    expect(summary.actions).toEqual({ ALLOW: 2 });
    expect(summary.revision).toBeNull();
  });
});

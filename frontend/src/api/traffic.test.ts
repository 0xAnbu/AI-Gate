import { describe, expect, it } from 'vitest';

import { categoryCounts, monitorResultOf, type MonitorResult } from './traffic';

const DECISION = {
  event_id: 'lab-agent-18080-a',
  origin: { kind: 'synthetic', source: 'fixtures/policy/events-lab-e7.json', historical: true },
  ts: 1767225600,
  flow: {
    orig_h: '10.203.7.2',
    orig_p: 41000,
    resp_h: '10.203.7.1',
    resp_p: 18080,
    proto: 'tcp',
    direction: 'outbound',
    session_id: null,
    flow_index: null,
    uid: null,
  },
  observed: {
    sni: null,
    http_host: 'fixture',
    domain: 'fixture',
    domain_conflict: false,
    service: ['http'],
    category: 'TOOL_LOCAL',
  },
  scope: {
    agent: 'lab-agent',
    provenance: 'historical',
    evidence: 'FIXTURE: agente de laboratorio',
    credits_current_membership: false,
  },
  ml: {
    status: 'disabled',
    reason: 'clasificación ML no solicitada',
    score: null,
    predicted_class: null,
    model_threshold: null,
    model_version: null,
  },
  revision: 'r0002',
  action: 'ALLOW',
  basis: 'default',
  rule_id: null,
  reason: 'sin regla coincidente: política por defecto ALLOW con registro',
  would_be: null,
  overridden: [],
  missing_evidence: [],
  trace: [{ rule_id: 'wl-demo-api', kind: 'whitelist', action: 'ALLOW', result: 'no_match' }],
  enforcement: {
    state: 'not_applied',
    network_effect: false,
    translatable: false,
    meaning: 'sin traducción fiel al filtro de red',
    impediments: ['sin regla ganadora: nada que aplicar'],
  },
};

describe('lectura de MONITOR', () => {
  it('lee las cifras que el contrato publica sin esquema y la identidad del cálculo', () => {
    const result = monitorResultOf({
      key: { source: '41224daff84051db', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
      decisions: [DECISION, DECISION],
      counts: { TOOL_LOCAL: 2 },
      events: 6,
      actions: { ALLOW: 6 },
      revision: 'r0002',
      unit: 'eventos (flujos completados)',
      mode: 'MONITOR',
      effective_state: 'not_applied',
      ml: { states: { disabled: 6 }, reasons: [] },
      notes: [],
      provenance: null,
      session: null,
    } as never);

    expect(result.sourceFingerprint).toBe('41224daff84051db');
    expect(result.ref).toEqual({ ref: 'r0002', digest: 'd61cd88c652bd1a4' });
    expect(result.revisions).toEqual({
      revision: 'r0002',
      events: 6,
      unit: 'eventos (flujos completados)',
      mode: 'MONITOR',
      effectiveState: 'not_applied',
      notes: [],
    });
    expect(result.actions).toEqual({ ALLOW: 6 });
    expect(result.ml.states).toEqual({ disabled: 6 });
    expect(result.decisions).toHaveLength(2);
    expect(result.rejected).toBe(0);
  });

  it('cuenta como descartado un evento sin identidad mínima en vez de inventarlo', () => {
    const result = monitorResultOf({ decisions: [{}, { event_id: 'x' }] } as never);
    expect(result.decisions).toEqual([]);
    expect(result.rejected).toBe(2);
    // Sin `events` publicado, el total cae al recuento de decisiones legibles.
    expect(result.revisions.events).toBe(0);
  });

  it('no interpreta un estado de ejecución ni una cifra que no sean del tipo esperado', () => {
    const result = monitorResultOf({
      decisions: [],
      events: 'muchos',
      actions: { ALLOW: 2, BLOCK: 'uno' },
      revision: 7,
    } as never);
    expect(result.actions).toEqual({ ALLOW: 2 });
    expect(result.revisions.revision).toBeNull();
    expect(result.revisions.events).toBe(0);
  });
});

describe('tipos de una decisión', () => {
  it('conserva los huecos de evidencia como valores explícitos', () => {
    const result: MonitorResult = monitorResultOf({ decisions: [DECISION] } as never);
    const decision = result.decisions[0];
    expect(decision?.ruleId).toBeNull();
    expect(decision?.ml.score).toBeNull();
    expect(decision?.observed.domain).toBe('fixture');
    expect(decision?.enforcement.impediments).toEqual(['sin regla ganadora: nada que aplicar']);
    expect(decision?.trace).toHaveLength(1);
  });
});

describe('recuento por categoría', () => {
  it('ordena de mayor a menor y respeta el orden de aparición en los empates', () => {
    const decisions = monitorResultOf({
      decisions: [
        DECISION,
        {
          ...DECISION,
          event_id: 'b',
          observed: { ...DECISION.observed, category: 'PROVIDER_API' },
        },
        { ...DECISION, event_id: 'c', observed: { ...DECISION.observed, category: 'TOOL_LOCAL' } },
        {
          ...DECISION,
          event_id: 'd',
          observed: { ...DECISION.observed, category: 'PROVIDER_API' },
        },
      ],
    } as never).decisions;
    expect(categoryCounts(decisions)).toEqual({ PROVIDER_API: 2, TOOL_LOCAL: 2 });
  });

  it('nombra la ausencia de categoría en vez de descartarla', () => {
    const decisions = monitorResultOf({
      decisions: [{ ...DECISION, observed: { ...DECISION.observed, category: null } }],
    } as never).decisions;
    expect(categoryCounts(decisions)).toEqual({ 'sin evidencia': 1 });
  });
});

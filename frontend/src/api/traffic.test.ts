import { describe, expect, it, vi } from 'vitest';

import { fetchEvidence, monitorResultOf, runMonitor, type MonitorResult } from './traffic';

/** Respuesta mínima del contrato para una lectura sin sesión (GET). */
function stubJson(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    })),
  );
}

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

describe('probabilidad informativa del clasificador', () => {
  it('lee el número y el motivo de cada fila, y el resumen de la respuesta', () => {
    const result = monitorResultOf({
      decisions: [
        {
          ...DECISION,
          ml_probability: { probability: 0.8712, state: 'ok', reason: '' },
        },
      ],
      ml_probability: {
        model: 'models/flow-classifier',
        states: { ok: 1 },
        reasons: [],
        model_versions: ['flow-classifier-5'],
      },
    } as never);
    expect(result.decisions[0]?.mlProbability).toEqual({
      probability: 0.8712,
      state: 'ok',
      reason: '',
    });
    expect(result.mlProbability).toEqual({
      model: 'models/flow-classifier',
      states: { ok: 1 },
      reasons: [],
      modelVersions: ['flow-classifier-5'],
    });
  });

  it('una fila sin probabilidad publicada se declara sin puntuación, no en cero', () => {
    const result = monitorResultOf({ decisions: [DECISION] } as never);
    expect(result.decisions[0]?.mlProbability).toEqual({
      probability: null,
      state: 'no_features',
      reason: 'sin puntuación para este evento',
    });
    // Sin resumen en la respuesta no se inventa: la vista mantiene su respaldo.
    expect(result.mlProbability).toBeNull();
  });

  it('MONITOR ya no pide el conmutador del modelo: la probabilidad la pone el servidor', async () => {
    stubJson({ decisions: [] });
    await runMonitor({ sourceId: 'fixture:events-lab-e7.json', ref: 'head', manifestAgent: true });
    // La última petición es la de MONITOR: la primera puede ser la sesión con su testigo CSRF.
    const call = vi.mocked(fetch).mock.calls.at(-1);
    expect(String(call?.[0])).toContain('/traffic/monitor');
    const body = JSON.parse(String((call?.[1] as RequestInit | undefined)?.body)) as unknown;
    expect(body).toEqual({
      source_id: 'fixture:events-lab-e7.json',
      ref: 'head',
      manifest_agent: true,
    });
  });
});

describe('agregados que publica el motor', () => {
  it('lee los recuentos por categoría con el orden del servidor, sin recalcularlos', () => {
    const result = monitorResultOf({
      decisions: [
        DECISION,
        {
          ...DECISION,
          event_id: 'b',
          observed: { ...DECISION.observed, category: 'PROVIDER_API' },
        },
      ],
      counts: { PROVIDER_API: 2, TOOL_LOCAL: 1 },
    } as never);
    // El orden de `Counter.most_common()` llega en el objeto: la consola lo conserva.
    expect(Object.entries(result.categories)).toEqual([
      ['PROVIDER_API', 2],
      ['TOOL_LOCAL', 1],
    ]);
    // Un recuento que el motor no publicó no se estima desde las decisiones.
    expect(result.categories).not.toHaveProperty('sin evidencia');
  });

  it('publica las opciones de faceta servidas y descarta lo que no son listas', () => {
    const result = monitorResultOf({
      decisions: [DECISION],
      facets: { protocol: ['tcp', 'udp'], scope: ['lab-agent (historical)'], roto: 'no-es-lista' },
    } as never);
    expect(result.facets).toEqual({
      protocol: ['tcp', 'udp'],
      scope: ['lab-agent (historical)'],
    });
  });

  it('declara la procedencia de la fuente con su sesión, o su ausencia', () => {
    const conProcedencia = monitorResultOf({
      decisions: [DECISION],
      provenance: { kind: 'LAB_DEMO', session_id: '20261208T181446Z-demo' },
    } as never);
    expect(conProcedencia.provenance).toEqual({
      kind: 'LAB_DEMO',
      session: '20261208T181446Z-demo',
    });
    const sinSesion = monitorResultOf({
      decisions: [DECISION],
      provenance: { kind: 'FIXTURE' },
    } as never);
    expect(sinSesion.provenance).toEqual({ kind: 'FIXTURE', session: null });
    expect(monitorResultOf({ decisions: [DECISION] } as never).provenance).toBeNull();
  });
});

describe('evidencia de un evento', () => {
  it('pide las distinciones del evento con la selección y la huella vistas', async () => {
    stubJson({
      key: { source: '41224daff84051db', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
      event_id: 'lab-agent-18080-a',
      classes: [
        {
          class: 'Contexto de agente (histórico)',
          basis: 'perímetro registrado en el manifiesto; no acredita pertenencia actual',
        },
        { class: '', basis: 'distinción sin clase: no se puede pintar' },
      ],
      provenance: null,
    });
    const evidence = await fetchEvidence(
      { sourceId: 'fixture:events-lab-e7.json', ref: 'head', manifestAgent: true },
      'lab-agent-18080-a',
      { sourceFingerprint: '41224daff84051db', refDigest: 'd61cd88c652bd1a4' },
    );

    expect(evidence.classes).toEqual([
      {
        className: 'Contexto de agente (histórico)',
        basis: 'perímetro registrado en el manifiesto; no acredita pertenencia actual',
      },
    ]);
    const [call] = vi.mocked(fetch).mock.calls;
    const url = String(call?.[0]);
    expect(url).toContain('/api/v1/traffic/evidence?');
    expect(url).toContain('event_id=lab-agent-18080-a');
    expect(url).toContain('source_id=fixture%3Aevents-lab-e7.json');
    expect(url).toContain('ref_digest=d61cd88c652bd1a4');
    expect(url).toContain('source_fingerprint=41224daff84051db');
  });

  it('un fallo del contrato conserva su código estable', async () => {
    stubJson({ error: { code: 'stale', message: 'El cálculo previo no corresponde.' } }, 409);
    await expect(
      fetchEvidence(
        {
          sourceId: 'fixture:events-lab-e7.json',
          ref: 'head',
          manifestAgent: true,
        },
        'lab-agent-18080-a',
      ),
    ).rejects.toMatchObject({ code: 'stale', status: 409 });
  });
});

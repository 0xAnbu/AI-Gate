/**
 * Simulación del contrato de fuentes, tráfico y simulación.
 *
 * La fuente se identifica por el `id` que publica `GET /sources`: un
 * identificador desconocido responde `404 source_unavailable`, nunca una ruta
 * del sistema. Las decisiones son estructuras del motor, así que aquí se
 * reproducen con sus campos tal como los publica (`event_id`, `flow`,
 * `observed`, `action`, `basis`, `rule_id`, `enforcement`).
 */

import { asText, isRecord } from './json';
import { draftPlan } from './rules';
import {
  digestOf,
  mockState,
  MockContractError,
  nowIso,
  refIdentity,
  type SourceDto,
} from './state';

/** Tope y sufijos que declara el backend para `POST /sources/upload`. */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_SUFFIXES = ['.json', '.jsonl', '.yaml', '.yml'];

const ENGINE_NOTE = 'E6 no aplica cambios de red: estado efectivo sin aplicar';

interface DecisionSeed {
  id: string;
  ts: number;
  origin: string;
  origH: string;
  origP: number;
  respH: string;
  respP: number;
  category: string;
  action: string;
  basis: string;
  ruleId: string | null;
  ruleKind: string | null;
  reason: string;
  provenance: string;
  mlStatus: string;
  missing: string[];
}

const DECISION_SEEDS: DecisionSeed[] = [
  {
    id: 'e6-0001',
    ts: 1736674200.125,
    origin: 'capture:zeek-2026-01-12',
    origH: '10.203.7.2',
    origP: 51422,
    respH: '160.79.104.10',
    respP: 443,
    category: 'PROVIDER_API',
    action: 'ALLOW',
    basis: 'rule',
    ruleId: 'r-proveedor-allow',
    ruleKind: 'whitelist',
    reason: 'whitelist r-proveedor-allow: tráfico del agente hacia el proveedor declarado',
    provenance: 'historical',
    mlStatus: 'ok',
    missing: [],
  },
  {
    id: 'e6-0002',
    ts: 1736674203.5,
    origin: 'capture:zeek-2026-01-12',
    origH: '10.203.7.2',
    origP: 51423,
    respH: '169.254.169.254',
    respP: 80,
    category: 'UNKNOWN',
    action: 'BLOCK',
    basis: 'rule',
    ruleId: 'r-metadata-block',
    ruleKind: 'deterministic',
    reason: 'deterministic r-metadata-block: metadatos del proveedor de nube',
    provenance: 'historical',
    mlStatus: 'ok',
    missing: [],
  },
  {
    id: 'e6-0003',
    ts: 1736674209.75,
    origin: 'capture:zeek-2026-01-12',
    origH: '10.203.7.2',
    origP: 51424,
    respH: '203.0.113.45',
    respP: 8443,
    category: 'UNKNOWN',
    action: 'REVIEW',
    basis: 'missing_evidence',
    ruleId: 'r-comportamiento-review',
    ruleKind: 'ml',
    reason:
      'falta categoria_sin_evidencia para decidir si r-comportamiento-review (REVIEW) aplica; sin esa regla sería ALLOW',
    provenance: 'historical',
    mlStatus: 'disabled',
    missing: ['categoria_sin_evidencia'],
  },
  {
    id: 'e6-0004',
    ts: 1736674214.0,
    origin: 'capture:zeek-2026-01-12',
    origH: '10.203.7.2',
    origP: 51425,
    respH: '10.203.7.9',
    respP: 5432,
    category: 'SAAS_GENERAL',
    action: 'ALLOW',
    basis: 'default',
    ruleId: null,
    ruleKind: null,
    reason: 'sin regla aplicable: ALLOW por defecto',
    provenance: 'historical',
    mlStatus: 'ok',
    missing: [],
  },
];

function decisionsFor(source: SourceDto): Record<string, unknown>[] {
  return DECISION_SEEDS.map((seed) => decisionOf(seed, source));
}

function decisionOf(seed: DecisionSeed, source: SourceDto): Record<string, unknown> {
  const state = mockState();
  return {
    event_id: seed.id,
    ts: seed.ts,
    origin: { kind: source.kind, source: source.label },
    flow: {
      orig_h: seed.origH,
      orig_p: seed.origP,
      resp_h: seed.respH,
      resp_p: seed.respP,
      proto: 'tcp',
      direction: 'outbound',
    },
    observed: {
      category: seed.category,
      basis: 'provenance-rules-v1 (nombre o IP observados)',
    },
    scope: {
      agent: 'claude-code',
      provenance: seed.provenance,
      evidence: 'perímetro registrado en el manifiesto del agente',
    },
    ml: {
      status: 'ok',
      predicted_class: 0,
      score: 0.12,
      model_version: 'e5-2026-01',
      reason: seed.mlStatus === 'ok' ? '' : 'modelo no aplicado a este evento',
    },
    revision: state.draft.head,
    action: seed.action,
    basis: seed.basis,
    rule_id: seed.ruleId,
    rule_kind: seed.ruleKind,
    reason: seed.reason,
    would_be:
      seed.basis === 'missing_evidence'
        ? { action: 'ALLOW', rule_id: null, basis: 'default' }
        : null,
    overridden: [],
    missing_evidence: seed.missing.map((field) => ({
      rule_id: seed.ruleId,
      action: seed.action,
      fields: [field],
      changes_action: true,
      requires_review: true,
    })),
    ml_rules_skipped: [],
    trace: [],
    enforcement: {
      state: 'NOT_APPLIED',
      network_effect: false,
      translatable: seed.action === 'BLOCK',
      meaning:
        seed.action === 'BLOCK'
          ? 'traducible al filtro de red, pendiente de acreditar el ámbito en vivo; no autoriza a aplicar'
          : 'sin traducción fiel al filtro de red',
      conditions: seed.action === 'BLOCK' ? { scope: 'agent:claude-code' } : null,
      impediments: [
        ENGINE_NOTE,
        'ámbito pendiente de acreditar en vivo (procedencia historical): E7 debe comprobar perímetro y pertenencia antes de aplicar',
        'evento histórico (capture): no se bloquea retroactivamente; la prueba exige conexiones nuevas',
      ],
    },
  };
}

function requireSource(sourceId: unknown): SourceDto {
  const id = asText(sourceId);
  const source = id === null
    ? undefined
    : mockState().sources.find((item) => item.id === id);
  if (source === undefined) {
    throw new MockContractError(
      404,
      'source_unavailable',
      'La fuente ya no está disponible. Recarga la lista.',
      { details: { source_id: id ?? '' } },
    );
  }
  return source;
}

/** `GET /sources`: solo las fuentes que el escenario publica. */
export function listSources(): SourceDto[] {
  return mockState().sources.map((source) => ({ ...source }));
}

/** `POST /sources/upload`: el formato y el tope los comprueba el servidor. */
export function uploadSource(filename: unknown, size: number): SourceDto {
  const name = asText(filename);
  if (name === null) {
    throw new MockContractError(422, 'validation_failed', 'Falta el nombre del fichero.');
  }
  const suffix = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!UPLOAD_SUFFIXES.includes(suffix)) {
    throw new MockContractError(
      422,
      'source_unavailable',
      `Formato no admitido: usa ${UPLOAD_SUFFIXES.join(', ')}.`,
      { details: { filename: name } },
    );
  }
  if (size > UPLOAD_MAX_BYTES) {
    throw new MockContractError(
      413,
      'validation_failed',
      'El fichero supera el tamaño admitido.',
      { details: { max_bytes: String(UPLOAD_MAX_BYTES) } },
    );
  }
  const source: SourceDto = {
    id: `upload:${name}`,
    kind: 'upload',
    label: name,
    detail: `${Math.max(1, Math.round(size / 120))} eventos · subido por el operador`,
  };
  const state = mockState();
  if (!state.sources.some((item) => item.id === source.id)) state.sources.push(source);
  return { ...source };
}

function countsOf(decisions: Record<string, unknown>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const decision of decisions) {
    const observed = isRecord(decision.observed) ? decision.observed : {};
    const category = asText(observed.category) ?? 'sin evidencia';
    counts[category] = (counts[category] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort((left, right) => right[1] - left[1]),
  );
}

function facetsOf(decisions: Record<string, unknown>[]): Record<string, string[]> {
  const values: Record<string, Set<string>> = {
    action: new Set(),
    category: new Set(),
    protocol: new Set(),
    direction: new Set(),
    scope: new Set(),
  };
  for (const decision of decisions) {
    const flow = isRecord(decision.flow) ? decision.flow : {};
    const observed = isRecord(decision.observed) ? decision.observed : {};
    const scope = isRecord(decision.scope) ? decision.scope : {};
    for (const [key, value] of [
      ['action', decision.action],
      ['category', observed.category],
      ['protocol', flow.proto],
      ['direction', flow.direction],
      ['scope', scope.provenance],
    ] as const) {
      const text = asText(value);
      if (text !== null) values[key]?.add(text);
    }
  }
  return Object.fromEntries(
    Object.entries(values).map(([key, set]) => [key, [...set].sort()]),
  );
}

/** `POST /traffic/monitor`: MONITOR de una fuente publicada, sin efectos de red. */
export function monitorTraffic(body: unknown): Record<string, unknown> {
  const payload = isRecord(body) ? body : {};
  const source = requireSource(payload.source_id);
  const ref = asText(payload.ref) ?? 'head';
  const decisions = decisionsFor(source);
  return {
    key: {
      source: digestOf(source),
      ref: refIdentity(ref),
    },
    mode: 'MONITOR',
    revision: ref,
    unit: 'event',
    events: decisions.length,
    actions: countsOfActions(decisions),
    sources: [`${source.kind}:${source.label}`],
    ml: { states: { ok: 3, disabled: 1 }, reasons: [], model_versions: ['e5-2026-01'] },
    effective_state: 'NOT_APPLIED',
    decisions,
    counts: countsOf(decisions),
    facets: facetsOf(decisions),
    notes: [
      'eventos históricos: la monitorización no acredita conectividad',
      'la fuente se leyó del almacén local del operador',
    ],
    provenance: { kind: source.kind, source: source.label, at: nowIso() },
    session: { source: source.id, scope: 'agent:claude-code' },
  };
}

function countsOfActions(decisions: Record<string, unknown>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const decision of decisions) {
    const action = asText(decision.action) ?? 'sin decisión';
    counts[action] = (counts[action] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort());
}

/** `GET /traffic/evidence`: evidencias de clasificación de un evento. */
export function evidenceOfDecision(sourceId: unknown, eventId: unknown): Record<string, unknown> {
  const source = requireSource(sourceId);
  const id = asText(eventId);
  const decision = DECISION_SEEDS.find((seed) => seed.id === id);
  if (decision === undefined) {
    throw new MockContractError(404, 'not_found', 'No existe ese evento en la fuente.', {
      details: { event_id: id ?? '' },
    });
  }
  const classes: Record<string, string>[] = [];
  if (decision.category === 'PROVIDER_API') {
    classes.push({
      class: 'Servicio de IA (destino)',
      basis: 'categoría PROVIDER_API por provenance-rules-v1 (nombre o IP observados)',
    });
  }
  if (decision.provenance === 'historical') {
    classes.push({
      class: 'Contexto de agente (histórico)',
      basis: 'perímetro registrado en el manifiesto; no acredita pertenencia actual',
    });
  }
  if (decision.missing.length > 0) {
    classes.push({
      class: 'Evidencia incompleta',
      basis: `falta ${decision.missing.join(', ')}: la decisión es REVIEW, no un bloqueo`,
    });
  }
  return {
    event_id: decision.id,
    classes,
    provenance: { kind: source.kind, source: source.label },
  };
}

/** `GET /traffic/replay`: posición y fotograma de reproducción. */
export function replayFrameOf(
  sourceId: unknown,
  offset: number,
  speed: number,
): Record<string, unknown> {
  const source = requireSource(sourceId);
  const decisions = decisionsFor(source);
  const timed = decisions.filter((decision) => typeof decision.ts === 'number');
  const start = Math.min(...timed.map((decision) => Number(decision.ts)));
  const end = Math.max(...timed.map((decision) => Number(decision.ts)));
  const position = Math.max(0, Math.min(end - start, offset * Math.max(speed, 0)));
  return {
    position,
    frame: {
      revealed: timed.filter((decision) => Number(decision.ts) - start <= position),
      duration: end - start,
      untimed: decisions.length - timed.length,
      start,
      done: position >= end - start,
    },
    visible: decisions,
  };
}

/**
 * `POST /simulation`: impacto del borrador frente a una base, su plan y su
 * validación. Sin fuente solo hay plan: una revisión puede ser válida sin datos.
 */
export function simulateDraft(body: unknown): Record<string, unknown> {
  const payload = isRecord(body) ? body : {};
  const useModel = payload.use_model !== false;
  const base = asText(payload.base) ?? 'head';
  const source = payload.source_id === null || payload.source_id === undefined
    ? null
    : requireSource(payload.source_id);
  const key = {
    source: source === null ? null : digestOf(source),
    base: refIdentity(base),
    candidate: refIdentity('draft'),
    model: useModel ? 'models/e5-2026-01' : null,
  };
  return {
    key,
    at: nowIso(),
    impact: source === null ? null : impactOf(),
    plan: draftPlan(),
    validation: { ref: 'draft', ok: true, errors: [], warnings: [] },
  };
}

function impactOf(): Record<string, unknown> {
  return {
    mode: 'SIMULATE',
    base: 'head',
    candidate: 'draft',
    unit: 'event',
    totals: { events: 4, action_changed: 1, explanation_changed: 1, unchanged: 2 },
    transitions: { 'ALLOW→BLOCK': 1 },
    responsible_rules: { 'r-metadata-block': 1 },
    examples: {
      action: [
        {
          event_id: 'e6-0002',
          change: 'action',
          flow: { resp_h: '169.254.169.254', resp_p: 80 },
          observed: { category: 'UNKNOWN' },
          scope: { agent: 'claude-code', provenance: 'historical' },
          before: { action: 'ALLOW', basis: 'default', rule_id: null, reason: 'ALLOW por defecto' },
          after: {
            action: 'BLOCK',
            basis: 'rule',
            rule_id: 'r-metadata-block',
            reason: 'deterministic r-metadata-block: metadatos del proveedor de nube',
          },
        },
      ],
      explanation: [
        {
          event_id: 'e6-0001',
          change: 'explanation',
          flow: { resp_h: '160.79.104.10', resp_p: 443 },
          observed: { category: 'PROVIDER_API' },
          scope: { agent: 'claude-code', provenance: 'historical' },
          before: {
            action: 'ALLOW',
            basis: 'default',
            rule_id: null,
            reason: 'ALLOW por defecto',
          },
          after: {
            action: 'ALLOW',
            basis: 'rule',
            rule_id: 'r-proveedor-allow',
            reason: 'whitelist r-proveedor-allow: proveedor declarado',
          },
        },
      ],
    },
    changes: [],
    limitations: [
      'eventos históricos: la simulación no prueba conectividad; E7 lo demostrará',
      'r-comportamiento-review: monitor_only: depende del clasificador y no se traduce al filtro',
    ],
    ml: { states: { ok: 3, disabled: 1 }, reasons: [], model_versions: ['e5-2026-01'] },
    effective_state: 'NOT_APPLIED',
  };
}

/**
 * Estado mutable del modo simulado.
 *
 * Un único almacén en memoria, sembrado desde el escenario activo, que las
 * mutaciones simulan con las mismas precondiciones que impone el contrato
 * (`expected_version`, `revision_conflict`, `stale`, `not_found`…). Vive fuera
 * del camino real: ningún módulo de producción lo importa.
 *
 * Todo lo que devuelve este almacén es un dato simulado y el indicador de la
 * interfaz lo dice sin ambigüedad. Aquí no hay ninguna garantía de seguridad que
 * imitar: solo la forma de las respuestas.
 */

import {
  DEFAULT_SCENARIO,
  SCENARIOS,
  type DraftDto,
  type OperationSeed,
  type RevisionDto,
  type RuleDto,
  type Scenario,
  type ScenarioName,
  type SourceDto,
} from './scenarios';

/** Error de contrato: el handler lo traduce a `{ error: { code, message, … } }`. */
export class MockContractError extends Error {
  readonly status: number;
  readonly fields: Record<string, string> | undefined;
  readonly details: Record<string, string> | undefined;

  constructor(
    status: number,
    readonly code: string,
    message: string,
    extra: { fields?: Record<string, string>; details?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'MockContractError';
    this.status = status;
    this.fields = extra.fields;
    this.details = extra.details;
  }
}

/** Token de concurrencia del estado efectivo (`current.token` del helper). */
export interface HelperToken {
  epoch: number;
  generation: number;
  revision: string | null;
  digest: string | null;
  plan: string | null;
}

export interface StatusRecord {
  at: string;
  identity: { ok: boolean; process: string | null; problem: string | null };
  response: Record<string, unknown> | null;
  error: string | null;
}

export interface ConfirmationDto {
  format: number;
  id: string;
  kind: string;
  agent: string;
  created_at: string;
  expires_at: string;
  state: 'open' | 'consumed' | 'invalidated';
  request: Record<string, unknown>;
  context: Record<string, unknown>;
  invalid_reasons: string[];
}

export interface OperationDto {
  id: string;
  kind: string;
  agent: string;
  created_at: string;
  state: string;
  request: Record<string, unknown>;
  context: Record<string, unknown>;
  attempts: { at: string; result: string }[];
  response: Record<string, unknown> | null;
  transport_error: string | null;
  resolved_at: string | null;
}

/** Evidencia registrada; el contrato no la tipa, viaja tal cual se registró. */
export type EvidenceDto = Record<string, unknown> & { id: string };

export interface MockState {
  scenario: ScenarioName;
  startedAt: number;
  draft: DraftDto;
  /** Fuentes publicadas (las del escenario más las subidas en esta sesión). */
  sources: SourceDto[];
  /** Revisiones publicadas, de la más reciente a la más antigua. */
  revisions: RevisionDto[];
  confirmations: Record<string, ConfirmationDto>;
  /** Journal de operaciones, de la más reciente a la más antigua. */
  operations: OperationDto[];
  evidences: EvidenceDto[];
  status: StatusRecord | null;
  token: HelperToken;
  counters: Record<string, number>;
  sequence: number;
}

export const AGENT_NAME = 'claude-code';
export const NAMESPACE_NAME = 'netns:aigate-agent';
export const HELPER_VERSION = '1.0.0';

/** Estados del journal que cuentan como resueltos (los copia el contrato). */
const RESOLVED: Record<string, true> = {
  success: true,
  already: true,
  rejected: true,
  failed: true,
  failed_restored: true,
  failed_unverified: true,
};

/** Estados del journal que siguen sin resolver. */
export const UNRESOLVED: Record<string, true> = {
  persisted: true,
  sending: true,
  unknown: true,
  not_delivered: true,
};

export const OUTCOME_LABELS: Record<string, string> = {
  success: 'Aplicación exitosa',
  already: 'Ya aplicada (sin transición)',
  rejected: 'Rechazada',
  failed: 'Fallida; el estado anterior se conserva',
  failed_restored: 'Fallida con restauración verificada',
  failed_unverified: 'Fallida sin restauración verificada',
  persisted: 'Pendiente de envío',
  sending: 'Envío interrumpido: resultado desconocido',
  unknown: 'Resultado desconocido',
  not_delivered: 'No entregada al helper',
};

export const KIND_LABELS: Record<string, string> = {
  apply: 'Aplicar revisión',
  rollback: 'Revertir aplicación',
  cleanup: 'Retirar filtro AIGate',
  rebind: 'Vincular namespace recreado',
};

/** Instante ISO 8601 en UTC, sin milisegundos (formato del contrato). */
export function nowIso(milliseconds: number = Date.now()): string {
  return new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Huella estable de una estructura: un FNV-1a de 32 bits con prefijo `sim:`.
 * No pretende ser un sha256; solo da una identidad reproducible al contenido
 * simulado, que es lo que la vista usa para detectar resultados obsoletos.
 */
export function digestOf(value: unknown): string {
  const text = JSON.stringify(value) ?? '';
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `sim:${hash.toString(16).padStart(8, '0')}`;
}

const KIND_LEVEL: Record<string, number> = {
  whitelist: 0,
  blacklist: 1,
  deterministic: 2,
  ml: 3,
};

/** Precedencia del dominio: nivel, prioridad, id. Estable de cara a la vista. */
export function sortRules(rules: RuleDto[]): RuleDto[] {
  return [...rules].sort((left, right) => {
    const level = (KIND_LEVEL[left.kind] ?? 9) - (KIND_LEVEL[right.kind] ?? 9);
    if (level !== 0) return level;
    if (left.priority !== right.priority) return left.priority - right.priority;
    return left.id.localeCompare(right.id);
  });
}

function seedOperation(seed: OperationSeed): OperationDto {
  return {
    id: seed.id,
    kind: seed.kind,
    agent: AGENT_NAME,
    created_at: seed.created_at,
    state: seed.state,
    request: { op: seed.kind, request_id: `e8-${seed.id}`, agent: AGENT_NAME },
    context: {},
    attempts: [{ at: seed.created_at, result: seed.result ?? 'sin respuesta' }],
    response: seed.result === null ? null : { ok: true, result: seed.result },
    transport_error: seed.error,
    resolved_at: RESOLVED[seed.state] === true ? seed.created_at : null,
  };
}

function seedToken(revisions: readonly RevisionDto[]): HelperToken {
  const applied = revisions.find((revision) => revision.applied);
  if (applied === undefined) {
    return { epoch: 1, generation: 0, revision: null, digest: null, plan: null };
  }
  return {
    epoch: 1,
    generation: 1,
    revision: applied.id,
    digest: applied.digest,
    plan: applied.plan_digest,
  };
}

function seed(scenario: Scenario): MockState {
  const revisions = scenario.revisions.map((revision) => ({
    ...revision,
    rules: revision.rules.map((rule) => ({ ...rule })),
  }));
  return {
    scenario: scenario.name,
    startedAt: Date.now(),
    draft: {
      base: scenario.draft.base,
      head: scenario.draft.head,
      version: scenario.draft.version,
      rules: sortRules(scenario.draft.rules.map((rule) => ({ ...rule }))),
    },
    revisions,
    sources: scenario.sources.map((source) => ({ ...source })),
    confirmations: {},
    operations: scenario.operations.map(seedOperation),
    evidences: [],
    status: null,
    token: seedToken(revisions),
    counters: { 'r-metadata-block': 12, 'r-proveedor-allow': 0 },
    sequence: revisions.length + 1,
  };
}

let current: MockState = seed(SCENARIOS[DEFAULT_SCENARIO]);

/** Estado vivo del modo simulado. */
export function mockState(): MockState {
  return current;
}

/** Escenario activo (datos de lectura inmutables). */
export function activeScenario(): Scenario {
  return SCENARIOS[current.scenario];
}

/** Vuelve al estado inicial del escenario: lo usan el arranque y las pruebas. */
export function resetMockState(name: ScenarioName = DEFAULT_SCENARIO): MockState {
  current = seed(SCENARIOS[name]);
  return current;
}

/** Vista de operación del journal, con las etiquetas que publica el backend. */
export function describeOperation(operation: OperationDto): Record<string, unknown> {
  const result = operation.response?.result;
  return {
    id: operation.id,
    kind: KIND_LABELS[operation.kind] ?? operation.kind,
    created_at: operation.created_at,
    state: operation.state,
    label: OUTCOME_LABELS[operation.state] ?? operation.state,
    resolved: RESOLVED[operation.state] === true,
    historical: operation.response?.replayed === true,
    result: typeof result === 'string' ? result : null,
    error: operation.transport_error,
    attempts: operation.attempts.length,
    request_id: String(operation.request.request_id ?? `e8-${operation.id}`),
    helper_op_id: null,
    revision: operation.context.revision ?? null,
  };
}

export function unresolvedOperations(): OperationDto[] {
  return current.operations.filter((operation) => UNRESOLVED[operation.state] === true);
}

export function isResolved(state: string): boolean {
  return RESOLVED[state] === true;
}

/** Identidad de una referencia del contrato (`draft`, `head` o `rNNNN`). */
export function refIdentity(ref: string): Record<string, unknown> {
  if (ref === 'draft') {
    return {
      ref: 'draft',
      version: current.draft.version,
      digest: digestOf(current.draft.rules),
    };
  }
  const label = ref === 'head' ? current.draft.head : ref;
  if (label === null) return { ref: 'empty', digest: null };
  const revision = current.revisions.find((item) => item.id === label);
  if (revision === undefined) return { ref: label, digest: null };
  return { ref: revision.id, digest: revision.digest };
}

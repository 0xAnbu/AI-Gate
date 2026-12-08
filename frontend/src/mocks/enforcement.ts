/**
 * Simulación del contrato de enforcement, journal y verificación.
 *
 * Respeta las reglas que la interfaz necesita poder mostrar: consultar devuelve
 * el último estado conocido, refrescar es un acto explícito (y puede invalidar
 * confirmaciones abiertas), una confirmación equivale a una única petición, una
 * confirmación caducada o invalidada responde `409 stale`, y la verificación
 * devuelve evidencia —nunca un «éxito»— con su veredicto declarado.
 */

import { isRecord } from './json';
import { tokenForRevision } from './rules';
import {
  activeScenario,
  AGENT_NAME,
  describeOperation,
  HELPER_VERSION,
  isResolved,
  mockState,
  MockContractError,
  NAMESPACE_NAME,
  nowIso,
  unresolvedOperations,
  type ConfirmationDto,
  type EvidenceDto,
  type HelperToken,
  type OperationDto,
  type StatusRecord,
} from './state';

const AGENT_PROCESS = 'pid:4242:start:1736592000';
const CONFIRMATION_TTL_MS = 15 * 60 * 1000;
const KINDS: Record<string, true> = {
  apply: true,
  rollback: true,
  cleanup: true,
  rebind: true,
};

function helperResponse(): Record<string, unknown> {
  const state = mockState();
  const token = state.token;
  const pending = unresolvedOperations()[0];
  return {
    ok: true,
    helper_version: HELPER_VERSION,
    agent_process: AGENT_PROCESS,
    namespace: {
      scope_id: NAMESPACE_NAME,
      not_host: true,
      host: 'host',
    },
    current: {
      effective:
        token.revision === null
          ? null
          : { revision: token.revision, digest: token.digest, plan: token.plan },
      token: { ...token },
      generation: token.generation,
      binding: { netns_id: NAMESPACE_NAME },
      pending: pending === undefined ? null : pending.id,
      history:
        token.revision === null
          ? []
          : [
              {
                revision: token.revision,
                digest: token.digest,
                at: '2026-01-12T09:16:20Z',
                request_id: 'e8-7a4c1e9b02d3f5a608c1',
              },
            ],
      recovery: null,
    },
    kernel_consistent: true,
    scope_verified: true,
    problems: [],
    counters: { ...state.counters },
  };
}

/** Registra una consulta al helper; el refresco avanza la generación efectiva. */
function recordStatus(advance: boolean): StatusRecord {
  const state = mockState();
  const scenario = activeScenario();
  if (advance) state.token.generation += 1;
  const record: StatusRecord = {
    at: nowIso(),
    identity: { ok: true, process: AGENT_PROCESS, problem: null },
    response: scenario.helper.available ? helperResponse() : null,
    error: scenario.helper.available ? null : `${scenario.helper.reason}: no se pudo consultar`,
  };
  state.status = record;
  return record;
}

/** `GET /enforcement/status` cuando el proceso aún no había consultado nada. */
function ensureStatusRecord(): StatusRecord {
  return mockState().status ?? recordStatus(false);
}

function correlationOf(record: StatusRecord): Record<string, unknown> {
  const state = mockState();
  if (record.response === null) {
    return { state: 'unknown', label: 'Desconocida: sin consulta al helper' };
  }
  if (state.token.revision === null) {
    return { state: 'none', label: 'Sin revisión de AIGate instalada' };
  }
  return {
    state: 'reconciled',
    label: 'Reconciliada con el almacén',
    epoch: state.token.epoch,
    generation: state.token.generation,
    namespace: NAMESPACE_NAME,
    agent: AGENT_NAME,
    effective: { revision: state.token.revision, digest: state.token.digest },
  };
}

function readinessChecks(record: StatusRecord): Record<string, unknown>[] {
  const scenario = activeScenario();
  const response = record.response;
  const answered = response !== null;
  const helperDetail = answered ? 'helper respondió' : scenario.helper.reason || 'sin consultar';
  const pending = unresolvedOperations()[0];
  return [
    { check: 'helper', ok: answered, detail: helperDetail },
    {
      check: 'versión',
      ok: answered,
      detail: `helper ${HELPER_VERSION} / checkout ${HELPER_VERSION}`,
    },
    { check: 'agente acreditado', ok: answered, detail: AGENT_PROCESS },
    { check: 'namespace', ok: answered, detail: NAMESPACE_NAME },
    { check: 'recuperación', ok: true, detail: 'sin recuperación bloqueante' },
    {
      check: 'pendiente',
      ok: pending === undefined,
      detail: pending === undefined ? 'sin pendiente' : `operación ${pending.id} sin resolver`,
    },
    {
      check: 'kernel coherente',
      ok: answered,
      detail: answered ? 'tabla del kernel = revisión efectiva' : 'sin consultar',
    },
    {
      check: 'revisión efectiva',
      ok: true,
      detail:
        mockState().token.revision === null
          ? 'Sin revisión de AIGate instalada'
          : `Reconciliada con el almacén`,
    },
  ];
}

/** `GET /enforcement/status`: último estado conocido, sin reconciliar nada. */
export function statusView(): Record<string, unknown> {
  const state = mockState();
  const record = state.status ?? ensureStatusRecord();
  const checks = readinessChecks(record);
  const unresolved = unresolvedOperations();
  return {
    record,
    correlation: correlationOf(record),
    checks,
    apply_ready: record.response !== null && unresolved.length === 0,
    unresolved: unresolved.map(describeOperation),
  };
}

/** `POST /enforcement/status/refresh`: consulta el helper ahora. */
export function refreshStatus(): Record<string, unknown> {
  recordStatus(true);
  return statusView();
}

/** Contexto de una confirmación: lo que el operador vio al prepararla. */
function confirmationContext(kind: string, ref: string | null): Record<string, unknown> {
  const state = mockState();
  const context: Record<string, unknown> = {
    agent: AGENT_NAME,
    namespace: NAMESPACE_NAME,
    process: AGENT_PROCESS,
    token: { ...state.token },
    status_at: state.status?.at ?? null,
    effective_before:
      state.token.revision === null ? null : { revision: state.token.revision },
    revision: kind === 'apply' ? ref : null,
    digest: null,
    plan_digest: null,
    entries: 0,
    excluded: 0,
    removes_all: false,
  };
  if (kind === 'apply' && ref !== null) {
    const revision = state.revisions.find((item) => item.id === ref);
    context.digest = revision?.digest ?? null;
    context.plan_digest = revision?.plan_digest ?? null;
    context.entries = revision?.rules.filter((rule) => rule.kind === 'blacklist').length ?? 0;
  }
  return context;
}

/** `POST /enforcement/prepare`: persiste la petición exacta que se enviará. */
export function prepare(kind: unknown, ref: unknown): Record<string, unknown> {
  const state = mockState();
  const scenario = activeScenario();
  if (typeof kind !== 'string' || KINDS[kind] !== true) {
    throw new MockContractError(
      422,
      'validation_failed',
      `Tipo de operación no admitido: ${String(kind)}.`,
    );
  }
  const record = state.status ?? ensureStatusRecord();
  const unresolved = unresolvedOperations();
  if (unresolved.length > 0) {
    throw new MockContractError(
      422,
      'precondition_failed',
      'Hay una operación sin resolver: resuélvela antes de preparar otra.',
      { details: { operation: unresolved[0]?.id ?? '' } },
    );
  }
  if (record.response === null) {
    throw new MockContractError(
      422,
      'precondition_failed',
      `No disponible: helper (${scenario.helper.reason || 'sin consultar'}).`,
    );
  }
  const reference = typeof ref === 'string' && ref.trim() !== '' ? ref : null;
  if (kind === 'apply') {
    if (reference === null || !/^r\d{4,}$/.test(reference)) {
      throw new MockContractError(
        422,
        'precondition_failed',
        'Elige una revisión guardada rNNNN para aplicar.',
      );
    }
    if (!state.revisions.some((revision) => revision.id === reference)) {
      throw new MockContractError(
        422,
        'precondition_failed',
        `La revisión ${reference} no está publicada en este almacén.`,
      );
    }
  }
  if (kind === 'rollback' && state.token.revision === null) {
    throw new MockContractError(
      422,
      'precondition_failed',
      'El helper no tiene revisión efectiva anterior (no_history).',
    );
  }
  if (kind === 'rebind') {
    throw new MockContractError(
      422,
      'precondition_failed',
      'rebind solo procede con recuperación netns_changed/legacy_unbound.',
    );
  }
  const id = `${Date.now().toString(16)}${String(state.sequence).padStart(4, '0')}`.slice(-20);
  const createdAt = Date.now();
  const confirmation: ConfirmationDto = {
    format: 1,
    id,
    kind,
    agent: AGENT_NAME,
    created_at: nowIso(createdAt),
    expires_at: nowIso(createdAt + CONFIRMATION_TTL_MS),
    state: 'open',
    request: {
      op: kind,
      request_id: `e8-${id}`,
      agent: AGENT_NAME,
      agent_process: AGENT_PROCESS,
      expected_effective: { ...state.token },
      ...(reference === null ? {} : { revision: reference }),
    },
    context: confirmationContext(kind, reference),
    invalid_reasons: [],
  };
  state.confirmations[id] = confirmation;
  state.sequence += 1;
  return { confirmation: { ...confirmation } };
}

function requireConfirmation(confirmationId: unknown): ConfirmationDto {
  if (typeof confirmationId !== 'string' || confirmationId.trim() === '') {
    throw new MockContractError(422, 'validation_failed', 'Falta `confirmation_id`.');
  }
  const confirmation = mockState().confirmations[confirmationId];
  if (confirmation === undefined) {
    throw new MockContractError(
      409,
      'stale',
      'La confirmación ya no existe: vuelve a preparar la operación.',
      { details: { confirmation: confirmationId } },
    );
  }
  return confirmation;
}

function sameToken(left: Record<string, unknown>, right: HelperToken): boolean {
  return left.generation === right.generation && left.revision === right.revision;
}

function operationOutcome(operation: OperationDto): Record<string, unknown> {
  return { operation, view: describeOperation(operation) };
}

/**
 * `POST /enforcement/confirm`: consume la confirmación una sola vez.
 *
 * Un segundo envío del mismo identificador devuelve la misma operación; una
 * confirmación caducada, invalidada o de otro estado responde `409 stale`.
 */
export function confirm(confirmationId: unknown, acknowledgeRemoval: unknown): Record<string, unknown> {
  const state = mockState();
  const confirmation = requireConfirmation(confirmationId);
  if (confirmation.state === 'consumed') {
    const existing = state.operations.find((operation) => operation.id === confirmation.id);
    if (existing !== undefined) return operationOutcome(existing);
  }
  if (confirmation.state === 'invalidated') {
    throw new MockContractError(
      409,
      'stale',
      `Confirmación invalidada: ${confirmation.invalid_reasons.join('; ')}`,
    );
  }
  if (Date.parse(confirmation.expires_at) <= Date.now()) {
    confirmation.state = 'invalidated';
    confirmation.invalid_reasons.push('la confirmación caducó antes de consumirse');
    throw new MockContractError(
      409,
      'stale',
      'La confirmación caducó: vuelve a preparar la operación.',
    );
  }
  const token = confirmation.context.token;
  if (!isRecord(token) || !sameToken(token, state.token)) {
    confirmation.state = 'invalidated';
    confirmation.invalid_reasons.push(
      'el estado efectivo consultado cambió desde la preparación',
    );
    throw new MockContractError(
      409,
      'stale',
      'Confirmación invalidada: el estado efectivo cambió desde que la preparaste. Refresca el estado y vuelve a prepararla.',
    );
  }
  if (confirmation.context.removes_all === true && acknowledgeRemoval !== true) {
    throw new MockContractError(
      422,
      'precondition_failed',
      'La revisión retira todas las reglas instaladas: confírmalo explícitamente.',
    );
  }
  confirmation.state = 'consumed';
  const outcome =
    confirmation.kind === 'apply'
      ? 'applied'
      : confirmation.kind === 'rollback'
        ? 'rolled_back'
        : confirmation.kind === 'cleanup'
          ? 'cleaned'
          : 'rebound';
  const operation: OperationDto = {
    id: confirmation.id,
    kind: confirmation.kind,
    agent: AGENT_NAME,
    created_at: nowIso(),
    state: 'success',
    request: confirmation.request,
    context: confirmation.context,
    attempts: [{ at: nowIso(), result: outcome }],
    response: {
      ok: true,
      result: outcome,
      op_id: `helper-${confirmation.id}`,
      request_id: confirmation.request.request_id,
      replayed: false,
    },
    transport_error: null,
    resolved_at: null,
  };
  state.operations.unshift(operation);
  if (confirmation.kind === 'apply') {
    const reference = confirmation.context.revision;
    if (typeof reference === 'string') {
      state.token = tokenForRevision(reference);
      state.token.generation += 1;
      state.counters['r-metadata-block'] = (state.counters['r-metadata-block'] ?? 0) + 1;
    }
  }
  recordStatus(false);
  return operationOutcome(operation);
}

/** `GET /operations`: historial y las que siguen sin resolver. */
export function listOperations(limit: number): Record<string, unknown> {
  const operations = mockState().operations.slice(0, limit).map(describeOperation);
  return { operations, unresolved: unresolvedOperations().map(describeOperation) };
}

function requireOperation(operationId: string): OperationDto {
  const operation = mockState().operations.find((item) => item.id === operationId);
  if (operation === undefined) {
    throw new MockContractError(
      404,
      'not_found',
      `No existe la operación ${operationId}.`,
      { details: { id: operationId } },
    );
  }
  return operation;
}

/** `GET /operations/{id}`. */
export function readOperation(operationId: string): Record<string, unknown> {
  return operationOutcome(requireOperation(operationId));
}

/**
 * `POST /operations/{id}/resolve`: registra lo observado, nunca reenvía la
 * petición. Una operación aún en curso responde `409 stale`.
 */
export function resolveOperation(operationId: string): Record<string, unknown> {
  const operation = requireOperation(operationId);
  if (operation.resolved_at === null) {
    if (!isResolved(operation.state)) {
      throw new MockContractError(
        409,
        'stale',
        'La operación sigue en curso: espera a que el helper responda o refresca el estado.',
      );
    }
    operation.resolved_at = nowIso();
  }
  return operationOutcome(operation);
}

/** `GET /execution/status`: identidad del contexto de ejecución observada ahora. */
export function executionView(): Record<string, unknown> {
  const scenario = activeScenario();
  const record = {
    execution_id: `exec-${AGENT_NAME}-01`,
    agent: { name: AGENT_NAME, provider: 'anthropic', route: 'local' },
    cgroup: {
      identity: 'cgroup:/user.slice/aigate-agent.scope',
      path: '/sys/fs/cgroup/user.slice/aigate-agent.scope',
      version: 2,
    },
    network_namespace: { identity: NAMESPACE_NAME, name: NAMESPACE_NAME },
    process: { pid: 4242, start_time_ticks: 1736592_000 },
    verification: {
      status: 'VERIFIED',
      reason: 'observado en vivo en el arranque',
      observed_at: '2026-01-12T09:10:00Z',
    },
  };
  if (scenario.platform !== 'linux') {
    return {
      supported: false,
      support_reason: `sin backend de ejecución disponible en ${scenario.platform}`,
      record_path: 'C:/ProgramData/AIGate/execution.json',
      status: 'UNSUPPORTED',
      reason: 'la plataforma no ofrece cgroups v2 ni Job Objects observables',
      execution_id: null,
      agent: null,
      record: null,
      observation: null,
      limitations: [
        'sin identidad de ejecución no hay membrecía verificable del agente',
        'el resto de la consola sigue funcionando igual',
      ],
    };
  }
  const observed = scenario.helper.available;
  return {
    supported: true,
    support_reason: '',
    record_path: '/var/lib/aigate/execution.json',
    status: observed ? 'VERIFIED' : 'STALE',
    reason: observed
      ? 'proceso, cgroup y namespace observados ahora'
      : 'sin consulta al helper: la vigencia no es garantizable',
    execution_id: record.execution_id,
    agent: record.agent,
    record,
    observation: {
      status: observed ? 'VERIFIED' : 'UNVERIFIED',
      reason: observed ? 'pertenencia del proceso confirmada' : 'no se pudo observar el proceso',
      observed_at: nowIso(),
      cgroup_path: record.cgroup.path,
      namespace: NAMESPACE_NAME,
      processes: observed ? 3 : 0,
    },
    limitations: [
      'los procesos hijos del agente comparten el namespace: la pertenencia se acredita en vivo',
    ],
  };
}

function evidenceOf(): EvidenceDto {
  const state = mockState();
  const scenario = activeScenario();
  /** Solo el escenario `baseline` declara evidencia concluyente. */
  const honest = scenario.verification === 'blocked';
  const probes = honest
    ? {
        agent_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        child_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        external_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        agent_blocked: { ok: false, outcome: 'timeout' },
        child_blocked: { ok: false, outcome: 'timeout' },
        external_blocked: { ok: true, outcome: 'connected', http_status: 200 },
      }
    : {
        agent_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        child_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        external_allowed: { ok: true, outcome: 'connected', http_status: 200 },
        agent_blocked: { ok: false, outcome: 'timeout' },
        child_blocked: { ok: false, outcome: 'timeout' },
        external_blocked: { ok: false, outcome: 'error: sin ruta al destino' },
      };
  const verdicts = honest
    ? [
        {
          port: 'allowed',
          kind: 'reachable',
          verdict: 'conectividad verificada',
          verified: true,
          rule_id: 'r-proveedor-allow',
          missing: [],
        },
        {
          port: 'blocked',
          kind: 'block',
          verdict: 'bloqueo verificado',
          verified: true,
          rule_id: 'r-metadata-block',
          baseline: { evidence: 'ev-0000', at: '2026-01-11T08:00:00Z' },
          missing: [],
        },
        {
          port: 'blocked',
          kind: 'external_control',
          verdict: 'control externo conserva conectividad',
          verified: true,
          rule_id: null,
          missing: [],
        },
      ]
    : [
        {
          port: 'allowed',
          kind: 'reachable',
          verdict: 'conectividad no verificada',
          verified: false,
          rule_id: 'r-proveedor-allow',
          missing: ['ver sondas y contadores'],
        },
        {
          port: 'blocked',
          kind: 'block',
          verdict: 'bloqueo no verificado',
          verified: false,
          rule_id: 'r-metadata-block',
          baseline: null,
          missing: [
            'la revisión efectiva cambió durante la sonda',
            'kernel no coherente',
            'el contador de r-metadata-block no creció con los intentos',
            'sin línea base previa con el destino alcanzable',
          ],
        },
        {
          port: 'blocked',
          kind: 'external_control',
          verdict: 'control externo sin conectividad',
          verified: false,
          rule_id: null,
          missing: [],
        },
      ];
  const id = `ev-${String(state.evidences.length + 1).padStart(4, '0')}`;
  const at = nowIso();
  const scenarioVerdict = honest;
  return {
    id,
    created_at: at,
    started_at: at,
    finished_at: at,
    agent: AGENT_NAME,
    process: AGENT_PROCESS,
    namespace: NAMESPACE_NAME,
    helper_version: scenario.helper.available ? HELPER_VERSION : null,
    helper_error: scenario.helper.available ? null : scenario.helper.reason,
    token_before: { ...state.token },
    token_after: { ...state.token },
    stable: scenarioVerdict,
    kernel_consistent: scenarioVerdict,
    effective:
      state.token.revision === null
        ? null
        : { revision: state.token.revision, digest: state.token.digest },
    correlation: {
      state: scenarioVerdict ? 'reconciled' : 'unknown',
      label: scenarioVerdict ? 'Reconciliada con el almacén' : 'Desconocida: sin consulta al helper',
    },
    endpoints: { host: '10.203.7.1', allowed_port: 18080, blocked_port: 18081 },
    servers: { started: false, ready: { allowed: true, blocked: true } },
    probes,
    counters_before: { 'r-metadata-block': 12 },
    counters_after: { 'r-metadata-block': scenarioVerdict ? 14 : 12 },
    counter_delta: { 'r-metadata-block': scenarioVerdict ? 2 : 0 },
    expected: {
      allowed: { action: 'ALLOW', rule_id: 'r-proveedor-allow', installed: false },
      blocked: { action: 'BLOCK', rule_id: 'r-metadata-block', installed: scenarioVerdict },
    },
    note: 'Procesos de prueba (FIXTURE agent_probe.py y su hijo), no agentes LLM reales; el control externo es el proceso de la consola en el namespace del host.',
    verdicts,
  };
}

/** `POST /verification`: evidencia guardada con su veredicto declarado. */
export function runVerification(): Record<string, unknown> {
  const state = mockState();
  const evidence = evidenceOf();
  state.evidences.unshift(evidence);
  return { evidence };
}

/** `GET /verification/evidence`: evidencias con su vigencia declarada. */
export function evidenceCollection(limit: number): Record<string, unknown> {
  const state = mockState();
  const currentToken = JSON.stringify(state.token);
  return {
    evidences: state.evidences.slice(0, limit).map((evidence) => ({
      evidence,
      current: JSON.stringify(evidence.token_after) === currentToken,
    })),
    status_at: state.status?.at ?? null,
  };
}

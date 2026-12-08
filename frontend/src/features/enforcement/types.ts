/**
 * Vistas tipadas del contrato de enforcement, confirmaciones y journal.
 *
 * Las rutas del backend declaran `dict[str, Any]` (los esquemas Pydantic solo
 * cubren los cuerpos de entrada), así que aquí no se replica el contrato de
 * dominio: se **estrechan** los campos que la interfaz pinta y lo que el backend
 * no afirma queda en `null`, nunca inventado. Los estados, etiquetas y veredictos
 * viajan tal como los registró el servidor: el navegador no los deduce.
 */

/** Tipos de operación que el contrato admite en `POST /enforcement/prepare`. */
export const OPERATION_KINDS = ['apply', 'rollback', 'cleanup', 'rebind'] as const;

/** Código del contrato para una confirmación caducada o invalidada (`409`). */
export const STALE_CONFIRMATION_CODE = 'stale';

export type OperationKind = (typeof OPERATION_KINDS)[number];

/** Una comprobación de disponibilidad, con el motivo que declara el backend. */
export interface ReadinessCheck {
  check: string;
  ok: boolean;
  detail: string;
}

/** Qué tan al día está el último estado conocido frente al almacén de políticas. */
export interface CorrelationView {
  state: string;
  label: string;
}

/** Última consulta al helper que vio el operador (`status.json`). */
export interface StatusRecordView {
  at: string | null;
  error: string | null;
  identityOk: boolean;
  identityProblem: string | null;
  /** El helper llegó a responder algo (`response` no nulo). */
  answered: boolean;
}

/** Resultado de `GET /enforcement/status`: el último estado conocido, sin reconciliar. */
export interface StatusView {
  record: StatusRecordView | null;
  correlation: CorrelationView;
  checks: ReadinessCheck[];
  /** Lo declara el backend; el frontend no lo recalcula. */
  applyReady: boolean;
  unresolved: OperationSummary[];
}

/** Resumen de operación tal como lo publica `describe_operation` en el backend. */
export interface OperationSummary {
  id: string;
  /** Etiqueta del tipo ya traducida por el backend (`Aplicar revisión`, …). */
  kind: string;
  createdAt: string | null;
  state: string;
  /** Desenlace ya traducido por el backend. */
  label: string;
  resolved: boolean;
  /** `true` cuando la respuesta del helper es una reproducción histórica. */
  historical: boolean;
  result: string | null;
  error: string | null;
  attempts: number;
  requestId: string;
  helperOpId: string | null;
  revision: string | null;
}

/** `GET /operations`: historial completo y las que siguen sin resolver. */
export interface JournalView {
  operations: OperationSummary[];
  unresolved: OperationSummary[];
}

/** Cuerpo de `POST /enforcement/prepare`. */
export interface PrepareInput {
  kind: OperationKind;
  /** Revisión `rNNNN`; solo la usa `apply`. */
  ref: string | null;
}

/** Contexto que la confirmación enlaza con la vista que vio el operador. */
export interface ConfirmationContext {
  agent: string;
  namespace: string | null;
  process: string | null;
  statusAt: string | null;
  token: string | null;
  revision: string | null;
  digest: string | null;
  planDigest: string | null;
  entries: number;
  excluded: number;
  /** El backend marcó que la petición retira todas las reglas vigentes. */
  removesAll: boolean;
  target: string | null;
  previewAt: string | null;
  previewScope: string | null;
  previewOpId: string | null;
}

/** Confirmación preparada: la petición exacta que se enviará una sola vez. */
export interface ConfirmationView {
  id: string;
  kind: OperationKind;
  agent: string;
  createdAt: string | null;
  expiresAt: string | null;
  state: string;
  requestId: string;
  context: ConfirmationContext;
}

/** Cuerpo de `POST /enforcement/confirm`. */
export interface ConfirmInput {
  confirmationId: string;
  /** Obligatorio cuando el backend marcó `removes_all`. */
  acknowledgeRemoval: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function flag(value: unknown): boolean {
  return value === true;
}

function list(payload: unknown): unknown[] {
  return Array.isArray(payload) ? payload : [];
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isOperationKind(value: unknown): value is OperationKind {
  return typeof value === 'string' && (OPERATION_KINDS as readonly string[]).includes(value);
}

/** Una comprobación malformada se descarta: no se adivina su resultado. */
function toCheck(payload: unknown): ReadinessCheck | null {
  if (!isRecord(payload)) return null;
  const check = text(payload.check);
  if (!check) return null;
  return {
    check,
    ok: flag(payload.ok),
    detail: text(payload.detail) ?? 'sin detalle',
  };
}

function toChecks(payload: unknown): ReadinessCheck[] {
  const out: ReadinessCheck[] = [];
  for (const item of list(payload)) {
    const check = toCheck(item);
    if (check) out.push(check);
  }
  return out;
}

function toRecordView(payload: unknown): StatusRecordView | null {
  if (!isRecord(payload)) return null;
  const identity = record(payload.identity);
  return {
    at: text(payload.at),
    error: text(payload.error),
    identityOk: flag(identity.ok),
    identityProblem: text(identity.problem),
    answered: isRecord(payload.response),
  };
}

/** Resumen de operación; sin `id` ni `state` la entrada no describe nada. */
export function toOperation(payload: unknown): OperationSummary | null {
  if (!isRecord(payload)) return null;
  const id = text(payload.id);
  const state = text(payload.state);
  if (!id || !state) return null;
  return {
    id,
    kind: text(payload.kind) ?? state,
    createdAt: text(payload.created_at),
    state,
    label: text(payload.label) ?? state,
    resolved: flag(payload.resolved),
    historical: flag(payload.historical),
    result: text(payload.result),
    error: text(payload.error),
    attempts: count(payload.attempts),
    requestId: text(payload.request_id) ?? '',
    helperOpId: text(payload.helper_op_id),
    revision: text(payload.revision),
  };
}

function toOperations(payload: unknown): OperationSummary[] {
  const out: OperationSummary[] = [];
  for (const item of list(payload)) {
    const operation = toOperation(item);
    if (operation) out.push(operation);
  }
  return out;
}

/** `GET /enforcement/status` normalizado. */
export function toStatusView(payload: unknown): StatusView {
  const body = record(payload);
  const correlation = record(body.correlation);
  return {
    record: toRecordView(body.record),
    correlation: {
      state: text(correlation.state) ?? 'unknown',
      label: text(correlation.label) ?? 'sin correlación declarada',
    },
    checks: toChecks(body.checks),
    applyReady: flag(body.apply_ready),
    unresolved: toOperations(body.unresolved),
  };
}

/** `GET /operations` normalizado. */
export function toJournalView(payload: unknown): JournalView {
  const body = record(payload);
  return {
    operations: toOperations(body.operations),
    unresolved: toOperations(body.unresolved),
  };
}

/** `GET /operations/{id}` y las respuestas de resolver/confirmar: `{ operation, view }`. */
export function toOperationResponse(payload: unknown): OperationSummary | null {
  const body = record(payload);
  return toOperation(body.view);
}

function toConfirmationContext(payload: unknown): ConfirmationContext {
  const context = record(payload);
  const preview = record(context.preview);
  return {
    agent: text(context.agent) ?? '',
    namespace: text(context.namespace),
    process: text(context.process),
    statusAt: text(context.status_at),
    token: text(context.token),
    revision: text(context.revision),
    digest: text(context.digest),
    planDigest: text(context.plan_digest),
    entries: count(context.entries),
    excluded: count(context.excluded),
    removesAll: flag(context.removes_all),
    target: text(context.target),
    previewAt: text(preview.at),
    previewScope: text(preview.scope),
    previewOpId: text(preview.op_id),
  };
}

/** `POST /enforcement/prepare` normalizado (`{ confirmation }`). */
export function toConfirmation(payload: unknown): ConfirmationView | null {
  const body = record(payload);
  const confirmation = body.confirmation;
  if (!isRecord(confirmation)) return null;
  const id = text(confirmation.id);
  const kind = confirmation.kind;
  if (!id || !isOperationKind(kind)) return null;
  const request = record(confirmation.request);
  return {
    id,
    kind,
    agent: text(confirmation.agent) ?? '',
    createdAt: text(confirmation.created_at),
    expiresAt: text(confirmation.expires_at),
    state: text(confirmation.state) ?? 'open',
    requestId: text(request.request_id) ?? '',
    context: toConfirmationContext(confirmation.context),
  };
}

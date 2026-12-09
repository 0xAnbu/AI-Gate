import type { Operation } from '../api/enforcement';
import type {
  ExpectedAttempt,
  VerificationEvidence,
  VerificationVerdict,
} from '../api/verification';
import type { Tone } from './tones';

/**
 * Cómo se lee una verificación de conectividad en la consola.
 *
 * Nada de aquí verifica: el veredicto llega publicado por el backend (`verdicts[].verdict` y su
 * `verified`) y este módulo solo lo nombra, lo ordena y decide el tono. Las etiquetas y los colores
 * son los del baseline (`dashboard/rules.py:1438-1550`, `_evidence_panel`): un `block` verificado
 * se pinta como fallo —el bloqueo ocurrió de verdad—, una excepción o una conectividad verificada
 * como éxito, y **cualquier** veredicto negativo como advertencia. Un 2xx, `stable` o una revisión
 * efectiva no cambian el tono: solo `verified` lo hace.
 */

/** Nombre de cada clase de veredicto, en las palabras del baseline. */
const VERDICT_KIND_LABELS: Readonly<Record<string, string>> = {
  block: 'Bloqueo',
  exception: 'Excepción',
  reachable: 'Alcanzable',
  external_control: 'Control externo',
};

export function verdictKindLabel(kind: string): string {
  return VERDICT_KIND_LABELS[kind] ?? kind;
}

/**
 * Tono del veredicto: `block` es un fallo cuando se verifica (el paquete **no** llegó), el resto
 * son éxitos, y un veredicto no acreditado es siempre una advertencia. Nunca se pinta en verde algo
 * que el backend no ha acreditado.
 */
export function verdictTone(kind: string, verified: boolean): Tone {
  if (!verified) return 'warn';
  return kind === 'block' ? 'fail' : 'ok';
}

/** Vigencia de la evidencia, con el texto del baseline. Un histórico nunca dice «vigente». */
export function currencyOf(current: boolean): { readonly text: string; readonly tone: Tone } {
  return current
    ? { text: 'vigente (mismo token)', tone: 'ok' }
    : { text: 'histórica: el estado cambió o no se ha consultado', tone: 'warn' };
}

/** Estabilidad de la revisión efectiva durante la sonda. */
export function stabilityOf(stable: boolean): { readonly text: string; readonly tone: Tone } {
  return stable ? { text: 'sí', tone: 'ok' } : { text: 'no: inconclusa', tone: 'fail' };
}

/** «TCP/8443» del puerto que corresponde a la clase de veredicto. */
export function targetOf(evidence: VerificationEvidence, port: string): string {
  const number =
    port === 'allowed' ? evidence.endpoints.allowedPort : evidence.endpoints.blockedPort;
  return number === null ? `TCP/${port}` : `TCP/${number}`;
}

/**
 * Qué dijo la política, qué regla está instalada y qué se acreditó: tres hechos distintos que la
 * consola no mezcla. `expected` es la decisión del motor para el intento fijo y su pertenencia al
 * plan de instalación; el veredicto es la observación de la sonda.
 */
export interface VerdictRow {
  readonly key: string;
  readonly kindLabel: string;
  readonly target: string;
  /** Decisión de política (`ALLOW`, `BLOCK`, `REVIEW`, `?` si no se pudo evaluar). */
  readonly decision: string;
  /** Regla que decide y si está en el plan de instalación. */
  readonly installedRule: string;
  readonly verdict: string;
  readonly verified: boolean;
  readonly tone: Tone;
  /** Qué falta para acreditarlo; vacío cuando el veredicto es positivo. */
  readonly missing: string;
}

function expectedFor(evidence: VerificationEvidence, port: string): ExpectedAttempt | undefined {
  return evidence.expected.find((attempt) => attempt.port === port);
}

export function verdictRows(evidence: VerificationEvidence): VerdictRow[] {
  return evidence.verdicts.map((verdict: VerificationVerdict, index) => {
    // La decisión de política se une por **puerto** solo a los veredictos que son la sonda de ese
    // puerto. El control externo repite `blocked` pero no decide nada sobre él: unirlo por puerto
    // le atribuía la regla y la decisión del intento bloqueado (el baseline imprimía solo la regla
    // del propio veredicto).
    const expected =
      verdict.kind === 'external_control' ? undefined : expectedFor(evidence, verdict.port);
    return {
      // La clave es la clase de veredicto y el puerto, no la posición: el backend puede publicar
      // más de un veredicto por puerto (el control externo repite `blocked`).
      key: `${verdict.kind}-${verdict.port}-${index}`,
      kindLabel: verdictKindLabel(verdict.kind),
      target: targetOf(evidence, verdict.port),
      decision: expected === undefined ? 'sin decisión publicada' : expected.action,
      installedRule:
        verdict.ruleId === null
          ? 'sin regla'
          : `${verdict.ruleId} · ${expected?.installed === true ? 'en el plan' : 'sin plan publicado'}`,
      verdict: verdict.verdict,
      verified: verdict.verified,
      tone: verdictTone(verdict.kind, verdict.verified),
      missing: verdict.missing.join('; '),
    };
  });
}

/** Fila de contexto: identidad, ámbito, revisión y configuración que acompañan al veredicto. */
export interface ContextRow {
  readonly label: string;
  readonly value: string;
}

export function contextRows(evidence: VerificationEvidence): ContextRow[] {
  const correlation = evidence.correlation;
  return [
    { label: 'Identidad del agente', value: evidence.agent },
    {
      label: 'Proceso sondeado',
      value: `pid ${evidence.process.pid ?? '—'} · start ${evidence.process.startTime ?? '—'}`,
    },
    { label: 'Namespace', value: evidence.namespace ?? 'sin dato' },
    {
      label: 'Ámbito autorizado',
      value: `TCP/${evidence.endpoints.host ?? '—'}:${
        evidence.endpoints.allowedPort ?? '—'
      } (excepción) · TCP/${evidence.endpoints.blockedPort ?? '—'} (bloqueado)`,
    },
    {
      label: 'Revisión efectiva',
      value:
        evidence.effective === null
          ? 'ninguna'
          : `${evidence.effective.revision ?? '—'} · ${evidence.effective.digest ?? '—'}`,
    },
    {
      label: 'Revisión correlacionada con el almacén',
      value: `${correlation.state} · ${correlation.label}`,
    },
    {
      label: 'Configuración del laboratorio',
      value: `helper ${evidence.helperVersion ?? '—'} · ${
        evidence.servers.started ? 'fixtures arrancados por la sonda' : 'fixtures ya en marcha'
      }`,
    },
    { label: 'Sondeo', value: `${evidence.startedAt} → ${evidence.finishedAt}` },
  ];
}

/** Correlación con la operación que produjo el cambio: la última resuelta de esa revisión. */
export function operationOf(
  evidence: VerificationEvidence,
  operations: readonly Operation[],
): Operation | null {
  const revision = evidence.effective?.revision ?? null;
  if (revision === null) return null;
  const candidates = operations.filter(
    (operation) => operation.revision === revision && operation.resolved,
  );
  return candidates[0] ?? null;
}

/** Texto de la correlación con la operación; sin operación se dice, no se inventa. */
export function operationText(operation: Operation | null): string {
  if (operation === null) {
    return 'sin operación correlacionada en el journal: el estado efectivo no vino de una operación de esta consola';
  }
  return `${operation.kind} · ${operation.state} · ${operation.id} · ${operation.createdAt}`;
}

/** Incertidumbre declarada: qué impide al backend acreditar el bloqueo, en una línea. */
export function uncertaintyOf(evidence: VerificationEvidence): string | null {
  if (evidence.helperReason !== null) {
    return `El helper no pudo acreditar el estado efectivo (${evidence.helperReason.code}): ${evidence.helperReason.message}`;
  }
  const unverified = evidence.verdicts.filter((verdict) => !verdict.verified);
  if (unverified.length === 0) return null;
  return `Inconcluso: ${unverified
    .map(
      (verdict) => `${verdict.verdict} (${verdict.missing.join('; ') || 'sin motivo publicado'})`,
    )
    .join(' · ')}`;
}

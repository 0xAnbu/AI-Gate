import type { ExecutionState } from '../api/system';
import type { Tone } from './tones';

/**
 * Tono visual de cada estado del contexto de ejecución (`traffic.EXECUTION_TONE`): el estado se
 * pinta con punto de color **y** texto, nunca solo con color.
 */
const EXECUTION_TONES: Readonly<Record<ExecutionState, Tone | null>> = {
  VERIFIED: 'ok',
  NOT_RUNNING: null,
  MISMATCH: 'fail',
  UNAVAILABLE: 'warn',
  STALE: 'warn',
  UNSUPPORTED: null,
};

export function executionTone(state: ExecutionState): Tone | null {
  return EXECUTION_TONES[state];
}

/** Nombra una revisión como el baseline: «vacía (sin reglas)» cuando no hay ninguna. */
export function revisionLabel(revision: string | null): string {
  return revision === null || revision === 'empty' ? 'vacía (sin reglas)' : revision;
}

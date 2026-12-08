/**
 * Presentación de estados de operación y tipos de preparación.
 *
 * El backend publica la etiqueta de cada desenlace (`label`) y el tipo ya
 * traducido (`kind`); aquí solo se elige el tono visual y el icono que
 * acompañan a ese texto. Nunca se reinterpreta un estado: lo que dice el
 * servidor es lo que se pinta.
 */

import type { BadgeTone } from '../../components/ui/Badge/Badge';
import type { IconName } from '../../components/ui/Icon/Icon';
import { OPERATION_KINDS, type OperationKind } from './types';

export interface StatusPresentation {
  tone: BadgeTone;
  icon: IconName;
}

/** Desenlace → tono e icono. Los estados nuevos caen en `neutral` con aviso. */
const BY_OPERATION_STATE: Record<string, StatusPresentation> = {
  success: { tone: 'allow', icon: 'check' },
  already: { tone: 'allow', icon: 'check' },
  rejected: { tone: 'block', icon: 'ban' },
  failed: { tone: 'block', icon: 'ban' },
  failed_restored: { tone: 'review', icon: 'alert' },
  failed_unverified: { tone: 'block', icon: 'ban' },
  persisted: { tone: 'review', icon: 'alert' },
  sending: { tone: 'alert', icon: 'alert' },
  unknown: { tone: 'alert', icon: 'alert' },
  not_delivered: { tone: 'review', icon: 'alert' },
};

const UNKNOWN_STATE: StatusPresentation = { tone: 'neutral', icon: 'alert' };

export function presentOperationState(state: string): StatusPresentation {
  return BY_OPERATION_STATE[state] ?? UNKNOWN_STATE;
}

/** Etiquetas de los tipos de operación; coinciden con `KIND_LABELS` del backend. */
export const KIND_LABELS: Record<OperationKind, string> = {
  apply: 'Aplicar revisión',
  rollback: 'Revertir aplicación',
  cleanup: 'Retirar filtro AIGate',
  rebind: 'Vincular namespace recreado',
};

/** Opciones del selector de preparación, en el orden del contrato. */
export const KIND_OPTIONS: { value: OperationKind; label: string }[] = OPERATION_KINDS.map(
  (kind) => ({ value: kind, label: KIND_LABELS[kind] }),
);

/** Solo `apply` viaja con una revisión de destino. */
export function requiresRevision(kind: OperationKind): boolean {
  return kind === 'apply';
}

/** Correlación declarada por el backend → tono e icono (estado textual intacto). */
export function presentCorrelation(state: string): StatusPresentation {
  switch (state) {
    case 'reconciled':
      return { tone: 'allow', icon: 'check' };
    case 'diverged':
      return { tone: 'block', icon: 'ban' };
    case 'none':
      return { tone: 'neutral', icon: 'check' };
    default:
      return { tone: 'review', icon: 'alert' };
  }
}

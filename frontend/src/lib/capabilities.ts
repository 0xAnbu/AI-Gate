/**
 * Presentación de los estados de capacidad.
 *
 * El backend declara, el frontend pinta. Este módulo traduce un estado del
 * contrato a un tono visual y a una etiqueta; no decide nada sobre
 * disponibilidad ni autorización (REFACTOR.md §5, §9).
 */

import type { CapabilityItem, CapabilityState } from '../api/types';

/** Tono semántico del sistema de diseño; coincide con los tonos de `Badge`. */
export type CapabilityTone = 'allow' | 'review' | 'block' | 'neutral' | 'info';

export interface CapabilityPresentation {
  state: CapabilityState;
  label: string;
  tone: CapabilityTone;
  /** Icono lineal del kit que acompaña al estado (color + texto + icono). */
  icon: 'check' | 'alert' | 'ban' | 'shield';
  description: string;
}

const BY_STATE: Record<CapabilityState, CapabilityPresentation> = {
  implemented: {
    state: 'implemented',
    label: 'implementada',
    tone: 'info',
    icon: 'shield',
    description: 'Hay implementación, pero no se ha sondeado su disponibilidad en este proceso.',
  },
  available: {
    state: 'available',
    label: 'disponible',
    tone: 'allow',
    icon: 'check',
    description: 'Implementada y utilizable ahora mismo.',
  },
  unavailable: {
    state: 'unavailable',
    label: 'no disponible',
    tone: 'block',
    icon: 'ban',
    description:
      'Implementada, pero no utilizable en esta máquina: falta una herramienta, un permiso o un recurso.',
  },
  unsupported: {
    state: 'unsupported',
    label: 'no soportada',
    tone: 'neutral',
    icon: 'alert',
    description: 'No hay implementación para esta plataforma.',
  },
  unvalidated: {
    state: 'unvalidated',
    label: 'sin acreditar',
    tone: 'review',
    icon: 'alert',
    description:
      'Implementada y sondeada, pero no acreditada extremo a extremo en esta plataforma.',
  },
};

/** Presentación de un estado del contrato. */
export function presentState(state: CapabilityState): CapabilityPresentation {
  return BY_STATE[state];
}

export interface CapabilitySummary {
  total: number;
  available: number;
  attention: number;
  other: number;
  /** Peor situación agregada, para los indicadores globales del layout. */
  tone: CapabilityTone;
}

/** Recuento para los indicadores globales: cuántas capacidades están en cada situación. */
export function summarise(capabilities: CapabilityItem[]): CapabilitySummary {
  let available = 0;
  let attention = 0;
  let other = 0;
  for (const capability of capabilities) {
    const tone = presentState(capability.state).tone;
    if (tone === 'allow') available += 1;
    else if (tone === 'block' || tone === 'review') attention += 1;
    else other += 1;
  }
  const tone: CapabilityTone =
    available === capabilities.length && capabilities.length > 0
      ? 'allow'
      : attention > 0
        ? 'review'
        : other === capabilities.length
          ? 'neutral'
          : 'allow';
  return { total: capabilities.length, available, attention, other, tone };
}

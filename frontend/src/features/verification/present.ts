/**
 * Presentación de los veredictos de verificación.
 *
 * El texto del veredicto viene del backend y se pinta literal; aquí solo se
 * elige el tono y el icono que lo acompañan. Un veredicto negativo es
 * «inconcluso», no una prueba de que la política falle.
 */

import type { BadgeTone } from '../../components/ui/Badge/Badge';
import type { IconName } from '../../components/ui/Icon/Icon';
import type { EvidenceVerdict } from './types';

export interface VerdictPresentation {
  tone: BadgeTone;
  icon: IconName;
}

/** Tono por tipo de veredicto y si el backend lo declaró verificado. */
export function presentVerdict(verdict: EvidenceVerdict): VerdictPresentation {
  if (!verdict.verified) return { tone: 'alert', icon: 'alert' };
  switch (verdict.kind) {
    case 'block':
      return { tone: 'allow', icon: 'shield' };
    case 'exception':
      return { tone: 'review', icon: 'check' };
    case 'reachable':
      return { tone: 'info', icon: 'network' };
    default:
      return { tone: 'neutral', icon: 'network' };
  }
}

export interface EvidenceOutcome {
  tone: BadgeTone;
  icon: IconName;
  label: string;
}

/**
 * Resumen de una evidencia a partir de sus veredictos.
 *
 * Sin veredictos no hay conclusión: se dice «sin veredictos», nunca «correcto».
 * Cualquier veredicto no verificado deja la evidencia como inconclusa.
 */
export function summariseEvidence(verdicts: EvidenceVerdict[]): EvidenceOutcome {
  if (verdicts.length === 0) {
    return { tone: 'neutral', icon: 'alert', label: 'sin veredictos' };
  }
  const inconclusive = verdicts.filter((verdict) => !verdict.verified).length;
  if (inconclusive > 0) {
    return {
      tone: 'alert',
      icon: 'alert',
      label: inconclusive === 1 ? 'inconcluso (1)' : `inconcluso (${inconclusive})`,
    };
  }
  if (verdicts.some((verdict) => verdict.kind === 'block')) {
    return { tone: 'allow', icon: 'shield', label: 'bloqueo verificado' };
  }
  if (verdicts.some((verdict) => verdict.kind === 'exception')) {
    return { tone: 'review', icon: 'check', label: 'excepción verificada' };
  }
  return { tone: 'info', icon: 'network', label: 'conectividad verificada' };
}

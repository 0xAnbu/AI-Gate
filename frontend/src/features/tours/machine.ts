/**
 * Máquina de estados del recorrido: funciones puras, sin React y sin DOM.
 *
 * `not-started → running → paused | finished`, con un índice de paso y una fase de resolución del
 * objetivo (`locating → ready | missing`). Todo lo demás —pintar, medir, navegar— son efectos que
 * el proveedor ejecuta a partir de este estado; por eso las transiciones se prueban sin navegador.
 *
 * `missing` es un estado de **error explícito**: el objetivo prometido no apareció en el plazo. No
 * existe la transición «paso omitido» (el baseline la tenía con `fallback: "skip"` y ocultaba
 * anclajes rotos).
 */

import type { Tour, TourStatus } from './types';

/** Fase de resolución del objetivo del paso actual. */
export type TourPhase = 'idle' | 'locating' | 'ready' | 'missing';

export interface TourSession {
  readonly status: TourStatus;
  readonly tourId: string | null;
  readonly step: number;
  readonly phase: TourPhase;
}

export const INITIAL_SESSION: TourSession = {
  status: 'not-started',
  tourId: null,
  step: 0,
  phase: 'idle',
};

export type TourCommand =
  | { readonly kind: 'start'; readonly tourId: string; readonly step?: number }
  | { readonly kind: 'resume' }
  | { readonly kind: 'next' }
  | { readonly kind: 'previous' }
  | { readonly kind: 'close' }
  | { readonly kind: 'finish' }
  | { readonly kind: 'locate' }
  | { readonly kind: 'located' }
  | { readonly kind: 'missing' };

function clampStep(step: number, tour: Tour): number {
  if (!Number.isInteger(step) || step < 0) return 0;
  return Math.min(step, tour.steps.length - 1);
}

/**
 * Transición. Un comando imposible (avanzar sin recorrido, reanudar uno desconocido, «located»
 * cuando no se está resolviendo) devuelve el mismo estado: sin efectos ni estados intermedios
 * inventados.
 */
export function reduceSession(
  session: TourSession,
  command: TourCommand,
  tours: ReadonlyMap<string, Tour>,
): TourSession {
  switch (command.kind) {
    case 'start': {
      const tour = tours.get(command.tourId);
      if (tour === undefined) return session;
      return {
        status: 'running',
        tourId: tour.id,
        step: clampStep(command.step ?? 0, tour),
        phase: 'locating',
      };
    }
    case 'resume': {
      if (session.status !== 'paused' || session.tourId === null) return session;
      const tour = tours.get(session.tourId);
      if (tour === undefined) return session;
      return {
        ...session,
        status: 'running',
        step: clampStep(session.step, tour),
        phase: 'locating',
      };
    }
    case 'next': {
      if (session.status !== 'running' || session.tourId === null) return session;
      const tour = tours.get(session.tourId);
      if (tour === undefined) return session;
      if (session.step + 1 >= tour.steps.length) {
        return { status: 'finished', tourId: tour.id, step: 0, phase: 'idle' };
      }
      return { ...session, step: session.step + 1, phase: 'locating' };
    }
    case 'previous': {
      if (session.status !== 'running' || session.step === 0) return session;
      return { ...session, step: session.step - 1, phase: 'locating' };
    }
    case 'close': {
      if (session.status !== 'running') return session;
      return { ...session, status: 'paused', phase: 'idle' };
    }
    case 'finish': {
      if (session.status !== 'running' && session.status !== 'paused') return session;
      return { status: 'finished', tourId: session.tourId, step: 0, phase: 'idle' };
    }
    case 'locate': {
      if (session.status !== 'running') return session;
      return { ...session, phase: 'locating' };
    }
    case 'located': {
      if (session.status !== 'running' || session.phase !== 'locating') return session;
      return { ...session, phase: 'ready' };
    }
    case 'missing': {
      if (session.status !== 'running' || session.phase !== 'locating') return session;
      return { ...session, phase: 'missing' };
    }
  }
}

/** Contexto del teclado: si el foco está en la tarjeta y si se está escribiendo en un campo. */
export interface KeyboardContext {
  readonly insideCard: boolean;
  readonly typing: boolean;
}

/**
 * Atajo → comando. `Esc` cierra siempre (deja el paso guardado); las flechas solo cuando el foco
 * está en la tarjeta y no se está escribiendo en un control.
 */
export function commandForKey(key: string, context: KeyboardContext): TourCommand | null {
  if (key === 'Escape') return { kind: 'close' };
  if (!context.insideCard || context.typing) return null;
  if (key === 'ArrowRight') return { kind: 'next' };
  if (key === 'ArrowLeft') return { kind: 'previous' };
  return null;
}

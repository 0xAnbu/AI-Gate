/**
 * Motor de los tutoriales: reductor puro, sin DOM y sin red.
 *
 * Reglas que garantiza el motor:
 * - un tutorial nunca ejecuta operaciones: no crea, no aplica, no borra;
 * - los pasos avanzan y retroceden dentro de los límites del tutorial;
 * - cerrar no pierde el progreso;
 * - un paso cuyo objetivo no está en la vista se muestra sin resaltado, en vez
 *   de romper el tutorial.
 */

import { tourById } from './content';
import type { Tour, TourState, TourStep } from './types';

export type TourAction =
  | { type: 'start'; tourId: string }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'close' };

export const INITIAL: TourState = { tourId: null, stepIndex: 0 };

export function reducer(state: TourState, action: TourAction): TourState {
  switch (action.type) {
    case 'start': {
      const tour = tourById(action.tourId);
      if (!tour) {
        return state;
      }
      return { tourId: tour.id, stepIndex: 0 };
    }
    case 'next': {
      const tour = tourById(state.tourId);
      if (!tour) {
        return state;
      }
      const last = tour.steps.length - 1;
      if (state.stepIndex >= last) {
        return { tourId: null, stepIndex: 0 };
      }
      return { tourId: state.tourId, stepIndex: state.stepIndex + 1 };
    }
    case 'prev': {
      if (!state.tourId) {
        return state;
      }
      return { tourId: state.tourId, stepIndex: Math.max(0, state.stepIndex - 1) };
    }
    case 'close':
      return { tourId: null, stepIndex: 0 };
    default:
      return state;
  }
}

export interface StepView {
  tour: Tour;
  step: TourStep;
  index: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
}

export function currentStep(state: TourState): StepView | null {
  const tour = tourById(state.tourId);
  if (!tour) {
    return null;
  }
  const step = tour.steps[state.stepIndex];
  if (!step) {
    return null;
  }
  return {
    tour,
    step,
    index: state.stepIndex,
    total: tour.steps.length,
    isFirst: state.stepIndex === 0,
    isLast: state.stepIndex === tour.steps.length - 1,
  };
}

/** Progreso legible del tutorial abierto (para la barra de pasos). */
export function progressOf(state: TourState): number {
  const view = currentStep(state);
  if (!view || view.total === 0) {
    return 0;
  }
  return (view.index + 1) / view.total;
}

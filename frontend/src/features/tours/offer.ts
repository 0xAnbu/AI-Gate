/**
 * Ofrecimiento de primer acceso (`tour_runtime.js:376-405` del baseline).
 *
 * El baseline ofrece, una sola vez y en este orden, la introducción al abrir la consola y el
 * tutorial de la sección al entrar en una vista de nivel 2. La marca `offered` se guarda en el
 * navegador **cuando la tarjeta se pinta**, así que quien la ignora no vuelve a verla; solo
 * reiniciar el progreso la devuelve.
 *
 * Aquí eso son dos funciones puras: `nextOffer` decide qué tarjeta toca (o ninguna) y
 * `offerContent` da su texto. Sin DOM, sin temporizadores y sin empezar nada: quien acepta es el
 * operador, nunca el motor.
 */

import type { TourProgress } from './storage';
import type { Tour, TourRegistry, TourView } from './types';

/** Espera antes de ofrecer, igual que el baseline (`setTimeout(maybeOffer, 700)`). */
export const OFFER_DELAY_MS = 700;

export interface TourOfferContent {
  readonly title: string;
  readonly body: string;
}

/** Texto del baseline para las dos tarjetas de ofrecimiento. */
export function offerContent(tour: Tour): TourOfferContent {
  if (tour.level === 1) {
    return {
      title: '¿Primera vez en AIGate?',
      body: 'Un recorrido de dos minutos por las vistas y las acciones principales. Puedes salir cuando quieras.',
    };
  }
  return {
    title: `Tutorial de ${tour.title}`,
    body: 'Te explico cada control de esta sección. Sin salir de aquí y sin tocar nada real.',
  };
}

function live(progress: TourProgress, tourId: string): boolean {
  const entry = progress.tours[tourId];
  return entry === undefined || (entry.status !== 'paused' && entry.status !== 'finished');
}

function untouched(progress: TourProgress, tourId: string): boolean {
  const entry = progress.tours[tourId];
  return entry === undefined || entry.offered !== true;
}

/**
 * El recorrido que toca ofrecer, o `null`.
 *
 * El orden es el del baseline y es **secuencial**: primero la introducción mientras no se haya
 * ofrecido, y solo después el tutorial de la sección de la vista actual, que además exige que la
 * introducción ya se haya ofrecido. Un recorrido en curso, pausado o terminado no se ofrece; los
 * flujos de trabajo (nivel 3) no se ofrecen nunca.
 */
export function nextOffer(
  registry: TourRegistry,
  progress: TourProgress,
  view: TourView | null | undefined,
): Tour | null {
  const offered = [...registry.tours.values()].filter((tour) => tour.offered === true);
  const intro = offered.find((tour) => tour.level === 1);
  if (intro !== undefined && untouched(progress, intro.id) && live(progress, intro.id)) {
    return intro;
  }
  if (view === null || view === undefined) return null;

  const section = offered.find((tour) => tour.level === 2 && tour.view === view);
  if (section === undefined) return null;
  if (!untouched(progress, section.id) || !live(progress, section.id)) return null;
  // Secuencial: la sección se ofrece cuando la introducción ya se ofreció (o se completó).
  const introDone = intro !== undefined && !untouched(progress, intro.id);
  return introDone ? section : null;
}

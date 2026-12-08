/**
 * Geometría del paso en vivo: rectángulo del objetivo y tamaño del viewport.
 *
 * Un solo `requestAnimationFrame` pendiente a la vez: el scroll y el resize pueden disparar
 * decenas de eventos por segundo y el motor solo necesita el último rectángulo. Se escucha el
 * scroll en fase de captura para enterarse también de contenedores con scroll propio (la tabla de
 * eventos), no solo del documento.
 */

import { useEffect, useState } from 'react';

import { measureTarget, viewportSize } from './targets';
import type { TourRect, TourSize } from './placement';

export interface TourGeometry {
  readonly rect: TourRect | null;
  readonly viewport: TourSize;
}

export function useTourGeometry(element: HTMLElement | null): TourGeometry {
  const [rect, setRect] = useState<TourRect | null>(null);
  const [viewport, setViewport] = useState<TourSize>(() => viewportSize());

  useEffect(() => {
    if (element === null) {
      setRect(null);
      return;
    }

    let frame = 0;
    const measure = (): void => {
      frame = 0;
      setRect(measureTarget(element));
      setViewport(viewportSize());
    };
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [element]);

  return { rect, viewport };
}

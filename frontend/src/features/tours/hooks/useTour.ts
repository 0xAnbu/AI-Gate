import { useEffect, useMemo, useReducer, useState } from 'react';

import { currentStep, INITIAL, progressOf, reducer } from '../engine';
import { isCompleted, markCompleted, readProgress, recordPosition } from '../storage';
import { tourContent } from '../content';

/** Estado del tutorial activo y sus acciones. */
export function useTour() {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const [completedIds, setCompletedIds] = useState<string[]>(() => readProgress().completed);
  const view = useMemo(() => currentStep(state), [state]);

  useEffect(() => {
    if (!view) {
      return;
    }
    if (view.isLast) {
      markCompleted(view.tour.id, view.index);
      setCompletedIds(readProgress().completed);
      return;
    }
    recordPosition(view.tour.id, view.index);
  }, [view]);

  return {
    state,
    view,
    progress: progressOf(state),
    start: (tourId: string) => dispatch({ type: 'start', tourId }),
    next: () => dispatch({ type: 'next' }),
    prev: () => dispatch({ type: 'prev' }),
    close: () => dispatch({ type: 'close' }),
    completed: completedIds,
    hasCompleted: (tourId: string) => completedIds.includes(tourId) || isCompleted(tourId),
    intro: tourContent().introTour,
  };
}

import { describe, expect, it } from 'vitest';

import { coverage, parseContent, tourById, TourContentError, tourContent } from './content';
import { currentStep, INITIAL, progressOf, reducer } from './engine';
import type { TourState } from './types';

describe('contenido de tutoriales', () => {
  it('conserva la cobertura declarada del contenido original', () => {
    const { features, tours, steps, targets } = coverage();
    expect(features).toBe(87);
    expect(tours).toBe(10);
    expect(steps).toBeGreaterThan(80);
    expect(targets).toBeGreaterThan(80);
  });

  it('rechaza tutoriales con identificador duplicado', () => {
    const duplicated = {
      tours: [
        { id: 'a', level: 1, title: 'A', section: 's', summary: 'r', steps: [] },
        { id: 'a', level: 1, title: 'B', section: 's', summary: 'r', steps: [] },
      ],
    };
    expect(() => parseContent(duplicated)).toThrow(TourContentError);
  });

  it('rechaza pasos sin cuerpo', () => {
    const empty = {
      tours: [{ id: 'a', level: 1, title: 'A', section: 's', summary: 'r', steps: [{ id: 'p' }] }],
    };
    expect(() => parseContent(empty)).toThrow(/falta título o cuerpo/);
  });

  it.each([
    ['<script>alert(1)</script>'],
    ['<p onclick="x()">hola</p>'],
    ['<a href="javascript:alert(1)">x</a>'],
    ['<iframe src="http://x"></iframe>'],
  ])('rechaza markup peligroso en el contenido: %s', (body) => {
    const unsafe = {
      tours: [
        {
          id: 'a',
          level: 1,
          title: 'A',
          section: 's',
          summary: 'r',
          steps: [{ id: 'p', title: 'P', body }],
        },
      ],
    };
    expect(() => parseContent(unsafe)).toThrow(/markup no admitido/);
  });

  it('no hay dos pasos con el mismo id en el contenido real', () => {
    const ids = new Set<string>();
    for (const tour of tourContent().tours) {
      for (const step of tour.steps) {
        expect(ids.has(step.id)).toBe(false);
        ids.add(step.id);
      }
    }
  });
});

describe('motor de tutoriales', () => {
  it('ignora un tutorial desconocido en vez de romperse', () => {
    expect(reducer(INITIAL, { type: 'start', tourId: 'no-existe' })).toEqual(INITIAL);
  });

  it('avanza, retrocede y cierra al terminar', () => {
    let state = reducer(INITIAL, { type: 'start', tourId: 'intro' });
    expect(state.stepIndex).toBe(0);

    state = reducer(state, { type: 'next' });
    expect(state.stepIndex).toBe(1);

    state = reducer(state, { type: 'prev' });
    expect(state.stepIndex).toBe(0);

    state = reducer(state, { type: 'prev' });
    expect(state.stepIndex).toBe(0);
  });

  it('no se sale del tutorial por arriba ni por abajo', () => {
    const tour = tourById('intro');
    expect(tour).not.toBeNull();
    let state: TourState = { tourId: 'intro', stepIndex: (tour?.steps.length ?? 1) - 1 };
    const view = currentStep(state);
    expect(view?.isLast).toBe(true);

    state = reducer(state, { type: 'next' });
    expect(state).toEqual(INITIAL);
  });

  it('cierra sin dejar estado colgado', () => {
    const started = reducer(INITIAL, { type: 'start', tourId: 'intro' });
    expect(reducer(started, { type: 'close' })).toEqual(INITIAL);
  });

  it('informa del progreso del tutorial abierto', () => {
    const started = reducer(INITIAL, { type: 'start', tourId: 'intro' });
    expect(progressOf(started)).toBeGreaterThan(0);
    expect(progressOf(INITIAL)).toBe(0);
  });
});

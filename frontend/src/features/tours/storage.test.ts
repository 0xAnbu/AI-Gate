import { afterEach, describe, expect, it } from 'vitest';

import { isCompleted, markCompleted, readProgress, recordPosition, resetProgress } from './storage';

afterEach(() => {
  resetProgress();
});

describe('progreso de los tutoriales', () => {
  it('empieza vacío y guarda lo completado', () => {
    expect(readProgress().completed).toEqual([]);

    markCompleted('intro', 3);

    expect(isCompleted('intro')).toBe(true);
    expect(readProgress().lastStep).toBe(3);
  });

  it('no duplica un tutorial ya completado', () => {
    markCompleted('intro', 1);
    markCompleted('intro', 2);

    expect(readProgress().completed).toEqual(['intro']);
  });

  it('recuerda la posición dentro de un tutorial sin darlo por completado', () => {
    recordPosition('intro', 2);

    expect(readProgress().lastTour).toBe('intro');
    expect(readProgress().lastStep).toBe(2);
    expect(isCompleted('intro')).toBe(false);
  });

  it('ignora un contenido corrupto en el almacenamiento', () => {
    window.localStorage.setItem('aigate.tours.v1', '{no es json');

    expect(readProgress()).toEqual({ version: 1, completed: [], lastTour: null, lastStep: 0 });
  });

  it('reset borra el progreso', () => {
    markCompleted('intro', 0);
    resetProgress();

    expect(isCompleted('intro')).toBe(false);
  });
});

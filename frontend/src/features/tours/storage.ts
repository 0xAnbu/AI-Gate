/**
 * Persistencia del progreso de los tutoriales.
 *
 * El progreso es estado visual del navegador: no viaja al backend ni influye en
 * ninguna decisión de seguridad. Se guarda con clave versionada para poder
 * invalidarlo cuando cambie el contenido sin romper nada.
 */

import { tourContent } from './content';
import type { TourProgress } from './types';

const EMPTY: TourProgress = { version: 1, completed: [], lastTour: null, lastStep: 0 };

export function storageKey(): string {
  return tourContent().storageKey;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // modo privado o almacenamiento bloqueado
  }
}

export function readProgress(): TourProgress {
  const store = storage();
  if (!store) {
    return { ...EMPTY };
  }
  try {
    const raw = store.getItem(storageKey());
    if (!raw) {
      return { ...EMPTY };
    }
    const parsed = JSON.parse(raw) as Partial<TourProgress>;
    return {
      version: 1,
      completed: Array.isArray(parsed.completed) ? parsed.completed.map(String) : [],
      lastTour: typeof parsed.lastTour === 'string' ? parsed.lastTour : null,
      lastStep: Number.isInteger(parsed.lastStep) ? Number(parsed.lastStep) : 0,
    };
  } catch {
    return { ...EMPTY };
  }
}

function write(progress: TourProgress): void {
  const store = storage();
  if (!store) {
    return;
  }
  try {
    store.setItem(storageKey(), JSON.stringify(progress));
  } catch {
    // sin espacio o sin permiso: el tutorial sigue funcionando en memoria
  }
}

export function markCompleted(tourId: string, stepIndex: number): TourProgress {
  const current = readProgress();
  const completed = current.completed.includes(tourId)
    ? current.completed
    : [...current.completed, tourId];
  const next: TourProgress = {
    version: 1,
    completed,
    lastTour: tourId,
    lastStep: stepIndex,
  };
  write(next);
  return next;
}

export function recordPosition(tourId: string, stepIndex: number): TourProgress {
  const current = readProgress();
  const next: TourProgress = { ...current, lastTour: tourId, lastStep: stepIndex };
  write(next);
  return next;
}

export function resetProgress(): void {
  const store = storage();
  store?.removeItem(storageKey());
}

export function isCompleted(tourId: string): boolean {
  return readProgress().completed.includes(tourId);
}

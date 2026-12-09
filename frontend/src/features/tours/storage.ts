/**
 * Progreso persistido en el navegador.
 *
 * Una clave versionada (`aigate.tours.v2`) con la versión del esquema y la del contenido dentro
 * del documento. Nada viaja al servidor: el progreso es del navegador del operador.
 *
 * Dos garantías, ambas probadas:
 * - un documento con otra versión de esquema o de contenido se descarta (no se reinterpreta);
 * - nunca se reanuda un recorrido cuyos pasos ya no existen: las entradas de recorridos
 *   desconocidos, o con un índice fuera de rango, se eliminan en vez de recortarse.
 */

import type { TourRegistry } from './types';

/** Clave de `localStorage`; cambiar el esquema de datos obliga a cambiar de clave. */
export const PROGRESS_STORAGE_KEY = 'aigate.tours.v2';

/** Versión del documento guardado. */
export const PROGRESS_SCHEMA_VERSION = 2;

/**
 * Estados que se guardan. `running` no se persiste: una recarga nunca reabre sola. `skipped` es la
 * marca que deja el ofrecimiento de primer acceso cuando el operador lo descarta
 * (`tour_runtime.js:376-405`: `setState(tour.id, "skipped", 0)`): el recorrido sigue sin empezar
 * pero ya no se vuelve a ofrecer.
 */
export type PersistedStatus = 'paused' | 'finished' | 'skipped';

export interface TourProgressEntry {
  readonly status: PersistedStatus;
  /** Índice del paso en el que se quedó. */
  readonly step: number;
  /**
   * El ofrecimiento de primer acceso ya pintó su tarjeta para este recorrido. Se guarda al
   * mostrarla (no al responder), como el baseline: quien la ignora no la vuelve a ver.
   */
  readonly offered?: boolean;
}

export interface TourProgress {
  readonly schema: number;
  /** Versión del catálogo con el que se escribió: si cambia, el progreso no se reanuda. */
  readonly content: number;
  readonly tours: Readonly<Record<string, TourProgressEntry>>;
}

/** Almacén mínimo que necesita este módulo (`localStorage` o un doble en pruebas). */
export interface ProgressStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export function emptyProgress(content: number): TourProgress {
  return { schema: PROGRESS_SCHEMA_VERSION, content, tours: {} };
}

/**
 * Lee el progreso. Un documento ausente, ilegible, de otra versión de esquema o de otro contenido
 * se lee como vacío: preferimos perder el progreso antes que reanudar en un paso que ya no
 * significa lo mismo.
 */
export function readProgress(storage: ProgressStorage, content: number): TourProgress {
  let raw: string | null = null;
  try {
    raw = storage.getItem(PROGRESS_STORAGE_KEY);
  } catch {
    return emptyProgress(content);
  }
  if (raw === null) return emptyProgress(content);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyProgress(content);
  }
  if (typeof parsed !== 'object' || parsed === null) return emptyProgress(content);

  const document = parsed as Partial<TourProgress>;
  if (document.schema !== PROGRESS_SCHEMA_VERSION || document.content !== content) {
    return emptyProgress(content);
  }
  if (typeof document.tours !== 'object' || document.tours === null) return emptyProgress(content);

  const tours: Record<string, TourProgressEntry> = {};
  for (const [id, entry] of Object.entries(document.tours)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const candidate = entry as Partial<TourProgressEntry>;
    if (
      candidate.status !== 'paused' &&
      candidate.status !== 'finished' &&
      candidate.status !== 'skipped'
    ) {
      continue;
    }
    if (
      typeof candidate.step !== 'number' ||
      !Number.isInteger(candidate.step) ||
      candidate.step < 0
    ) {
      continue;
    }
    tours[id] =
      candidate.offered === true
        ? { status: candidate.status, step: candidate.step, offered: true }
        : { status: candidate.status, step: candidate.step };
  }
  return { schema: PROGRESS_SCHEMA_VERSION, content, tours };
}

/** Escribe el progreso; cuota llena o navegación privada no rompen el tutorial en curso. */
export function writeProgress(storage: ProgressStorage, progress: TourProgress): void {
  try {
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // El progreso se pierde al recargar; el tutorial sigue funcionando en memoria.
  }
}

export function clearProgress(storage: ProgressStorage): void {
  try {
    storage.removeItem(PROGRESS_STORAGE_KEY);
  } catch {
    // Igual que arriba: no hay nada que hacer y no es un error del operador.
  }
}

/** Devuelve el progreso con la entrada del recorrido fijada o eliminada (`null`). */
export function withEntry(
  progress: TourProgress,
  tourId: string,
  entry: TourProgressEntry | null,
): TourProgress {
  const tours = { ...progress.tours };
  if (entry === null) delete tours[tourId];
  else tours[tourId] = entry;
  return { ...progress, tours };
}

/**
 * Descarta lo que ya no se puede reanudar: recorridos que no están en el registro y pasos fuera
 * de rango (contenido acortado o reordenado). No recorta: elimina.
 */
export function pruneProgress(progress: TourProgress, registry: TourRegistry): TourProgress {
  const tours: Record<string, TourProgressEntry> = {};
  for (const [id, entry] of Object.entries(progress.tours)) {
    const tour = registry.tours.get(id);
    if (tour === undefined) continue;
    if (entry.step >= tour.steps.length) continue;
    tours[id] = entry;
  }
  return { ...progress, tours };
}

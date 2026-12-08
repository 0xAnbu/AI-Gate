/**
 * Carga y validación del contenido de los tutoriales.
 *
 * La validación es parte del producto: un tutorial con identificadores
 * duplicados, pasos sin título o markup peligroso no debe llegar a la pantalla.
 * El contenido es local y está versionado en el repositorio; el riesgo real es
 * que alguien pegue HTML con script, así que se rechaza en la carga.
 */

import raw from './content/tours.json';
import type { InventoryItem, Tour, TourContent } from './types';

const FORBIDDEN_MARKUP = [/<script/i, /<iframe/i, /\son[a-z]+\s*=/i, /javascript:/i];

export class TourContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TourContentError';
  }
}

function assertSafeMarkup(html: string, where: string): void {
  for (const pattern of FORBIDDEN_MARKUP) {
    if (pattern.test(html)) {
      throw new TourContentError(`${where}: markup no admitido (${pattern})`);
    }
  }
}

export function parseContent(source: unknown): TourContent {
  const data = source as Record<string, unknown>;
  if (!data || typeof data !== 'object') {
    throw new TourContentError('el contenido de tutoriales debe ser un objeto');
  }
  const tours = data.tours as Tour[] | undefined;
  if (!Array.isArray(tours) || tours.length === 0) {
    throw new TourContentError('el contenido no declara tutoriales');
  }

  const seenTour = new Set<string>();
  const seenStep = new Set<string>();
  for (const tour of tours) {
    if (!tour.id || seenTour.has(tour.id)) {
      throw new TourContentError(`tutorial duplicado o sin id: ${tour.id}`);
    }
    seenTour.add(tour.id);
    if (!tour.title || !tour.summary) {
      throw new TourContentError(`tutorial ${tour.id}: falta título o resumen`);
    }
    if (!Array.isArray(tour.steps) || tour.steps.length === 0) {
      throw new TourContentError(`tutorial ${tour.id}: sin pasos`);
    }
    for (const step of tour.steps) {
      if (!step.id || seenStep.has(step.id)) {
        throw new TourContentError(`paso duplicado o sin id en ${tour.id}: ${step.id}`);
      }
      seenStep.add(step.id);
      if (!step.title || !step.body) {
        throw new TourContentError(`paso ${step.id}: falta título o cuerpo`);
      }
      assertSafeMarkup(step.body, `paso ${step.id}`);
      if (step.note) {
        assertSafeMarkup(step.note, `nota de ${step.id}`);
      }
    }
  }

  assertSafeMarkup(String(data.real_action_notice ?? ''), 'aviso de acción real');

  return {
    contentFormat: Number(data.content_format ?? 1),
    storageKey: String(data.storage_key ?? 'aigate.tours.v1'),
    defaultView: String(data.default_view ?? 'trafico'),
    introTour: String(data.intro_tour ?? 'intro'),
    views: (data.views as Record<string, string>) ?? {},
    realActionNotice: String(data.real_action_notice ?? ''),
    inventory: (data.inventory as InventoryItem[]) ?? [],
    targets: (data.targets as Record<string, string[]>) ?? {},
    tours,
  };
}

let cached: TourContent | null = null;

/** Contenido validado, cargado una sola vez. */
export function tourContent(): TourContent {
  if (cached === null) {
    cached = parseContent(raw);
  }
  return cached;
}

export function tourById(id: string | null): Tour | null {
  if (!id) {
    return null;
  }
  return tourContent().tours.find((tour) => tour.id === id) ?? null;
}

/** Cobertura declarada: funcionalidades inventariadas y tutoriales disponibles. */
export function coverage(): { features: number; tours: number; steps: number; targets: number } {
  const content = tourContent();
  return {
    features: content.inventory.length,
    tours: content.tours.length,
    steps: content.tours.reduce((total, tour) => total + tour.steps.length, 0),
    targets: Object.keys(content.targets).length,
  };
}

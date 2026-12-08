/**
 * Catálogo de tutoriales publicado por el motor.
 *
 * El **contenido** llega en la entrega de contenido (pasos, textos y `covers`); esta entrega deja
 * el contrato cerrado: tipos, validación, registro, máquina de estados, posicionamiento y anclajes.
 * Un catálogo vacío es válido y no inventa tutoriales; el registro se construye igual, así que la
 * validación se ejecuta al cargar en cualquier caso.
 */

import { buildRegistry } from './registry';
import type { TourCatalog } from './types';

export const TOUR_CATALOG: TourCatalog = {
  version: 1,
  features: [],
  tours: [],
};

/** Registro validado del catálogo. Un catálogo incoherente revienta aquí, no al pintar. */
export const TOUR_REGISTRY = buildRegistry(TOUR_CATALOG);

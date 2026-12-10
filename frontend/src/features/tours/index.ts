/**
 * Superficie pública del motor de tutoriales.
 *
 * Lo que consumen el shell y el contenido: proveedor e hook, catálogo y registro, anclajes,
 * geometría y progreso. Las piezas internas (máquina, espera de objetivo) se exportan porque las
 * pruebas y la definición de contenido las usan directamente; ninguna otra parte de la consola las
 * necesita.
 */

export { TourProvider, useTour, type TourContextValue } from './TourProvider';
export { TourHelp } from './TourHelp';
export { TourOverlay, placementFor, type TourOverlayProps } from './TourOverlay';
export { TOUR_CATALOG, TOUR_REGISTRY } from './content';
export {
  BASELINE_FEATURE_IDS,
  BASELINE_TARGETS,
  BASELINE_TOURS,
  OWNER_SCOPE,
  PENDING_FEATURES,
  PENDING_STEPS,
  RECONCILIATION,
  type BaselineTarget,
  type BaselineTour,
  type OwnerTicket,
  type PendingStep,
} from './pending';
export { findAnchor, TOUR_ANCHORS, TOUR_ANCHOR_IDS, type TourAnchor } from './anchors';
export {
  buildRegistry,
  MAX_STEPS_PER_TOUR,
  routeForView,
  viewForPath,
  TourCatalogError,
  validateCatalog,
  type TourProblem,
  type TourProblemCode,
} from './registry';
export {
  CARD_GAP,
  CARD_HEIGHT_ESTIMATE,
  CARD_WIDTH,
  MIN_CARD_HEIGHT,
  MIN_CARD_WIDTH,
  overlapArea,
  placeCard,
  ringRect,
  SPOTLIGHT_PADDING,
  spotlightRects,
  VIEWPORT_MARGIN,
  type TourPlacement,
  type TourRect,
  type TourSide,
  type TourSize,
} from './placement';
export {
  awaitTourTarget,
  findTourTargets,
  isTourTargetVisible,
  measureTarget,
  scrollTargetIntoView,
  TARGET_POLL_MS,
  TARGET_TIMEOUT_MS,
  viewportSize,
  type TourTargetFailure,
  type TourTargetResult,
} from './targets';
export {
  commandForKey,
  INITIAL_SESSION,
  reduceSession,
  type KeyboardContext,
  type TourCommand,
  type TourPhase,
  type TourSession,
} from './machine';
export {
  clearProgress,
  emptyProgress,
  PROGRESS_SCHEMA_VERSION,
  PROGRESS_STORAGE_KEY,
  pruneProgress,
  readProgress,
  withEntry,
  writeProgress,
  type PersistedStatus,
  type ProgressStorage,
  type TourProgress,
  type TourProgressEntry,
} from './storage';
export {
  PRIVILEGED_ACTIONS,
  SAFE_STEP_ACTIONS,
  TOUR_POSITIONS,
  TOUR_REACHES,
  TOUR_STATUSES,
  TOUR_VIEWS,
  type PrivilegedAction,
  type SafeStepAction,
  type Tour,
  type TourCatalog,
  type TourFeature,
  type TourPosition,
  type TourRegistry,
  type TourStatus,
  type TourStep,
  type TourStepReach,
  type TourView,
} from './types';

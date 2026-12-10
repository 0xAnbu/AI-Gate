/**
 * Registro y validación del catálogo de tutoriales.
 *
 * El contenido es declarativo y se carga una vez; si algo no cuadra, se rechaza **al cargar** y no
 * en tiempo de ejecución del tutorial. Ese es el punto: un paso que apunta a un elemento que no
 * existe, a una ruta que no está o a una acción privilegiada no debe llegar nunca a la pantalla.
 *
 * `validateCatalog` devuelve todos los problemas encontrados (no el primero) para que un fallo de
 * contenido se arregle de una vez; `buildRegistry` los convierte en excepción.
 */

import { PAGES, RULES_TABS } from '../../app/navigation';
import { TOUR_ANCHOR_IDS, findAnchor } from './anchors';
import {
  PRIVILEGED_ACTIONS,
  SAFE_STEP_ACTIONS,
  TOUR_POSITIONS,
  TOUR_VIEWS,
  type Tour,
  type TourCatalog,
  type TourFeature,
  type TourPosition,
  type TourRegistry,
  type TourView,
} from './types';

/** Tope de pasos por recorrido (`tour.MAX_STEPS`): evita el monolito que el encargo prohíbe. */
export const MAX_STEPS_PER_TOUR = 18;

/** Ruta real de cada vista, tomada de la navegación del shell (una sola fuente de verdad). */
const ROUTE_BY_LABEL: Readonly<Record<string, string>> = Object.fromEntries(
  PAGES.map((page) => [page.label, page.path]),
);

const VIEW_LABEL: Readonly<Record<TourView, string>> = { trafico: 'Tráfico', reglas: 'Reglas' };

/** Vista → ruta declarada por la navegación. Una vista sin ruta no puede ser objetivo de un paso. */
export type ViewRoutes = Readonly<Partial<Record<TourView, string>>>;

export const VIEW_ROUTES: ViewRoutes = Object.fromEntries(
  TOUR_VIEWS.flatMap((view) => {
    const path = ROUTE_BY_LABEL[VIEW_LABEL[view]];
    return path === undefined ? [] : [[view, path]];
  }),
) as ViewRoutes;

/** Ruta del router que sirve una vista, o `undefined` si ninguna página la sirve. */
export function routeForView(view: TourView, routes: ViewRoutes = VIEW_ROUTES): string | undefined {
  return routes[view];
}

/**
 * Vista que sirve una ruta, para ofrecer el tutorial de la sección en la que está el operador.
 *
 * Gana la ruta más específica: `/reglas` sirve `reglas` y no cae en la raíz, y una ruta que
 * ninguna página declara (una página de «no encontrado») no tiene tutorial de sección.
 */
export function viewForPath(
  pathname: string,
  routes: ViewRoutes = VIEW_ROUTES,
): TourView | undefined {
  let found: { view: TourView; length: number } | undefined;
  for (const view of TOUR_VIEWS) {
    const route = routes[view];
    if (route === undefined) continue;
    const matches = pathname === route || (route !== '/' && pathname.startsWith(`${route}/`));
    if (!matches) continue;
    if (found === undefined || route.length > found.length) found = { view, length: route.length };
  }
  return found?.view;
}

const SAFE_ACTIONS: ReadonlySet<string> = new Set(SAFE_STEP_ACTIONS);
const PRIVILEGED: ReadonlySet<string> = new Set(PRIVILEGED_ACTIONS);
const POSITIONS: ReadonlySet<string> = new Set(TOUR_POSITIONS);
const TABS: ReadonlySet<string> = new Set(RULES_TABS.map((tab) => tab.id));

/** Códigos de rechazo; estables porque las pruebas y el informe los citan. */
export type TourProblemCode =
  | 'duplicate-tour-id'
  | 'duplicate-step-id'
  | 'missing-field'
  | 'unknown-view'
  | 'unknown-route'
  | 'unknown-tab'
  | 'tab-without-rules'
  | 'invalid-level'
  | 'invalid-position'
  | 'missing-steps'
  | 'too-many-steps'
  | 'section-view-mismatch'
  | 'unknown-target'
  | 'target-usage-mismatch'
  | 'intro-mismatch'
  | 'unknown-action'
  | 'privileged-action'
  | 'unknown-feature'
  | 'uncovered-feature'
  | 'offered-level'
  | 'invalid-version';

/** Un problema concreto del catálogo, con la ruta del dato que lo provoca. */
export interface TourProblem {
  readonly code: TourProblemCode;
  /** Ruta legible dentro del catálogo: `tours[i].steps[j].target`. */
  readonly path: string;
  readonly message: string;
}

/** El catálogo declarado no es coherente: se detecta antes de pintar nada. */
export class TourCatalogError extends Error {
  readonly problems: readonly TourProblem[];

  constructor(problems: readonly TourProblem[]) {
    super(problems.map((problem) => `${problem.path}: ${problem.message}`).join('; '));
    this.name = 'TourCatalogError';
    this.problems = problems;
  }
}

function text(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Incoherencias del catálogo. Lista vacía ⇔ catálogo publicable.
 *
 * Cada regla existe por un defecto real del motor candidato (PR #29): objetivos que no existían,
 * pasos con `position`/`await` inexistentes en el tipo, pestañas fuera de rango y cobertura
 * declarada sobre funcionalidades que nadie explicaba.
 */
export function validateCatalog(
  catalog: TourCatalog,
  routes: ViewRoutes = VIEW_ROUTES,
): TourProblem[] {
  const problems: TourProblem[] = [];
  const add = (code: TourProblemCode, path: string, message: string): void => {
    problems.push({ code, path, message });
  };

  if (!Number.isInteger(catalog.version) || catalog.version < 1) {
    add('invalid-version', 'version', 'la versión del contenido debe ser un entero positivo');
  }

  const featureIds = new Set<string>();
  catalog.features.forEach((feature, index) => {
    const path = `features[${index}]`;
    if (!text(feature.id)) add('missing-field', `${path}.id`, 'funcionalidad sin id');
    else if (featureIds.has(feature.id)) {
      add('duplicate-step-id', `${path}.id`, `funcionalidad repetida: ${feature.id}`);
    }
    featureIds.add(feature.id);
    if (!text(feature.label)) add('missing-field', `${path}.label`, 'funcionalidad sin rótulo');
    if (!TOUR_VIEWS.includes(feature.view)) {
      add('unknown-view', `${path}.view`, `vista desconocida: ${String(feature.view)}`);
    }
  });

  const covered = new Map<string, number>();
  for (const id of featureIds) covered.set(id, 0);

  const tourIds = new Set<string>();
  const stepIds = new Set<string>();
  const targetUsage = new Map<string, string[]>();

  catalog.tours.forEach((tour, tourIndex) => {
    const path = `tours[${tourIndex}]`;
    const label = text(tour.id) ? tour.id : path;

    if (!text(tour.id)) add('missing-field', `${path}.id`, 'recorrido sin id');
    else if (tourIds.has(tour.id))
      add('duplicate-tour-id', `${path}.id`, `recorrido repetido: ${tour.id}`);
    tourIds.add(tour.id);

    if (tour.level !== 1 && tour.level !== 2 && tour.level !== 3) {
      add('invalid-level', `${path}.level`, `${label}: el nivel debe ser 1, 2 o 3`);
    }
    for (const field of ['title', 'section', 'summary'] as const) {
      if (!text(tour[field])) add('missing-field', `${path}.${field}`, `${label}: falta ${field}`);
    }
    if (tour.view !== undefined) {
      if (!TOUR_VIEWS.includes(tour.view)) {
        add('unknown-view', `${path}.view`, `${label}: vista desconocida ${String(tour.view)}`);
      } else if (routeForView(tour.view, routes) === undefined) {
        add('unknown-route', `${path}.view`, `${label}: ninguna página sirve ${tour.view}`);
      }
    }
    if (tour.level === 2 && tour.view === undefined) {
      add('missing-field', `${path}.view`, `${label}: un tutorial de sección debe declarar vista`);
    }
    // `offered` es la declaración del baseline para el ofrecimiento de primer acceso
    // (`tour_runtime.js:376-405`): la intro y el tutorial de la sección, nunca un flujo de trabajo.
    if (tour.offered === true && tour.level === 3) {
      add(
        'offered-level',
        `${path}.offered`,
        `${label}: un flujo de trabajo no se ofrece al entrar; solo la intro y la sección`,
      );
    }
    if (tour.steps.length === 0) {
      add('missing-steps', `${path}.steps`, `${label}: sin pasos`);
    }
    if (tour.steps.length > MAX_STEPS_PER_TOUR) {
      add(
        'too-many-steps',
        `${path}.steps`,
        `${label}: ${tour.steps.length} pasos supera el máximo ${MAX_STEPS_PER_TOUR}`,
      );
    }

    tour.steps.forEach((step, stepIndex) => {
      const stepPath = `${path}.steps[${stepIndex}]`;
      const stepLabel = text(step.id) ? step.id : stepPath;

      if (!text(step.id)) add('missing-field', `${stepPath}.id`, 'paso sin id');
      else if (stepIds.has(step.id)) {
        add('duplicate-step-id', `${stepPath}.id`, `paso repetido en el catálogo: ${step.id}`);
      }
      stepIds.add(step.id);

      for (const field of ['title', 'body', 'section'] as const) {
        if (!text(step[field]))
          add('missing-field', `${stepPath}.${field}`, `${stepLabel}: falta ${field}`);
      }

      if (!TOUR_VIEWS.includes(step.view)) {
        add(
          'unknown-view',
          `${stepPath}.view`,
          `${stepLabel}: vista desconocida ${String(step.view)}`,
        );
      } else if (routeForView(step.view, routes) === undefined) {
        add('unknown-route', `${stepPath}.view`, `${stepLabel}: ninguna página sirve ${step.view}`);
      } else if (tour.level === 2 && tour.view !== undefined && step.view !== tour.view) {
        add(
          'section-view-mismatch',
          `${stepPath}.view`,
          `${stepLabel}: un tutorial de sección no puede saltar a ${step.view}`,
        );
      }

      if (step.tab !== undefined) {
        if (step.view !== 'reglas') {
          add('tab-without-rules', `${stepPath}.tab`, `${stepLabel}: solo Reglas tiene pestañas`);
        } else if (!TABS.has(step.tab)) {
          add(
            'unknown-tab',
            `${stepPath}.tab`,
            `${stepLabel}: pestaña desconocida ${String(step.tab)}`,
          );
        }
      }

      const position: TourPosition = step.position ?? 'auto';
      if (!POSITIONS.has(position)) {
        add(
          'invalid-position',
          `${stepPath}.position`,
          `${stepLabel}: posición desconocida ${String(step.position)}`,
        );
      }

      // Objetivo: o un anclaje declarado del shell, o la intro sin objetivo (solo donde el
      // original la tiene: los recorridos de nivel 1 con tarjeta centrada).
      if (step.target === null) {
        if (step.intro !== true) {
          add(
            'intro-mismatch',
            `${stepPath}.target`,
            `${stepLabel}: un paso sin objetivo debe ser de intro`,
          );
        }
        if (position !== 'center') {
          add(
            'intro-mismatch',
            `${stepPath}.position`,
            `${stepLabel}: la intro declara posición center`,
          );
        }
        if (tour.level !== 1) {
          add(
            'intro-mismatch',
            `${stepPath}.target`,
            `${stepLabel}: solo la introducción va sin objetivo`,
          );
        }
      } else {
        const anchor = findAnchor(step.target);
        if (!TOUR_ANCHOR_IDS.has(step.target) || anchor === undefined) {
          add(
            'unknown-target',
            `${stepPath}.target`,
            `${stepLabel}: anclaje sin declarar en el shell: ${step.target}`,
          );
        } else {
          if (step.intro === true) {
            add(
              'intro-mismatch',
              `${stepPath}.intro`,
              `${stepLabel}: un paso de intro no tiene objetivo`,
            );
          }
          const reach = step.reach ?? 'required';
          const expected = anchor.state === 'conditional' ? 'conditional' : 'required';
          if (reach !== expected) {
            add(
              'target-usage-mismatch',
              `${stepPath}.reach`,
              `${stepLabel}: «${step.target}» es ${anchor.state === 'conditional' ? 'condicional' : 'siempre visible'}, el paso declara ${reach}`,
            );
          }
          const used = targetUsage.get(step.target) ?? [];
          used.push(tour.id);
          targetUsage.set(step.target, used);
        }
      }

      for (const action of step.act ?? []) {
        if (PRIVILEGED.has(action)) {
          add(
            'privileged-action',
            `${stepPath}.act`,
            `${stepLabel}: «${action}» es una mutación privilegiada; el tutorial no la ejecuta`,
          );
        } else if (!SAFE_ACTIONS.has(action)) {
          add('unknown-action', `${stepPath}.act`, `${stepLabel}: acción desconocida ${action}`);
        }
      }

      for (const feature of step.covers ?? []) {
        if (!featureIds.has(feature)) {
          add(
            'unknown-feature',
            `${stepPath}.covers`,
            `${stepLabel}: funcionalidad desconocida ${feature}`,
          );
        } else {
          covered.set(feature, (covered.get(feature) ?? 0) + 1);
        }
      }
    });
  });

  for (const [id, times] of covered) {
    if (times === 0) add('uncovered-feature', 'features', `funcionalidad sin cubrir: ${id}`);
  }

  return problems;
}

/**
 * Registro validado. Falla con `TourCatalogError` si el catálogo no es publicable: no hay
 * registro parcial ni pasos desactivados en silencio.
 */
export function buildRegistry(catalog: TourCatalog): TourRegistry {
  const problems = validateCatalog(catalog);
  if (problems.length > 0) throw new TourCatalogError(problems);

  const tours = new Map<string, Tour>();
  const features = new Map<string, TourFeature>();
  const targetUsage = new Map<string, readonly string[]>();

  for (const feature of catalog.features) features.set(feature.id, feature);
  for (const tour of catalog.tours) {
    tours.set(tour.id, tour);
    for (const step of tour.steps) {
      if (step.target === null) continue;
      const used = targetUsage.get(step.target) ?? [];
      targetUsage.set(step.target, [...used, tour.id]);
    }
  }

  return { version: catalog.version, features, tours, targetUsage };
}

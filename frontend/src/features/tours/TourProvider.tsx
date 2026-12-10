/**
 * Proveedor del tutorial: pega la máquina de estados con el navegador.
 *
 * Responsabilidades, en orden de ejecución por paso:
 * 1. navegar a la vista y la pestaña que el paso necesita (una ruta, no una mutación);
 * 2. esperar el anclaje con plazo (`awaitTourTarget`), llevarlo a la vista y medirlo;
 * 3. sostener el estado del recorrido y persistir el progreso (solo `paused`/`finished`);
 * 4. traducir teclado (`Esc`, flechas) y pintar la interfaz del paso.
 *
 * Un objetivo que no aparece deja el paso en `missing`: la interfaz lo dice y ofrece reintentar o
 * salir. Nunca se omite un paso en silencio.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { paramForTab, tabFromParam } from '../../app/navigation';
import { TOUR_CATALOG } from './content';
import {
  INITIAL_SESSION,
  commandForKey,
  reduceSession,
  type TourCommand,
  type TourPhase,
  type TourSession,
} from './machine';
import {
  clearProgress,
  emptyProgress,
  pruneProgress,
  readProgress,
  withEntry,
  writeProgress,
  type ProgressStorage,
  type TourProgress,
} from './storage';
import { conditionFor } from './anchors';
import { nextOffer, OFFER_DELAY_MS } from './offer';
import { routeForView, buildRegistry, viewForPath } from './registry';
import { TourOverlay } from './TourOverlay';
import {
  awaitTourTarget,
  CONDITIONAL_TIMEOUT_MS,
  performTourAction,
  scrollTargetIntoView,
  type TourTargetFailure,
  type TourTargetResult,
} from './targets';
import { useTourGeometry } from './useTourGeometry';
import type { SafeStepAction, Tour, TourCatalog, TourStatus, TourStep } from './types';

/**
 * Fallo de resolución de un paso, con lo necesario para explicarlo: qué anclaje falta, de qué paso
 * y —si el paso es condicional— qué condición del shell no se cumple y qué acciones seguras se
 * intentaron. Un mensaje genérico deja al operador sin saber qué hacer.
 */
export interface TourStepFailure {
  readonly kind: TourTargetFailure;
  readonly target: string;
  readonly stepId: string;
  readonly stepTitle: string;
  readonly reach: 'required' | 'conditional';
  readonly condition?: string;
  readonly attempted: readonly SafeStepAction[];
}

export interface TourContextValue {
  readonly status: TourStatus;
  readonly phase: TourPhase;
  /** Recorrido en curso (o el último abierto, si está pausado o terminado). */
  readonly tour: Tour | null;
  readonly step: TourStep | null;
  /** Índice y total, en base 1 para la interfaz. */
  readonly stepNumber: number;
  readonly stepCount: number;
  /** Motivo del error de objetivo, con el paso y la condición que falta. */
  readonly failure: TourStepFailure | null;
  /** Recorridos disponibles, en el orden del catálogo. */
  readonly tours: readonly Tour[];
  readonly progress: TourProgress;
  /**
   * Recorrido que toca ofrecer al primer acceso (`tour_runtime.js:376-405`), o `null`. La tarjeta
   * no arranca nada: empezar es una decisión del operador.
   */
  readonly offer: Tour | null;
  /** Acepta el ofrecimiento: arranca ese recorrido por su primer paso. */
  acceptOffer: () => void;
  /** Descarta el ofrecimiento; la marca `offered` ya quedó guardada al pintarlo. */
  dismissOffer: () => void;
  /** Empieza un recorrido en el paso indicado (el centro de ayuda reanuda en el paso guardado). */
  start: (tourId: string, step?: number) => void;
  /** Reanuda donde se quedó, incluso después de recargar (progreso del navegador). */
  resume: () => void;
  next: () => void;
  previous: () => void;
  close: () => void;
  /** Borra el progreso guardado de todos los recorridos (el tutorial en curso se cierra). */
  reset: () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

export interface TourProviderProps {
  readonly children: ReactNode;
  /** Catálogo propio en pruebas; en la aplicación, el publicado por el motor. */
  readonly catalog?: TourCatalog;
  /** Almacén propio en pruebas; en la aplicación, `localStorage`. */
  readonly storage?: ProgressStorage;
  /** Plazo para que aparezca el objetivo de un paso; por defecto `TARGET_TIMEOUT_MS`. */
  readonly targetTimeoutMs?: number;
  /** Plazo de un paso `conditional`; por defecto `CONDITIONAL_TIMEOUT_MS`. */
  readonly conditionalTimeoutMs?: number;
}

function browserStorage(): ProgressStorage | null {
  try {
    return window.localStorage;
  } catch {
    // Navegación privada sin almacén: el tutorial funciona, el progreso no sobrevive.
    return null;
  }
}

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function TourProvider({
  children,
  catalog = TOUR_CATALOG,
  storage,
  targetTimeoutMs,
  conditionalTimeoutMs,
}: TourProviderProps) {
  const registry = useMemo(() => buildRegistry(catalog), [catalog]);
  const store = useMemo(() => storage ?? browserStorage(), [storage]);
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  const [progress, setProgress] = useState<TourProgress>(() =>
    store === null
      ? emptyProgress(registry.version)
      : pruneProgress(readProgress(store, registry.version), registry),
  );
  const progressRef = useRef(progress);
  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  const [session, dispatch] = useReducer(
    (state: TourSession, command: TourCommand) => reduceSession(state, command, registry.tours),
    INITIAL_SESSION,
  );
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [failure, setFailure] = useState<TourStepFailure | null>(null);
  const [offer, setOffer] = useState<Tour | null>(null);
  /** Descarte del operador: silencia el ofrecimiento hasta el próximo cambio de vista. */
  const offerSuspended = useRef(false);
  const { rect, viewport } = useTourGeometry(target);

  const tour = session.tourId === null ? null : (registry.tours.get(session.tourId) ?? null);
  const step = tour === null ? null : (tour.steps[session.step] ?? null);
  const wantedTab = step?.tab === undefined ? null : paramForTab(step.tab);
  const currentTab = paramForTab(tabFromParam(params.get('tab')));

  // 1 y 2: navegar, alcanzar el estado que el paso necesita y resolver el objetivo.
  useEffect(() => {
    if (session.status !== 'running' || session.phase !== 'locating' || step === null) {
      if (session.status !== 'running') {
        setTarget(null);
        setFailure(null);
      }
      return;
    }

    const route = routeForView(step.view);
    setFailure(null);
    setTarget(null);
    if (route !== undefined && location.pathname !== route) {
      navigate(route);
      return;
    }
    if (wantedTab !== null && currentTab !== wantedTab) {
      setParams({ tab: wantedTab });
      return;
    }

    if (step.target === null) {
      dispatch({ kind: 'located' });
      return;
    }

    const target = step.target;
    const conditional = (step.reach ?? 'required') === 'conditional';
    const timeout = conditional
      ? (conditionalTimeoutMs ?? CONDITIONAL_TIMEOUT_MS)
      : targetTimeoutMs;
    const controller = new AbortController();
    const attempted: SafeStepAction[] = [];

    /**
     * Resolución con alcance: un paso `conditional` no se queda esperando a que el operador
     * acierte. Primero se busca el anclaje; si no está, el motor ejecuta **sus propias acciones
     * seguras declaradas** (estado de vista, sin red ni mutación) y vuelve a buscar una vez. Lo que
     * no se hace nunca es omitir el paso: si sigue sin estar, se falla nombrando el paso y la
     * condición que falta.
     */
    async function resolve(): Promise<TourTargetResult> {
      const first = await awaitTourTarget(target, { signal: controller.signal, timeout });
      if (first.ok || !conditional) return first;
      const actions = (step?.act ?? []) as readonly SafeStepAction[];
      if (actions.length === 0) return first;
      let changed = false;
      for (const action of actions) {
        const acted = performTourAction(action);
        attempted.push(action);
        changed = acted || changed;
      }
      if (!changed) return first;
      // La acción cambia el estado de la vista y el objetivo suele llegar con datos: el paginador
      // aparece cuando MONITOR responde. Por eso la segunda espera usa el plazo completo y no el
      // de una condición ya presente.
      return awaitTourTarget(target, { signal: controller.signal, timeout: targetTimeoutMs });
    }

    void resolve().then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        scrollTargetIntoView(result.element, reducedMotion());
        setTarget(result.element);
        dispatch({ kind: 'located' });
        return;
      }
      setTarget(null);
      setFailure({
        kind: result.failure,
        target,
        stepId: step.id,
        stepTitle: step.title,
        reach: step.reach ?? 'required',
        condition: conditional ? conditionFor(target) : undefined,
        attempted,
      });
      dispatch({ kind: 'missing' });
    });
    return () => controller.abort();
  }, [
    session.status,
    session.phase,
    session.step,
    step,
    location.pathname,
    wantedTab,
    currentTab,
    targetTimeoutMs,
    conditionalTimeoutMs,
    navigate,
    setParams,
  ]);

  // La ubicación cambió (otra vista, otra pestaña): lo resuelto ya no vale y hay que volver a
  // medir. Se compara con la última ubicación vista para no re-disparar el ciclo en cada render.
  const lastLocation = useRef(`${location.pathname}${location.search}`);
  useEffect(() => {
    const key = `${location.pathname}${location.search}`;
    if (key === lastLocation.current) return;
    lastLocation.current = key;
    if (session.status === 'running') dispatch({ kind: 'locate' });
  }, [location.pathname, location.search, session.status]);

  // 3: persistir. `running` no se guarda nunca: recargar no reabre el tutorial solo.
  useEffect(() => {
    if (store === null || session.tourId === null) return;
    if (session.status !== 'paused' && session.status !== 'finished') return;
    const entry = { status: session.status, step: session.status === 'paused' ? session.step : 0 };
    const next = withEntry(progressRef.current, session.tourId, entry);
    progressRef.current = next;
    writeProgress(store, next);
    setProgress(next);
  }, [store, session.status, session.step, session.tourId]);

  // 4: teclado. `Esc` siempre sale; las flechas solo con el foco dentro de la tarjeta.
  useEffect(() => {
    if (session.status !== 'running') return;
    function onKeyDown(event: KeyboardEvent): void {
      const node = event.target;
      const insideCard = node instanceof Element && node.closest('[data-tour-card]') !== null;
      const typing =
        node instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName);
      const command = commandForKey(event.key, { insideCard, typing });
      if (command === null) return;
      event.preventDefault();
      dispatch(command);
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [session.status]);

  /**
   * Deja constancia de que el recorrido ya se ofreció. Se escribe al **pintar** la tarjeta, como el
   * baseline, así que ignorarla no la repite; el estado (`skipped` si aún no se empezó) y el paso
   * guardado se conservan.
   */
  const markOffered = useCallback(
    (tourId: string) => {
      const current = progressRef.current.tours[tourId];
      if (current?.offered === true) return;
      const next = withEntry(progressRef.current, tourId, {
        status: current?.status ?? 'skipped',
        step: current?.step ?? 0,
        offered: true,
      });
      progressRef.current = next;
      if (store !== null) writeProgress(store, next);
      setProgress(next);
    },
    [store],
  );

  // 5: ofrecimiento de primer acceso. Solo con el motor en reposo, una vez por vista, y el
  // operador decide: aceptar arranca el recorrido, descartar no arranca nada.
  useEffect(() => {
    offerSuspended.current = false;
  }, [location.pathname]);

  useEffect(() => {
    if (session.status !== 'not-started') {
      setOffer(null);
      return;
    }
    const timer = window.setTimeout(() => {
      if (offerSuspended.current) return;
      const candidate = nextOffer(registry, progressRef.current, viewForPath(location.pathname));
      if (candidate === null) return;
      markOffered(candidate.id);
      setOffer(candidate);
    }, OFFER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [session.status, location.pathname, registry, markOffered]);

  const acceptOffer = useCallback(() => {
    const candidate = offer;
    setOffer(null);
    offerSuspended.current = true;
    if (candidate !== null) dispatch({ kind: 'start', tourId: candidate.id });
  }, [offer]);

  const dismissOffer = useCallback(() => {
    setOffer(null);
    offerSuspended.current = true;
  }, []);

  const start = useCallback(
    (tourId: string, step?: number) =>
      dispatch(step === undefined ? { kind: 'start', tourId } : { kind: 'start', tourId, step }),
    [],
  );
  const next = useCallback(() => dispatch({ kind: 'next' }), []);
  const previous = useCallback(() => dispatch({ kind: 'previous' }), []);
  const close = useCallback(() => dispatch({ kind: 'close' }), []);

  const reset = useCallback(() => {
    if (store !== null) clearProgress(store);
    const empty = emptyProgress(registry.version);
    progressRef.current = empty;
    setProgress(empty);
    dispatch({ kind: 'close' });
  }, [store, registry.version]);

  const resume = useCallback(() => {
    if (session.status === 'paused') {
      dispatch({ kind: 'resume' });
      return;
    }
    const paused = Object.entries(progressRef.current.tours).find(
      ([, entry]) => entry.status === 'paused',
    );
    if (paused !== undefined) dispatch({ kind: 'start', tourId: paused[0], step: paused[1].step });
  }, [session.status]);

  const value = useMemo<TourContextValue>(
    () => ({
      status: session.status,
      phase: session.phase,
      tour,
      step,
      stepNumber: session.step + 1,
      stepCount: tour?.steps.length ?? 0,
      failure,
      tours: [...registry.tours.values()],
      progress,
      offer,
      acceptOffer,
      dismissOffer,
      start,
      resume,
      next,
      previous,
      close,
      reset,
    }),
    [
      session.status,
      session.step,
      session.phase,
      tour,
      step,
      failure,
      registry,
      progress,
      offer,
      acceptOffer,
      dismissOffer,
      start,
      resume,
      next,
      previous,
      close,
      reset,
    ],
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      {session.status === 'running' && step !== null && session.phase !== 'locating' ? (
        <TourOverlay
          step={step}
          stepNumber={session.step + 1}
          stepCount={tour?.steps.length ?? 0}
          targetRect={rect}
          viewport={viewport}
          failure={failure}
          onNext={next}
          onPrevious={previous}
          onClose={close}
          onRetry={() => dispatch({ kind: 'locate' })}
        />
      ) : null}
    </TourContext.Provider>
  );
}

/** Estado y controles del tutorial. Falla si se usa fuera del proveedor: no hay motor implícito. */
export function useTour(): TourContextValue {
  const value = useContext(TourContext);
  if (value === null) throw new Error('useTour() necesita <TourProvider> por encima');
  return value;
}

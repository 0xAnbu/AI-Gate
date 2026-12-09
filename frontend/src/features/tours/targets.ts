/**
 * Resolución del objetivo en el DOM real.
 *
 * Un paso nombra un `data-tour-id`; aquí se busca **ese atributo** (nunca un selector de framework
 * ni una clase generada), se comprueba que es un elemento único y visible, se lleva a la vista y se
 * mide. La espera está acotada: si en `TARGET_TIMEOUT_MS` no aparece, el motor entra en error
 * explícito. No hay omisión silenciosa.
 */

import type { TourRect } from './placement';
import type { SafeStepAction } from './types';

/** Plazo máximo para que aparezca el objetivo de un paso (4 s: cubre carga de datos local). */
export const TARGET_TIMEOUT_MS = 4000;

/**
 * Plazo de un paso `conditional`: el objetivo depende de un estado de la vista, así que no tiene
 * sentido esperar cuatro segundos a algo que puede no llegar. Primero se intenta alcanzar el
 * estado; si no aparece en este plazo, el motor lo dice nombrando la condición que falta.
 */
export const CONDITIONAL_TIMEOUT_MS = 1200;

/** Cadencia de sondeo mientras el objetivo no está. */
export const TARGET_POLL_MS = 50;

/** Por qué no hay objetivo: o no llegó a tiempo, o el id está duplicado en el DOM. */
export type TourTargetFailure = 'timeout' | 'duplicate';

export type TourTargetResult =
  | { readonly ok: true; readonly element: HTMLElement }
  | { readonly ok: false; readonly id: string; readonly failure: TourTargetFailure };

export interface AwaitTargetOptions {
  readonly timeout?: number;
  readonly interval?: number;
  readonly root?: ParentNode;
  readonly signal?: AbortSignal;
}

/** Todos los elementos que declaran el anclaje. Más de uno es un defecto del shell, no un empate. */
export function findTourTargets(id: string, root: ParentNode = document): HTMLElement[] {
  const selector = `[data-tour-id="${CSS.escape(id)}"]`;
  return Array.from(root.querySelectorAll<HTMLElement>(selector));
}

/**
 * Visible = se puede resaltar: tiene área y no está oculto por estilo.
 *
 * No se exige que esté dentro del viewport: un objetivo por debajo del pliegue es normal y el
 * motor lo lleva a la vista antes de medir.
 */
export function isTourTargetVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return true;
}

/** Rectángulo redondeado del elemento: subpíxeles producen costuras entre las bandas del foco. */
export function measureTarget(element: Element): TourRect {
  const rect = element.getBoundingClientRect();
  return {
    top: Math.round(rect.top),
    left: Math.round(rect.left),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/**
 * Lleva la vista al estado que un paso `conditional` necesita, con la acción segura que el propio
 * paso declara. Devuelve `true` si la acción cambió el estado de la vista (y por tanto merece otro
 * intento de resolución).
 *
 * Nada de esto escribe: `select-first-event` elige el primer evento del inspector, que es estado
 * local de la vista (el detalle se pinta con el evento elegido); `open-rule-editor` y
 * `close-rule-editor` piden a la vista que abra o cierre su diálogo de regla, que es estado de
 * vista y no toca el borrador (el alta solo ocurre si el operador pulsa «Añadir»). No hay petición
 * ni mutación. Si el control no está, devuelve `false` y el motor falla nombrando la condición en
 * vez de fingir que la alcanzó.
 */
export function performTourAction(action: SafeStepAction): boolean {
  switch (action) {
    case 'select-first-event': {
      const select = document.querySelector<HTMLSelectElement>('[data-testid="detail-event"]');
      if (select === null || select.disabled) return false;
      const option = Array.from(select.options).find((candidate) => candidate.value !== '');
      if (option === undefined) return false;
      // El setter nativo es el que React observa: asignar `value` a secas no dispara su `onChange`.
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter === undefined) return false;
      setter.call(select, option.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    case 'open-rule-editor':
    case 'close-rule-editor': {
      // La vista de Reglas escucha esta orden y abre o cierra su diálogo: el motor no importa
      // ninguna pantalla ni escribe nada. Sin oyente, la acción no cambia el estado.
      // La orden se entrega y el motor vuelve a esperar el anclaje: el diálogo lo monta React en el
      // siguiente render, así que medir el DOM aquí diría «no cambió» y el paso fallaría por llegar
      // un fotograma antes. Lo que se declara es que la acción se ejecutó.
      window.dispatchEvent(new CustomEvent(TOUR_ACTION_EVENT, { detail: { action } }));
      return true;
    }
  }
}

/** Nombre del evento con el que el motor pide un cambio de estado de vista a la pantalla. */
export const TOUR_ACTION_EVENT = 'aigate:tour-action';

/** Acción que pide el motor, para la pantalla que la ejecuta (`event.detail.action`). */
export interface TourActionDetail {
  readonly action: 'open-rule-editor' | 'close-rule-editor';
}

/** Tamaño del viewport de layout (`innerWidth/innerHeight`, sin barras de scroll). */
export function viewportSize(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

/**
 * Lleva el objetivo al centro de la vista si no está entero a la vista.
 *
 * `scrollIntoView` es nativo y respeta `scroll-margin`; se usa `smooth` salvo que el operador pida
 * movimiento reducido. jsdom no lo implementa, así que la ausencia no es un error.
 */
export function scrollTargetIntoView(element: Element, reducedMotion: boolean): void {
  if (typeof element.scrollIntoView !== 'function') return;
  element.scrollIntoView({
    block: 'center',
    inline: 'nearest',
    behavior: reducedMotion ? 'auto' : 'smooth',
  });
}

/**
 * Espera acotada a que el objetivo exista y sea visible.
 *
 * Devuelve `duplicate` en cuanto encuentra más de uno (no tiene sentido elegir uno al azar) y
 * `timeout` al agotar el plazo. La cancelación (`signal`) resuelve como `timeout` sin más
 * consecuencias: el paso que esperaba ya no existe.
 */
export function awaitTourTarget(
  id: string,
  options: AwaitTargetOptions = {},
): Promise<TourTargetResult> {
  const timeout = options.timeout ?? TARGET_TIMEOUT_MS;
  const interval = options.interval ?? TARGET_POLL_MS;
  const root = options.root ?? document;
  const { signal } = options;
  const deadline = Date.now() + timeout;
  const { promise, resolve } = Promise.withResolvers<TourTargetResult>();
  // Sondeo que se reprograma a sí mismo; la primera pasada es inmediata.
  let timer: ReturnType<typeof setTimeout> | undefined;

  const poll = (): void => {
    if (signal?.aborted === true) {
      resolve({ ok: false, id, failure: 'timeout' });
      return;
    }
    const found = findTourTargets(id, root);
    if (found.length > 1) {
      resolve({ ok: false, id, failure: 'duplicate' });
      return;
    }
    const [element] = found;
    if (element !== undefined && isTourTargetVisible(element)) {
      resolve({ ok: true, element });
      return;
    }
    if (Date.now() >= deadline) {
      resolve({ ok: false, id, failure: 'timeout' });
      return;
    }
    timer = setTimeout(poll, interval);
  };

  timer = setTimeout(poll, 0);

  // La cancelación resuelve como plazo agotado: el paso que esperaba ya no existe y el motor
  // ignora el resultado, pero nadie queda esperando una promesa que no se resuelve.
  signal?.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      resolve({ ok: false, id, failure: 'timeout' });
    },
    { once: true },
  );

  void promise.finally(() => clearTimeout(timer));
  return promise;
}

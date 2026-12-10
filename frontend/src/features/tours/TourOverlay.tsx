/**
 * Interfaz del tutorial: resaltado sobre el objetivo real y tarjeta junto a él.
 *
 * No es un modal: el fondo solo se oscurece **alrededor** del objetivo (cuatro bandas), de modo que
 * el elemento resaltado sigue visible y usable, y `Esc` siempre sale. La tarjeta es un `dialog`
 * con trampa de foco y región viva, pero sin `inert` sobre la página: el tutorial nunca deja al
 * operador atrapado.
 *
 * La tarjeta tiene tres partes: la cabecera (paso y sección), el cuerpo con scroll propio y la
 * fila de acciones **fija**. Así, cuando el hueco disponible junto al objetivo es corto y la
 * tarjeta tiene que encogerse, lo que se recorta es el texto (que se puede desplazar), nunca los
 * botones: un paso sin «Siguiente» visible sería un callejón sin salida.
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

import {
  CARD_HEIGHT_ESTIMATE,
  placeCard,
  ringRect,
  spotlightRects,
  type TourPlacement,
  type TourRect,
  type TourSize,
} from './placement';
import type { TourStep } from './types';
import type { TourStepFailure } from './TourProvider';
import styles from './TourOverlay.module.css';

export interface TourOverlayProps {
  readonly step: TourStep;
  /** Paso actual y total, para «Paso N de M». */
  readonly stepNumber: number;
  readonly stepCount: number;
  /** Rectángulo medido del objetivo; `null` en la intro o cuando el objetivo no está. */
  readonly targetRect: TourRect | null;
  readonly viewport: TourSize;
  /** Fallo de resolución con el paso y la condición que no se cumplió, si lo hay. */
  readonly failure: TourStepFailure | null;
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Colocación de la tarjeta: el rectángulo medido manda; la posición declarada por el paso es la
 * preferencia. Un paso `conditional` sin objetivo (o el fallo de uno `required`) usa la tarjeta
 * centrada, que es el mismo contrato que el `fallback: center` del baseline.
 */
export function placementFor(
  step: TourStep,
  targetRect: TourRect | null,
  viewport: TourSize,
  cardHeight: number,
): TourPlacement {
  const preferred = step.target === null ? 'center' : (step.position ?? 'auto');
  return placeCard(targetRect, { width: 0, height: cardHeight }, viewport, preferred);
}

/** Texto del error: nombra el paso, el anclaje y —si es condicional— la condición que falta. */
function failureText(failure: TourStepFailure): string {
  if (failure.kind === 'duplicate') {
    return `El anclaje «${failure.target}» está declarado más de una vez en la pantalla.`;
  }
  const head = `No encuentro el elemento «${failure.target}» del paso «${failure.stepTitle}».`;
  if (failure.condition === undefined) return `${head} No está en la vista actual.`;
  const attempted =
    failure.attempted.length === 0
      ? ''
      : ` El tutorial lo intentó con su acción segura (${failure.attempted.join(', ')}) y no bastó.`;
  return `${head} La vista no está en el estado que el paso necesita: ${failure.condition}.${attempted}`;
}

export function TourOverlay({
  step,
  stepNumber,
  stepCount,
  targetRect,
  viewport,
  failure,
  onNext,
  onPrevious,
  onClose,
  onRetry,
}: TourOverlayProps) {
  const card = useRef<HTMLDivElement | null>(null);
  const head = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const actions = useRef<HTMLDivElement | null>(null);
  // Alto real del contenido: se mide tras pintar y se vuelve a colocar. En jsdom no hay layout
  // (`scrollHeight` = 0), así que queda la estimación del runtime del baseline.
  const [cardHeight, setCardHeight] = useState(CARD_HEIGHT_ESTIMATE);
  // Hay más texto del que cabe: el cuerpo hace scroll y la tarjeta lo dice, en vez de recortar el
  // paso en silencio. Se recalcula al medir, al cambiar de paso y al desplazarse.
  const [moreBelow, setMoreBelow] = useState(false);
  const placement = placementFor(step, failure === null ? targetRect : null, viewport, cardHeight);
  const ring = failure === null && targetRect !== null ? ringRect(targetRect, viewport) : null;
  const shades =
    failure === null && targetRect !== null ? spotlightRects(targetRect, viewport) : [];

  // El foco entra en la tarjeta en cada paso: el anuncio de la región viva se oye y las flechas
  // funcionan sin que el operador tenga que buscar la tarjeta con el tabulador.
  useEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, [step.id]);

  /**
   * Medida del contenido natural: cabecera + cuerpo + acciones. Se repite cuando cambia el ancho
   * de la colocación (el texto puede pasar a más líneas), cuando llegan las fuentes o cuando algo
   * de dentro cambia de tamaño (`ResizeObserver`), de modo que la segunda pasada converge en vez de
   * quedarse con la estimación de 200 px.
   */
  useLayoutEffect(() => {
    const measure = (): void => {
      const natural =
        (head.current?.offsetHeight ?? 0) +
        (content.current?.scrollHeight ?? 0) +
        (actions.current?.offsetHeight ?? 0);
      if (natural > 0) setCardHeight(natural);
      const body = content.current;
      // 4 px de tolerancia: un subpíxel de redondeo no es contenido oculto.
      setMoreBelow(
        body === null ? false : body.scrollHeight - body.scrollTop - body.clientHeight > 4,
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    for (const node of [head.current, content.current, actions.current]) {
      if (node !== null) observer?.observe(node);
    }
    void document.fonts?.ready.then(measure).catch(() => undefined);
    return () => observer?.disconnect();
  }, [step.id, placement.width, targetRect, viewport, failure]);

  function containTab(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Tab') return;
    const node = card.current;
    if (node === null) return;
    const focusable = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || !node.contains(active))) {
      event.preventDefault();
      last.focus();
    }
  }

  return createPortal(
    <div className={styles.root} data-testid="tour-root">
      {shades.map((shade) => (
        <div
          key={`${shade.left}:${shade.top}`}
          className={styles.shade}
          data-testid="tour-shade"
          style={{ top: shade.top, left: shade.left, width: shade.width, height: shade.height }}
        />
      ))}
      {ring === null ? null : (
        <div
          className={styles.ring}
          data-testid="tour-ring"
          style={{ top: ring.top, left: ring.left, width: ring.width, height: ring.height }}
        />
      )}
      <div
        ref={card}
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
        tabIndex={-1}
        data-testid="tour-card"
        data-tour-card=""
        style={{
          top: placement.top,
          left: placement.left,
          width: placement.width,
          height: placement.height,
          maxHeight: placement.maxHeight,
        }}
        onKeyDown={containTab}
      >
        <div ref={head} className={styles.head}>
          <p
            className={styles.progress}
          >{`Paso ${stepNumber} de ${stepCount} · ${step.section}`}</p>
        </div>
        <div
          ref={content}
          className={styles.content}
          data-more={moreBelow ? 'true' : undefined}
          onScroll={(event) => {
            const body = event.currentTarget;
            setMoreBelow(body.scrollHeight - body.scrollTop - body.clientHeight > 4);
          }}
        >
          <h2 className={styles.title} id="tour-step-title">
            {step.title}
          </h2>
          <p className={styles.body}>{step.body}</p>
          {step.note === undefined ? null : <p className={styles.note}>{step.note}</p>}
          {step.interactive === true ? (
            <p className={styles.hint}>Puedes probarlo aquí: el tutorial no bloquea el control.</p>
          ) : null}
          {failure === null ? null : (
            <p className={styles.error} role="alert" data-testid="tour-error">
              {failureText(failure)}
            </p>
          )}
        </div>
        {moreBelow ? (
          <p className={styles.scrollHint} data-testid="tour-scroll-hint" aria-hidden="true">
            Hay más texto: desplázate para leerlo
          </p>
        ) : null}
        <div ref={actions} className={styles.actions} data-testid="tour-actions">
          {failure === null ? null : (
            <button type="button" className={styles.button} onClick={onRetry}>
              Reintentar
            </button>
          )}
          <button type="button" className={styles.button} onClick={onClose}>
            {failure === null ? 'Cerrar' : 'Salir del tutorial'}
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={onPrevious}
            disabled={stepNumber === 1 || failure !== null}
          >
            Anterior
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={onNext}
            disabled={failure !== null}
          >
            {stepNumber === stepCount ? 'Finalizar' : 'Siguiente'}
          </button>
        </div>
      </div>
      <p className={styles.live} role="status" aria-live="polite">
        {`Paso ${stepNumber} de ${stepCount}: ${step.title}`}
      </p>
    </div>,
    document.body,
  );
}

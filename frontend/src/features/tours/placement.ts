/**
 * Motor de posicionamiento: geometría pura, sin DOM.
 *
 * La tarjeta se coloca **junto** al objetivo (nunca encima de él) y siempre dentro del viewport.
 * Cuando el lado preferido no cabe se prueba el opuesto y luego los laterales; si ninguno llega al
 * mínimo, se elige el hueco mayor y la tarjeta se encoge (con scroll interno) para no invadir el
 * objetivo ni salirse de la pantalla. Esa es la garantía que las pruebas fijan a 1024×768 y
 * 1920×1080: caja dentro del viewport y área de intersección con el objetivo vacía.
 *
 * Las constantes vienen del runtime del baseline (`tour_runtime.js`): ancho de tarjeta 384, hueco
 * 16, relleno del resaltado 10 y margen de viewport 8.
 */

import type { TourPosition } from './types';

/** Rectángulo en coordenadas de viewport, como `getBoundingClientRect()`. */
export interface TourRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** Tamaño de la caja que se va a pintar. */
export interface TourSize {
  readonly width: number;
  readonly height: number;
}

/** Lado elegido; `center` solo para la intro o cuando no hay objetivo que respetar. */
export type TourSide = 'top' | 'bottom' | 'left' | 'right';

/** Colocación final: caja lista para `top/left/width/height` en `position: fixed`. */
export interface TourPlacement {
  readonly side: TourSide | 'center';
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  /** Tope de altura para que el contenido haga scroll en vez de desbordar el hueco. */
  readonly maxHeight: number;
}

/** Relleno del resaltado alrededor del objetivo (`pad = 10` en el runtime del baseline). */
export const SPOTLIGHT_PADDING = 10;

/** Separación entre objetivo y tarjeta (`gap = 16`). */
export const CARD_GAP = 16;

/** Margen mínimo con el borde del viewport (`8`). */
export const VIEWPORT_MARGIN = 8;

/**
 * Ancho de la tarjeta. El baseline usaba `Math.min(384, vw - 24)`; aquí son 460 porque las
 * instrucciones son el contenido que hay que leer y con 384 px los pasos largos ocupaban media
 * pantalla de alto útil.
 */
export const CARD_WIDTH = 460;

/** Mínimos por debajo de los cuales un lado no se considera «cómodo». */
export const MIN_CARD_WIDTH = 220;
export const MIN_CARD_HEIGHT = 96;

/** Alto de reserva cuando todavía no se ha medido la tarjeta (`offsetHeight || 200`). */
export const CARD_HEIGHT_ESTIMATE = 200;

/** Lados en el orden de reintento del baseline: abajo, arriba, izquierda, derecha. */
const RETRY_ORDER: readonly TourSide[] = ['bottom', 'top', 'right', 'left'];

const OPPOSITE: Readonly<Record<TourSide, TourSide>> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(high, low));
}

/** Área de intersección; 0 cuando no se tocan. Lo usan las pruebas y el motor de colocación. */
export function overlapArea(a: TourRect, b: TourRect): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width <= 0 || height <= 0 ? 0 : width * height;
}

/** Caja centrada en el viewport (intro sin objetivo y último recurso). */
function centered(card: TourSize, viewport: TourSize): TourPlacement {
  const width = Math.min(CARD_WIDTH, Math.max(viewport.width - 2 * VIEWPORT_MARGIN, 0));
  const height = Math.min(card.height, Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0));
  return {
    side: 'center',
    left: Math.round(
      clamp(
        (viewport.width - width) / 2,
        VIEWPORT_MARGIN,
        viewport.width - VIEWPORT_MARGIN - width,
      ),
    ),
    top: Math.round(
      clamp(
        (viewport.height - height) / 2,
        VIEWPORT_MARGIN,
        viewport.height - VIEWPORT_MARGIN - height,
      ),
    ),
    width: Math.round(width),
    height: Math.round(height),
    maxHeight: Math.round(height),
  };
}

/** Hueco libre a un lado del objetivo, sin contar el margen del viewport. */
interface Band {
  readonly side: TourSide;
  /** Dimensión del lado dominante: alto en vertical, ancho en horizontal. */
  readonly room: number;
  readonly width: number;
  readonly height: number;
}

function bandFor(side: TourSide, target: TourRect, viewport: TourSize): Band {
  const limitX = viewport.width - VIEWPORT_MARGIN;
  const limitY = viewport.height - VIEWPORT_MARGIN;
  switch (side) {
    case 'bottom': {
      const room = limitY - (target.top + target.height + CARD_GAP);
      return {
        side,
        room,
        width: limitX - VIEWPORT_MARGIN,
        height: Math.min(Math.max(room, 0), Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0)),
      };
    }
    case 'top': {
      const room = target.top - CARD_GAP - VIEWPORT_MARGIN;
      return {
        side,
        room,
        width: limitX - VIEWPORT_MARGIN,
        height: Math.min(Math.max(room, 0), Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0)),
      };
    }
    case 'left': {
      const room = target.left - CARD_GAP - VIEWPORT_MARGIN;
      return {
        side,
        room,
        width: Math.min(Math.max(room, 0), CARD_WIDTH),
        height: Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0),
      };
    }
    case 'right': {
      const room = limitX - (target.left + target.width + CARD_GAP);
      return {
        side,
        room,
        width: Math.min(Math.max(room, 0), CARD_WIDTH),
        height: Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0),
      };
    }
  }
}

function fits(band: Band, card: TourSize): boolean {
  const width = Math.min(CARD_WIDTH, band.width);
  const height = Math.min(card.height, band.height);
  // Hace falta ancho de tarjeta y altura para el cuerpo; si no, el lado no se considera cómodo.
  return width >= MIN_CARD_WIDTH && height >= MIN_CARD_HEIGHT && band.room > 0;
}

function boxOnSide(
  band: Band,
  card: TourSize,
  target: TourRect,
  viewport: TourSize,
): TourPlacement {
  const maxWidth = Math.max(Math.min(CARD_WIDTH, viewport.width - 2 * VIEWPORT_MARGIN), 0);
  const maxHeight = Math.max(viewport.height - 2 * VIEWPORT_MARGIN, 0);
  const vertical = band.side === 'top' || band.side === 'bottom';
  const width = Math.round(Math.min(maxWidth, band.width));
  const height = Math.round(Math.min(card.height, band.height, maxHeight));
  const top = Math.round(
    clamp(
      band.side === 'bottom'
        ? target.top + target.height + CARD_GAP
        : target.top - CARD_GAP - height,
      VIEWPORT_MARGIN,
      viewport.height - VIEWPORT_MARGIN - height,
    ),
  );
  const left = Math.round(
    clamp(
      band.side === 'right'
        ? target.left + target.width + CARD_GAP
        : target.left - CARD_GAP - width,
      VIEWPORT_MARGIN,
      viewport.width - VIEWPORT_MARGIN - width,
    ),
  );
  const centredTop = Math.round(
    clamp(
      target.top + target.height / 2 - height / 2,
      VIEWPORT_MARGIN,
      viewport.height - VIEWPORT_MARGIN - height,
    ),
  );
  const centredLeft = Math.round(
    clamp(
      target.left + target.width / 2 - width / 2,
      VIEWPORT_MARGIN,
      viewport.width - VIEWPORT_MARGIN - width,
    ),
  );
  return {
    side: band.side,
    top: vertical ? top : centredTop,
    left: vertical ? centredLeft : left,
    width,
    height,
    maxHeight: height,
  };
}

/**
 * Coloca la tarjeta junto al objetivo.
 *
 * `preferred` es el lado declarado por el paso: `auto` prueba abajo → arriba → izquierda →
 * derecha; un lado explícito va primero y luego su opuesto y el resto en el mismo orden. `center`
 * devuelve la tarjeta centrada (solo intro y último recurso, donde el solape es inevitable).
 */
export function placeCard(
  target: TourRect | null,
  card: TourSize,
  viewport: TourSize,
  preferred: TourPosition = 'auto',
): TourPlacement {
  if (target === null || preferred === 'center') return centered(card, viewport);

  const order: TourSide[] =
    preferred === 'auto'
      ? [...RETRY_ORDER]
      : [
          preferred,
          OPPOSITE[preferred],
          ...RETRY_ORDER.filter((side) => side !== preferred && side !== OPPOSITE[preferred]),
        ];

  const bands = order.map((side) => bandFor(side, target, viewport));
  const fitting = bands.find((band) => fits(band, card));
  if (fitting !== undefined) return boxOnSide(fitting, card, target, viewport);

  // Sin hueco cómodo: el mayor disponible (comparado en el eje propio de cada lado, con el orden
  // de reintento como desempate) y la tarjeta se encoge para no invadir el objetivo.
  const usable = bands.filter((band) => band.room > 0);
  if (usable.length === 0) {
    // El objetivo ocupa el viewport entero salvo franjas que el hueco se come: no existe una caja
    // que quepa fuera de él. Se devuelve la tarjeta centrada, que es el único sitio donde cabe y
    // donde sigue siendo legible; el resaltado mantiene el objetivo a la vista.
    return centered(card, viewport);
  }
  const widest = usable.reduce((best, band) => (band.room > best.room ? band : best));
  return boxOnSide(widest, card, target, viewport);
}

/** Rectángulo del resaltado: el del objetivo con el relleno del runtime, recortado al viewport. */
export function ringRect(target: TourRect, viewport: TourSize): TourRect {
  const left = Math.round(Math.max(target.left - SPOTLIGHT_PADDING, 0));
  const top = Math.round(Math.max(target.top - SPOTLIGHT_PADDING, 0));
  const right = Math.round(
    Math.min(target.left + target.width + SPOTLIGHT_PADDING, viewport.width),
  );
  const bottom = Math.round(
    Math.min(target.top + target.height + SPOTLIGHT_PADDING, viewport.height),
  );
  return { left, top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}

/**
 * Las **cuatro** bandas opacas que dejan el objetivo a la vista.
 *
 * Rectángulos en lugar de `box-shadow`/`clip-path`: el oscurecido no depende del contexto de
 * apilamiento del objetivo, así que resaltar un elemento dentro de un `transform` o un `z-index`
 * ajeno sigue funcionando, y el resto de la pantalla queda inerte sin cubrir lo resaltado.
 */
export function spotlightRects(target: TourRect, viewport: TourSize): readonly TourRect[] {
  const ring = ringRect(target, viewport);
  const below = Math.max(viewport.height - (ring.top + ring.height), 0);
  const right = Math.max(viewport.width - (ring.left + ring.width), 0);
  return [
    { left: 0, top: 0, width: viewport.width, height: ring.top },
    { left: 0, top: ring.top + ring.height, width: viewport.width, height: below },
    { left: 0, top: ring.top, width: ring.left, height: ring.height },
    { left: ring.left + ring.width, top: ring.top, width: right, height: ring.height },
  ].filter((rect) => rect.width > 0 && rect.height > 0) as readonly TourRect[];
}

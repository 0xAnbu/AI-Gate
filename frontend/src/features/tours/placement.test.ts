import { describe, expect, it } from 'vitest';

import {
  CARD_GAP,
  CARD_WIDTH,
  MIN_CARD_HEIGHT,
  MIN_CARD_WIDTH,
  overlapArea,
  placeCard,
  ringRect,
  SPOTLIGHT_PADDING,
  spotlightRects,
  VIEWPORT_MARGIN,
  type TourRect,
  type TourSize,
} from './placement';
import type { TourPosition } from './types';

/** Los dos tamaños que fija el ticket. */
const VIEWPORTS: readonly TourSize[] = [
  { width: 1024, height: 768 },
  { width: 1920, height: 1080 },
];

const DESKTOP_CARD: TourSize = { width: 384, height: 220 };

function box(placement: { top: number; left: number; width: number; height: number }): TourRect {
  return placement;
}

/** Casos sintéticos con nombre: cada uno es una situación real del shell. */
const TARGETS: readonly { readonly name: string; readonly rect: TourRect }[] = [
  { name: 'centrado pequeño', rect: { top: 300, left: 400, width: 240, height: 120 } },
  { name: 'pegado arriba', rect: { top: 0, left: 120, width: 320, height: 80 } },
  { name: 'pegado abajo', rect: { top: 688, left: 120, width: 320, height: 80 } },
  { name: 'pegado a la izquierda', rect: { top: 200, left: 0, width: 120, height: 160 } },
  { name: 'pegado a la derecha', rect: { top: 200, left: 904, width: 120, height: 160 } },
  { name: 'esquina superior izquierda', rect: { top: 10, left: 10, width: 60, height: 30 } },
  { name: 'barra lateral alta', rect: { top: 40, left: 8, width: 220, height: 600 } },
  { name: 'tabla ancha y baja', rect: { top: 400, left: 40, width: 900, height: 120 } },
  { name: 'objetivo casi completo', rect: { top: 20, left: 20, width: 984, height: 700 } },
];

const POSITIONS: readonly TourPosition[] = ['auto', 'top', 'bottom', 'left', 'right'];

describe('colocación de la tarjeta', () => {
  for (const viewport of VIEWPORTS) {
    const label = `${viewport.width}x${viewport.height}`;

    it(`mantiene la tarjeta dentro del viewport y fuera del objetivo (${label})`, () => {
      for (const { name, rect } of TARGETS) {
        for (const position of POSITIONS) {
          const placement = placeCard(rect, DESKTOP_CARD, viewport, position);
          const painted = box(placement);
          const where = `${name} · ${position}`;

          expect(painted.left, where).toBeGreaterThanOrEqual(0);
          expect(painted.top, where).toBeGreaterThanOrEqual(0);
          expect(painted.left + painted.width, where).toBeLessThanOrEqual(viewport.width);
          expect(painted.top + painted.height, where).toBeLessThanOrEqual(viewport.height);
          expect(painted.width, where).toBeGreaterThan(0);
          expect(painted.height, where).toBeGreaterThan(0);
          expect(overlapArea(painted, rect), where).toBe(0);
        }
      }
    });
  }

  it('prefiere el lado pedido cuando hay hueco', () => {
    const viewport = { width: 1920, height: 1080 };
    const target = { top: 500, left: 700, width: 300, height: 100 };

    expect(placeCard(target, DESKTOP_CARD, viewport, 'bottom').side).toBe('bottom');
    expect(placeCard(target, DESKTOP_CARD, viewport, 'top').side).toBe('top');
    expect(placeCard(target, DESKTOP_CARD, viewport, 'right').side).toBe('right');
    expect(placeCard(target, DESKTOP_CARD, viewport, 'left').side).toBe('left');
    expect(placeCard(target, DESKTOP_CARD, viewport, 'auto').side).toBe('bottom');
  });

  it('voltea al lado opuesto cuando el preferido no cabe, y deja el hueco exacto', () => {
    const viewport = { width: 1024, height: 768 };
    const low = { top: 700, left: 300, width: 200, height: 60 };

    const placement = placeCard(low, DESKTOP_CARD, viewport, 'bottom');
    expect(placement.side).toBe('top');
    expect(placement.top + placement.height).toBe(low.top - CARD_GAP);

    const high = { top: 4, left: 300, width: 200, height: 60 };
    const flipped = placeCard(high, DESKTOP_CARD, viewport, 'top');
    expect(flipped.side).toBe('bottom');
    expect(flipped.top).toBe(high.top + high.height + CARD_GAP);
  });

  it('pasa a un lateral cuando no hay hueco arriba ni abajo', () => {
    const viewport = { width: 1920, height: 1080 };
    // El objetivo ocupa todo el alto salvo una franja a la izquierda y a la derecha.
    const target = { top: 0, left: 400, width: 600, height: 1080 };
    const placement = placeCard(target, DESKTOP_CARD, viewport, 'auto');

    expect(['left', 'right']).toContain(placement.side);
    // La tarjeta nunca es más ancha que el hueco ni que su ancho de diseño, y no invade el objetivo.
    expect(placement.width).toBeLessThanOrEqual(CARD_WIDTH);
    expect(placement.left + placement.width).toBeLessThanOrEqual(viewport.width - VIEWPORT_MARGIN);
    expect(overlapArea(placement, target)).toBe(0);
  });

  it('no separa la tarjeta del borde: la recorta al margen del viewport', () => {
    const viewport = { width: 1024, height: 768 };
    const corner = { top: 600, left: 900, width: 124, height: 60 };
    const placement = placeCard(corner, DESKTOP_CARD, viewport, 'bottom');

    expect(placement.left).toBe(viewport.width - VIEWPORT_MARGIN - placement.width);
    expect(placement.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
  });

  it('centra la tarjeta cuando el paso no tiene objetivo o pide el centro', () => {
    const viewport = { width: 1024, height: 768 };
    const centered = placeCard(null, DESKTOP_CARD, viewport, 'auto');
    expect(centered.side).toBe('center');
    expect(centered.left).toBe(Math.round((viewport.width - centered.width) / 2));

    const explicit = placeCard(
      { top: 100, left: 100, width: 80, height: 40 },
      DESKTOP_CARD,
      viewport,
      'center',
    );
    expect(explicit.side).toBe('center');
  });

  it('encoge la tarjeta cuando el objetivo deja menos hueco que el mínimo', () => {
    const viewport = { width: 1024, height: 768 };
    // Objetivo que tapa el centro y los dos laterales: solo quedan 76 px arriba y 84 px abajo.
    const tall = { top: 100, left: 0, width: 1024, height: 560 };
    const placement = placeCard(tall, DESKTOP_CARD, viewport, 'bottom');

    expect(placement.side).toBe('bottom');
    expect(placement.height).toBe(84);
    expect(placement.height).toBeLessThan(MIN_CARD_HEIGHT);
    expect(overlapArea(placement, tall)).toBe(0);
  });

  it('nunca devuelve medidas fraccionarias: las costuras del foco se ven', () => {
    const viewport = { width: 1024, height: 768 };
    const target = { top: 10.6, left: 20.2, width: 100.4, height: 40.9 };
    const placement = placeCard(target, DESKTOP_CARD, viewport, 'bottom');

    for (const value of [placement.top, placement.left, placement.width, placement.height]) {
      expect(Number.isInteger(value)).toBe(true);
    }
  });

  it('declara el caso degenerado: objetivo que llena el viewport, tarjeta centrada', () => {
    const viewport = { width: 1024, height: 768 };
    // 728 px de alto + 16 de hueco + 8 de margen no dejan franja vertical; los laterales tampoco.
    const target = { top: 20, left: 20, width: 984, height: 728 };
    const placement = placeCard(target, DESKTOP_CARD, viewport, 'auto');

    expect(placement.side).toBe('center');
    expect(placement.width).toBeGreaterThanOrEqual(MIN_CARD_WIDTH);
    expect(placement.left).toBeGreaterThanOrEqual(0);
    expect(placement.left + placement.width).toBeLessThanOrEqual(viewport.width);
  });

  it('mantiene el ancho mínimo de tarjeta aunque el hueco lateral sea estrecho', () => {
    const viewport = { width: 1024, height: 768 };
    const target = { top: 0, left: 0, width: 1024, height: 700 };
    const placement = placeCard(target, DESKTOP_CARD, viewport, 'left');

    expect(placement.width).toBeGreaterThanOrEqual(MIN_CARD_WIDTH);
    expect(placement.height).toBeGreaterThan(0);
    expect(overlapArea(placement, target)).toBe(0);
  });
});

describe('resaltado', () => {
  it('envuelve el objetivo con el relleno del runtime y recorta al viewport', () => {
    const viewport = { width: 1024, height: 768 };
    const target = { top: 300, left: 400, width: 200, height: 80 };
    const ring = ringRect(target, viewport);

    expect(ring).toEqual({
      left: target.left - SPOTLIGHT_PADDING,
      top: target.top - SPOTLIGHT_PADDING,
      width: target.width + 2 * SPOTLIGHT_PADDING,
      height: target.height + 2 * SPOTLIGHT_PADDING,
    });

    const corner = ringRect({ top: 0, left: 0, width: 40, height: 20 }, viewport);
    expect(corner.left).toBe(0);
    expect(corner.top).toBe(0);
  });

  it('deja cuatro bandas que no tocan el objetivo y cubren el resto del viewport', () => {
    const viewport = { width: 1024, height: 768 };
    const target = { top: 300, left: 400, width: 200, height: 80 };
    const shades = spotlightRects(target, viewport);

    expect(shades).toHaveLength(4);
    for (const shade of shades) {
      expect(overlapArea(shade, ringRect(target, viewport))).toBe(0);
      expect(shade.left).toBeGreaterThanOrEqual(0);
      expect(shade.top).toBeGreaterThanOrEqual(0);
      expect(shade.left + shade.width).toBeLessThanOrEqual(viewport.width);
      expect(shade.top + shade.height).toBeLessThanOrEqual(viewport.height);
    }

    const area = shades.reduce((total, shade) => total + shade.width * shade.height, 0);
    const ring = ringRect(target, viewport);
    expect(area).toBe(viewport.width * viewport.height - ring.width * ring.height);
  });

  it('no pinta bandas de tamaño cero cuando el objetivo ocupa todo el ancho', () => {
    const viewport = { width: 1024, height: 768 };
    const target = { top: 200, left: 0, width: 1024, height: 200 };
    const shades = spotlightRects(target, viewport);

    // Solo quedan la banda superior y la inferior: las laterales serían de ancho 0.
    expect(shades).toHaveLength(2);
    expect(shades.every((shade) => shade.width > 0 && shade.height > 0)).toBe(true);
  });
});

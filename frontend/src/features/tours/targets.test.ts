import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  awaitTourTarget,
  findTourTargets,
  isTourTargetVisible,
  measureTarget,
  scrollTargetIntoView,
  TARGET_TIMEOUT_MS,
} from './targets';

function anchor(id: string): HTMLDivElement {
  const element = document.createElement('div');
  element.dataset.tourId = id;
  return element;
}

/** jsdom no calcula layout: el rectángulo se simula, que es como lo vería el motor. */
function withRect(
  element: HTMLElement,
  rect: { top: number; left: number; width: number; height: number },
): void {
  element.getBoundingClientRect = () =>
    ({
      ...rect,
      x: rect.left,
      y: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => rect,
    }) as DOMRect;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('búsqueda del anclaje', () => {
  it('encuentra los elementos por `data-tour-id` y no por clases ni orden', () => {
    document.body.appendChild(anchor('topbar-chips'));
    document.body.appendChild(anchor('page-hero'));

    expect(findTourTargets('page-hero').map((element) => element.dataset.tourId)).toEqual([
      'page-hero',
    ]);
    expect(findTourTargets('no-existe')).toEqual([]);
  });

  it('mide el rectángulo redondeado: los subpíxeles dejan costuras en el foco', () => {
    const element = anchor('page-hero');
    withRect(element, { top: 10.4, left: 20.6, width: 100.5, height: 40.2 });

    expect(measureTarget(element)).toEqual({ top: 10, left: 21, width: 101, height: 40 });
  });

  it('considera invisible un elemento sin área o con estilo que lo oculta', () => {
    const empty = anchor('events-panel');
    withRect(empty, { top: 0, left: 0, width: 0, height: 0 });
    expect(isTourTargetVisible(empty)).toBe(false);

    const hidden = anchor('events-panel');
    withRect(hidden, { top: 0, left: 0, width: 100, height: 40 });
    hidden.style.visibility = 'hidden';
    expect(isTourTargetVisible(hidden)).toBe(false);

    const shown = anchor('events-panel');
    withRect(shown, { top: 0, left: 0, width: 100, height: 40 });
    expect(isTourTargetVisible(shown)).toBe(true);
  });

  it('lleva el objetivo a la vista con movimiento reducido cuando se pide', () => {
    const element = anchor('events-table');
    const scrollIntoView = vi.fn();
    element.scrollIntoView = scrollIntoView;

    scrollTargetIntoView(element, true);
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'center',
      inline: 'nearest',
      behavior: 'auto',
    });

    scrollTargetIntoView(element, false);
    expect(scrollIntoView).toHaveBeenLastCalledWith(
      expect.objectContaining({ behavior: 'smooth' }),
    );
  });

  it('no falla si el navegador no implementa `scrollIntoView` (jsdom)', () => {
    const element = anchor('events-table');
    Object.defineProperty(element, 'scrollIntoView', { value: undefined, writable: true });
    expect(() => scrollTargetIntoView(element, true)).not.toThrow();
  });
});

describe('espera acotada del objetivo', () => {
  it('resuelve en cuanto el objetivo aparece', async () => {
    vi.useFakeTimers();
    const pending = awaitTourTarget('page-hero', { timeout: 500, interval: 20 });

    document.body.appendChild(anchor('page-hero'));
    withRect(document.querySelector('[data-tour-id="page-hero"]') as HTMLElement, {
      top: 0,
      left: 0,
      width: 10,
      height: 10,
    });

    await vi.advanceTimersByTimeAsync(40);
    const result = await pending;
    expect(result.ok).toBe(true);
  });

  it('falla explícitamente al agotar el plazo en vez de omitir el paso', async () => {
    vi.useFakeTimers();
    const pending = awaitTourTarget('detail-panel', { timeout: 200, interval: 20 });

    await vi.advanceTimersByTimeAsync(400);
    await expect(pending).resolves.toEqual({
      ok: false,
      id: 'detail-panel',
      failure: 'timeout',
    });
    expect(TARGET_TIMEOUT_MS).toBe(4000);
  });

  it('trata un id duplicado en el DOM como defecto del shell, no como empate', async () => {
    document.body.appendChild(anchor('events-table'));
    document.body.appendChild(anchor('events-table'));

    const result = await awaitTourTarget('events-table', { timeout: 100, interval: 10 });
    expect(result).toEqual({ ok: false, id: 'events-table', failure: 'duplicate' });
  });

  it('un elemento presente pero invisible agota el plazo', async () => {
    vi.useFakeTimers();
    const hidden = anchor('events-filters');
    withRect(hidden, { top: 0, left: 0, width: 0, height: 0 });
    document.body.appendChild(hidden);

    const pending = awaitTourTarget('events-filters', { timeout: 100, interval: 10 });
    await vi.advanceTimersByTimeAsync(200);

    await expect(pending).resolves.toEqual({
      ok: false,
      id: 'events-filters',
      failure: 'timeout',
    });
  });

  it('cancelar la espera resuelve sin dejar promesas colgadas', async () => {
    const controller = new AbortController();
    const pending = awaitTourTarget('replay-panel', {
      timeout: 1000,
      interval: 10,
      signal: controller.signal,
    });

    controller.abort();
    await expect(pending).resolves.toEqual({
      ok: false,
      id: 'replay-panel',
      failure: 'timeout',
    });
  });

  it('una señal ya cancelada no llega a sondear', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await awaitTourTarget('replay-panel', {
      timeout: 1000,
      interval: 10,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, id: 'replay-panel', failure: 'timeout' });
  });
});

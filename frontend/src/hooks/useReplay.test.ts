import { act, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useReplay, type ReplayController, type ReplayOptions } from './useReplay';

/**
 * Estado y reloj del replay (`traffic._replay`).
 *
 * El reloj monótono se inyecta y los fotogramas del navegador son temporizadores falsos: la
 * posición se afirma en segundos exactos, sin esperas reales. Cada prueba puede ocultar la pestaña
 * para comprobar que **no** queda trabajo programado y que al volver la posición es la del
 * instante real, que es el defecto `R-LOW-2` de la revisión de T06.
 */

/** Reloj monótono controlado: milisegundos desde el arranque de la prueba. */
let clock = 0;
const now = (): number => clock;

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/**
 * Monta el hook contando sus renders: cada render es, como mucho, una posición publicada.
 *
 * Es la unidad con la que se mide la cadencia: la vista pide un fotograma por posición publicada,
 * así que «renders por segundo» y «peticiones por segundo» son la misma cifra.
 */
function useCountedReplay(options: ReplayOptions): { count: number; replay: ReplayController } {
  const count = useRef(0);
  count.current += 1;
  return { count: count.current, replay: useReplay(options) };
}

/** Avanza reloj y fotogramas a la vez, como haría el navegador con la pestaña visible. */
function advance(ms: number): void {
  act(() => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  clock = 0;
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('cadencia del fotograma (un tic por segundo, no uno por fotograma)', () => {
  it('tres segundos de reproducción publican como mucho una posición por segundo', () => {
    const { result } = renderHook(() => useCountedReplay({ sourceKey: 'fixture:a', now }));
    const mounted = result.current.count;

    act(() => result.current.replay.start());
    advance(3100);

    // Montaje + arranque + tres tics (segundos 1, 2 y 3). Con el bucle publicando por fotograma
    // del navegador serían ~190 renders (y ~190 peticiones) en los mismos 3 s.
    expect(result.current.count - mounted).toBeLessThanOrEqual(5);
    // La posición es la del instante muestreado, no un múltiplo del tic: no hay deriva acumulada.
    expect(result.current.replay.position).toBe(15.5);
  });

  it('en pausa no se publica ninguna posición más', () => {
    const { result } = renderHook(() => useCountedReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.replay.start());
    advance(2000);
    act(() => result.current.replay.pause());
    const paused = result.current.count;

    advance(5000);
    expect(result.current.count).toBe(paused);
    expect(result.current.replay.position).toBe(10);
  });

  it('cambiar la velocidad recoloca la posición y mantiene la cadencia de un tic por segundo', () => {
    const { result } = renderHook(() => useCountedReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.replay.start());
    advance(2000);
    const before = result.current.count;

    act(() => result.current.replay.setSpeed('20×'));
    expect(result.current.replay.position).toBe(40);

    advance(1000);
    // Un solo tic más (el del segundo 3), no uno por fotograma.
    expect(result.current.count - before).toBeLessThanOrEqual(2);
    expect(result.current.replay.position).toBe(60);
  });

  it('volver a la pestaña no produce una ráfaga: una posición, la del instante real', () => {
    const { result } = renderHook(() => useCountedReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.replay.start());
    advance(1000);
    setVisibility('hidden');
    advance(6000);
    const hidden = result.current.count;

    setVisibility('visible');
    expect(result.current.count - hidden).toBeLessThanOrEqual(2);
    expect(result.current.replay.position).toBe(35);
  });
});

describe('reloj del replay', () => {
  it('arranca en el instante 0, en pausa y a la velocidad del baseline', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    expect(result.current.playing).toBe(false);
    expect(result.current.position).toBe(0);
    expect(result.current.speedLabel).toBe('5×');
    expect(result.current.speed).toBe(5);
  });

  it('iniciar avanza la posición con el reloj y la velocidad', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    expect(result.current.playing).toBe(true);
    expect(result.current.position).toBe(0);

    advance(2000);
    expect(result.current.position).toBe(10);
  });

  it('pausar congela la posición: el reloj deja de contar aunque pase el tiempo', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(2000);
    act(() => result.current.pause());

    expect(result.current.playing).toBe(false);
    expect(result.current.position).toBe(10);

    advance(5000);
    expect(result.current.position).toBe(10);
  });

  it('reanudar sigue desde la posición pausada, no desde cero', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(1000);
    act(() => result.current.pause());
    act(() => result.current.start());
    advance(1000);

    expect(result.current.position).toBe(10);
  });

  it('reiniciar vuelve al instante 0 y deja el reloj parado', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(2000);
    act(() => result.current.reset());

    expect(result.current.playing).toBe(false);
    expect(result.current.position).toBe(0);
    advance(3000);
    expect(result.current.position).toBe(0);
  });

  it('la velocidad multiplica la posición y se aplica al instante actual', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(2000);
    expect(result.current.position).toBe(10);

    act(() => result.current.setSpeed('20×'));
    expect(result.current.speed).toBe(20);
    // El baseline recompone la posición con la velocidad nueva sobre el tiempo transcurrido.
    expect(result.current.position).toBe(40);

    advance(1000);
    expect(result.current.position).toBe(60);
  });

  it('el final del fotograma detiene el reloj en la duración de la fuente', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(2000);
    act(() => result.current.finish(8));

    expect(result.current.playing).toBe(false);
    expect(result.current.position).toBe(8);
    advance(2000);
    expect(result.current.position).toBe(8);
  });

  it('otra fuente es otro replay: vuelve al instante 0', () => {
    const { result, rerender } = renderHook(({ sourceKey }) => useReplay({ sourceKey, now }), {
      initialProps: { sourceKey: 'fixture:a' },
    });
    act(() => result.current.start());
    advance(2000);
    expect(result.current.position).toBe(10);

    rerender({ sourceKey: 'fixture:b' });
    expect(result.current.playing).toBe(false);
    expect(result.current.position).toBe(0);
  });
});

describe('pestaña en segundo plano (R-LOW-2 de T06)', () => {
  it('mientras la pestaña está oculta no queda trabajo programado ni posición inventada', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    setVisibility('hidden');

    advance(4000);
    expect(result.current.position).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('al volver a la pestaña la posición es la del instante real, sin esperar un tic más', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    setVisibility('hidden');
    advance(4000);
    expect(result.current.position).toBe(0);

    setVisibility('visible');
    // 4 s de reloj de pared a 5×: 20 s reproducidos, en el mismo instante de volver.
    expect(result.current.position).toBe(20);
  });

  it('el tiempo oculto no se pierde ni se duplica al volver y seguir', () => {
    const { result } = renderHook(() => useReplay({ sourceKey: 'fixture:a', now }));
    act(() => result.current.start());
    advance(1000);
    expect(result.current.position).toBe(5);

    setVisibility('hidden');
    advance(6000);
    setVisibility('visible');
    expect(result.current.position).toBe(35);

    advance(1000);
    expect(result.current.position).toBe(40);
  });
});

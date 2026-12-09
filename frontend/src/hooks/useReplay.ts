import { useCallback, useEffect, useRef, useState } from 'react';

import { DEFAULT_SPEED, replayPosition, speedOf } from '../presentation/traffic';

/**
 * Reloj y estado del replay histórico (`traffic._replay`).
 *
 * El **fotograma** no está aquí: lo publica `GET /traffic/replay` para un instante del reloj de
 * reproducción, y el cliente se limita a decir qué instante pide. Lo que vive aquí son las cuatro
 * operaciones del baseline —iniciar, pausar, reiniciar y velocidad— más el reloj de pared:
 *
 * - la posición **siempre** se deriva de un instante del reloj monótono (`now`), nunca de una suma
 *   de intervalos, así que un muestreo perdido no acumula error;
 * - con la pestaña en segundo plano no se programa ningún trabajo: el navegador no ejecuta
 *   `requestAnimationFrame` en pestañas ocultas, y un `setInterval` ahí se estrangula hasta
 *   reproducir a saltos. Al volver, `visibilitychange` vuelve a muestrear el reloj enseguida, así
 *   que la posición es la del instante real y no la del último muestreo permitido;
 * - el muestreo publica **una** posición por segundo de reloj de pared (el `run_every=1.0` del
 *   baseline): el fotograma se pide a esa cadencia y no una vez por fotograma del navegador.
 *
 * Otra fuente es otro replay: se vuelve al instante 0 (el `rp_source` del baseline).
 */

export interface ReplayController {
  readonly playing: boolean;
  /** Segundos de la fuente histórica reproducidos hasta el último muestreo. */
  readonly position: number;
  readonly speedLabel: string;
  readonly speed: number;
  readonly start: () => void;
  readonly pause: () => void;
  readonly reset: () => void;
  readonly setSpeed: (label: string) => void;
  /** El fotograma servido llegó al final: el reloj se detiene en la duración. */
  readonly finish: (duration: number) => void;
}

export interface ReplayOptions {
  /** Identidad de la fuente: cambiarla reinicia el replay en el instante 0. */
  readonly sourceKey: string | null;
  /** Reloj monótono, inyectable para poder comprobar la posición. */
  readonly now?: () => number;
}

interface Clock {
  readonly playing: boolean;
  readonly offset: number;
  readonly started: number | null;
}

const IDLE: Clock = { playing: false, offset: 0, started: null };

/**
 * Reloj monótono por defecto.
 *
 * Es **una sola función** para toda la vida del módulo: un valor por defecto escrito como expresión
 * (`now = () => performance.now()`) crea una identidad nueva en cada render, y cualquier efecto que
 * la tuviera en sus dependencias se volvería a montar en cada render —con su estado local a cero—.
 */
const DEFAULT_NOW = (): number => performance.now();

export function useReplay({ sourceKey, now = DEFAULT_NOW }: ReplayOptions): ReplayController {
  const [clock, setClock] = useState<Clock>(IDLE);
  const [speedLabel, setSpeedLabel] = useState(DEFAULT_SPEED);
  // Instante del reloj monótono con el que se compone la posición. Con el reloj parado no se
  // consulta: la posición es el desplazamiento acumulado.
  const [sample, setSample] = useState<number>(DEFAULT_NOW);
  const speed = speedOf(speedLabel);
  const position = replayPosition(clock.started, clock.offset, speed, sample);

  // El reloj inyectado se guarda en una referencia: se lee desde callbacks y desde el bucle de
  // muestreo sin que su identidad pueda reiniciar el bucle (ni entrar en las dependencias).
  const nowRef = useRef(now);
  useEffect(() => {
    nowRef.current = now;
  }, [now]);

  // Otra fuente es otro replay (`if st.session_state.get("rp_source") != loaded.fingerprint`).
  useEffect(() => {
    setClock(IDLE);
  }, [sourceKey]);

  useEffect(() => {
    if (!clock.playing) return;
    const startedAt = clock.started;
    if (startedAt === null) return;
    let handle = 0;
    // Último segundo de reloj de pared publicado. `start()` ya publicó el instante del arranque,
    // que es el segundo 0: por eso se parte de 0 y no de -1, y el primer fotograma pedido es el del
    // segundo 1. Así se pide **un** fotograma por segundo de reloj de pared (`run_every=1.0` del
    // baseline), no uno por fotograma del navegador.
    let published = 0;
    // La posición nunca se acumula: se compone del instante monótono real (`replayPosition`), así
    // que un tic perdido o lento no acumula deriva.
    const sampleNow = (force: boolean): void => {
      const instant = nowRef.current();
      const second = Math.floor((instant - startedAt) / 1000);
      if (!force && second <= published) return;
      published = second;
      setSample(instant);
    };
    const schedule = (): void => {
      if (handle !== 0) return;
      if (document.visibilityState === 'hidden') return;
      handle = requestAnimationFrame(tick);
    };
    function tick(): void {
      handle = 0;
      sampleNow(false);
      schedule();
    }
    const onVisibility = (): void => {
      // Un navegador no ejecuta fotogramas en una pestaña oculta: aquí se suelta el que estuviera
      // pedido para no dejar trabajo pendiente, y al volver se muestrea el instante real **una vez**
      // (el segundo publicado salta al que toque), sin ráfaga de peticiones.
      if (document.visibilityState === 'hidden') {
        if (handle !== 0) cancelAnimationFrame(handle);
        handle = 0;
        return;
      }
      sampleNow(true);
      schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);
    schedule();
    return () => {
      if (handle !== 0) cancelAnimationFrame(handle);
      handle = 0;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [clock.playing, clock.started]);

  const start = useCallback(() => {
    const instant = nowRef.current();
    setSample(instant);
    setClock((current) => ({
      playing: true,
      offset: current.offset,
      started: instant,
    }));
  }, []);

  const pause = useCallback(() => {
    const instant = nowRef.current();
    setClock((current) => ({
      playing: false,
      offset: replayPosition(current.started, current.offset, speed, instant),
      started: null,
    }));
  }, [speed]);

  const reset = useCallback(() => {
    setSample(nowRef.current());
    setClock(IDLE);
  }, []);

  const finish = useCallback((duration: number) => {
    setClock({ playing: false, offset: duration, started: null });
  }, []);

  // La velocidad se aplica al instante actual, igual que el baseline (que recompone la posición
  // con la velocidad nueva en cada fotograma): cambiar de 5× a 1× recoloca la posición; no se
  // simula un cambio suave que el baseline no hace.
  const setSpeed = useCallback((label: string) => {
    setSample(nowRef.current());
    setSpeedLabel(label);
  }, []);

  return {
    playing: clock.playing,
    position: Math.round(position * 1000) / 1000,
    speedLabel,
    speed,
    start,
    pause,
    reset,
    setSpeed,
    finish,
  };
}

import { describe, expect, it } from 'vitest';

import {
  commandForKey,
  INITIAL_SESSION,
  reduceSession,
  type TourCommand,
  type TourSession,
} from './machine';
import type { Tour, TourStep } from './types';

function step(id: string): TourStep {
  return {
    id,
    title: `Paso ${id}`,
    body: 'Cuerpo',
    section: 'Tráfico',
    view: 'trafico',
    target: 'topbar-chips',
  };
}

const TOURS: ReadonlyMap<string, Tour> = new Map([
  [
    'seccion-trafico',
    {
      id: 'seccion-trafico',
      level: 2,
      title: 'Vista Tráfico',
      section: 'Tráfico',
      summary: 'Fuentes y tabla.',
      view: 'trafico',
      steps: [step('uno'), step('dos'), step('tres')],
    },
  ],
  [
    'flujo',
    {
      id: 'flujo',
      level: 3,
      title: 'Flujo',
      section: 'Flujo',
      summary: 'Un flujo de trabajo.',
      steps: [step('a')],
    },
  ],
]);

function run(session: TourSession, ...commands: TourCommand[]): TourSession {
  return commands.reduce((state, command) => reduceSession(state, command, TOURS), session);
}

const RUNNING = run(INITIAL_SESSION, { kind: 'start', tourId: 'seccion-trafico' });

describe('máquina de estados del recorrido', () => {
  it('empieza en not-started sin recorrido y sin fase', () => {
    expect(INITIAL_SESSION).toEqual({
      status: 'not-started',
      tourId: null,
      step: 0,
      phase: 'idle',
    });
  });

  it('arranca en running y buscando el objetivo del primer paso', () => {
    expect(RUNNING).toEqual({
      status: 'running',
      tourId: 'seccion-trafico',
      step: 0,
      phase: 'locating',
    });
  });

  it('ignora el arranque de un recorrido que no existe', () => {
    expect(run(INITIAL_SESSION, { kind: 'start', tourId: 'fantasma' })).toEqual(INITIAL_SESSION);
  });

  it('recorta el paso inicial al rango del recorrido', () => {
    expect(run(INITIAL_SESSION, { kind: 'start', tourId: 'flujo', step: 9 }).step).toBe(0);
    expect(run(INITIAL_SESSION, { kind: 'start', tourId: 'seccion-trafico', step: 2 }).step).toBe(
      2,
    );
  });

  it('avanza y retrocede paso a paso, recalculando el objetivo', () => {
    const second = run(RUNNING, { kind: 'next' });
    expect(second.step).toBe(1);
    expect(second.phase).toBe('locating');

    expect(run(second, { kind: 'previous' }).step).toBe(0);
    expect(run(RUNNING, { kind: 'previous' })).toEqual(RUNNING);
  });

  it('termina al avanzar en el último paso', () => {
    const last = run(RUNNING, { kind: 'next' }, { kind: 'next' });
    expect(last.step).toBe(2);
    expect(run(last, { kind: 'next' })).toEqual({
      status: 'finished',
      tourId: 'seccion-trafico',
      step: 0,
      phase: 'idle',
    });
  });

  it('cerrar deja el recorrido en pausa conservando el paso', () => {
    const paused = run(RUNNING, { kind: 'next' }, { kind: 'close' });
    expect(paused).toEqual({
      status: 'paused',
      tourId: 'seccion-trafico',
      step: 1,
      phase: 'idle',
    });
  });

  it('reanuda desde la pausa en el mismo paso y vuelve a buscar el objetivo', () => {
    const paused = run(RUNNING, { kind: 'next' }, { kind: 'close' });
    expect(run(paused, { kind: 'resume' })).toEqual({
      status: 'running',
      tourId: 'seccion-trafico',
      step: 1,
      phase: 'locating',
    });
  });

  it('reanudar sin nada en pausa no hace nada', () => {
    expect(run(INITIAL_SESSION, { kind: 'resume' })).toEqual(INITIAL_SESSION);
    expect(run(RUNNING, { kind: 'resume' })).toEqual(RUNNING);
  });

  it('finalizar cierra el recorrido y lo deja en finished', () => {
    expect(run(RUNNING, { kind: 'finish' })).toEqual({
      status: 'finished',
      tourId: 'seccion-trafico',
      step: 0,
      phase: 'idle',
    });
    expect(run(INITIAL_SESSION, { kind: 'finish' })).toEqual(INITIAL_SESSION);
  });

  it('la fase de objetivo solo cambia durante la búsqueda', () => {
    expect(run(RUNNING, { kind: 'located' }).phase).toBe('ready');
    expect(run(RUNNING, { kind: 'missing' }).phase).toBe('missing');

    const ready = run(RUNNING, { kind: 'located' });
    expect(run(ready, { kind: 'located' })).toEqual(ready);
    expect(run(ready, { kind: 'missing' })).toEqual(ready);

    // Volver a buscar es lo que hace «Reintentar».
    expect(run(run(RUNNING, { kind: 'missing' }), { kind: 'locate' }).phase).toBe('locating');
  });

  it('ignora comandos de navegación cuando no hay recorrido en marcha', () => {
    expect(run(INITIAL_SESSION, { kind: 'next' })).toEqual(INITIAL_SESSION);
    expect(run(INITIAL_SESSION, { kind: 'previous' })).toEqual(INITIAL_SESSION);
    expect(run(INITIAL_SESSION, { kind: 'close' })).toEqual(INITIAL_SESSION);
    expect(run(INITIAL_SESSION, { kind: 'locate' })).toEqual(INITIAL_SESSION);
  });
});

describe('teclado del tutorial', () => {
  it('Escape cierra siempre, esté el foco donde esté', () => {
    expect(commandForKey('Escape', { insideCard: false, typing: false })).toEqual({
      kind: 'close',
    });
    expect(commandForKey('Escape', { insideCard: true, typing: true })).toEqual({ kind: 'close' });
  });

  it('las flechas solo navegan con el foco dentro de la tarjeta', () => {
    expect(commandForKey('ArrowRight', { insideCard: true, typing: false })).toEqual({
      kind: 'next',
    });
    expect(commandForKey('ArrowLeft', { insideCard: true, typing: false })).toEqual({
      kind: 'previous',
    });
    expect(commandForKey('ArrowRight', { insideCard: false, typing: false })).toBeNull();
  });

  it('no roba las flechas a quien está escribiendo en un campo', () => {
    expect(commandForKey('ArrowRight', { insideCard: true, typing: true })).toBeNull();
    expect(commandForKey('ArrowLeft', { insideCard: true, typing: true })).toBeNull();
  });

  it('el resto de teclas no son comandos del motor', () => {
    expect(commandForKey('Enter', { insideCard: true, typing: false })).toBeNull();
    expect(commandForKey('Tab', { insideCard: true, typing: false })).toBeNull();
    expect(commandForKey('a', { insideCard: true, typing: false })).toBeNull();
  });
});

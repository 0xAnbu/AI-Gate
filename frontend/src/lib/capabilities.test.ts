import { describe, expect, it } from 'vitest';

import type { CapabilityItem } from '../api/types';
import { presentState, summarise } from './capabilities';

const item = (name: string, state: CapabilityItem['state']): CapabilityItem => ({
  name,
  implementation: 'x',
  state,
  reason: '',
  evidence: {},
});

describe('presentState', () => {
  it('asigna un tono distinguible a cada uno de los cinco estados', () => {
    const tones = (
      ['implemented', 'available', 'unavailable', 'unsupported', 'unvalidated'] as const
    ).map((state) => presentState(state).tone);
    expect(tones).toEqual(['info', 'allow', 'block', 'neutral', 'review']);
  });

  it('nunca deja un estado sin texto: el color no es la única señal', () => {
    for (const state of [
      'implemented',
      'available',
      'unavailable',
      'unsupported',
      'unvalidated',
    ] as const) {
      expect(presentState(state).label.length).toBeGreaterThan(0);
      expect(presentState(state).description.length).toBeGreaterThan(0);
    }
  });
});

describe('summarise', () => {
  it('cuenta disponibles y las que requieren atención', () => {
    const summary = summarise([
      item('execution', 'available'),
      item('capture', 'unavailable'),
      item('scope', 'unvalidated'),
      item('install', 'implemented'),
    ]);
    expect(summary).toMatchObject({ total: 4, available: 1, attention: 2, other: 1 });
    expect(summary.tone).toBe('review');
  });

  it('declara todo disponible solo cuando lo está', () => {
    expect(summarise([item('a', 'available'), item('b', 'available')]).tone).toBe('allow');
    expect(summarise([item('a', 'unsupported')]).tone).toBe('neutral');
    expect(summarise([])).toMatchObject({ total: 0, available: 0, attention: 0 });
  });
});

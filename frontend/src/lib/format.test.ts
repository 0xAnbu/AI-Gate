import { describe, expect, it } from 'vitest';

import { formatInstant, formatUptime } from './format';

describe('formatUptime', () => {
  it('describe segundos, minutos y horas sin redondear de más', () => {
    expect(formatUptime(9)).toBe('9 s');
    expect(formatUptime(74)).toBe('1 min 14 s');
    expect(formatUptime(3_849)).toBe('1 h 04 min 09 s');
  });

  it('nunca muestra negativos', () => {
    expect(formatUptime(-5)).toBe('0 s');
  });
});

describe('formatInstant', () => {
  it('devuelve el texto original si el instante no es válido', () => {
    expect(formatInstant('no-es-una-fecha')).toBe('no-es-una-fecha');
  });

  it('formatea un instante ISO 8601', () => {
    expect(formatInstant('2024-05-01T10:20:30Z')).toMatch(/2024/);
  });
});

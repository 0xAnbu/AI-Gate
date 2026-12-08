import { describe, expect, it } from 'vitest';

import { MockModeError, resolveMockMode } from '../src/mocks/mode';
import { resolveScenarioName, SCENARIO_NAMES } from '../src/mocks/scenarios';

/**
 * La decisión del modo simulado se prueba sin navegador ni MSW: es la única
 * puerta por la que se activan los datos simulados, así que un build de
 * producción con la bandera puesta debe fallar aquí y no arrancar nunca.
 */
describe('resolveMockMode', () => {
  it('sin bandera el modo está desactivado', () => {
    expect(resolveMockMode({ flag: undefined, production: false })).toBe('disabled');
    expect(resolveMockMode({ flag: '', production: false })).toBe('disabled');
    expect(resolveMockMode({ flag: '0', production: true })).toBe('disabled');
    expect(resolveMockMode({ flag: 'false', production: true })).toBe('disabled');
  });

  it('con la bandera en desarrollo el modo se activa', () => {
    expect(resolveMockMode({ flag: '1', production: false })).toBe('enabled');
    expect(resolveMockMode({ flag: ' true ', production: false })).toBe('enabled');
    expect(resolveMockMode({ flag: 'YES', production: false })).toBe('enabled');
  });

  it('la bandera en un build de producción falla el arranque', () => {
    expect(() => resolveMockMode({ flag: '1', production: true })).toThrow(MockModeError);
    expect(() => resolveMockMode({ flag: '1', production: true })).toThrow(/no se compila/);
  });

  it('un valor no reconocido no se interpreta como desactivado', () => {
    expect(() => resolveMockMode({ flag: 'simulado', production: false })).toThrow(MockModeError);
    expect(() => resolveMockMode({ flag: '2', production: true })).toThrow(/no es un valor/);
  });
});

describe('resolveScenarioName', () => {
  it('sin valor usa el escenario por defecto', () => {
    expect(resolveScenarioName(undefined)).toBe('baseline');
    expect(resolveScenarioName('')).toBe('baseline');
    expect(resolveScenarioName('  ')).toBe('baseline');
  });

  it('acepta los escenarios publicados, sin distinguir mayúsculas', () => {
    for (const name of SCENARIO_NAMES) {
      expect(resolveScenarioName(name.toUpperCase())).toBe(name);
    }
  });

  it('un escenario desconocido falla en lugar de caer al de por defecto', () => {
    expect(() => resolveScenarioName('inventado')).toThrow(/Escenario simulado desconocido/);
  });
});

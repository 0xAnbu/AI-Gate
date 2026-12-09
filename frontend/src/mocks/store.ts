/**
 * Resolución de payloads para el estado simulado activo.
 *
 * Una sola función traduce «estado + área + clave» a un cuerpo del contrato: los handlers no
 * llevan datos dentro, solo el nombre de lo que sirven. Así un cambio de fixture no obliga a tocar
 * ningún handler y el contrato se comprueba en un único sitio (`scripts/mock-contract.mjs`).
 */

import {
  FIXTURES,
  SCENARIOS,
  type FixtureArea,
  type FixtureEntry,
  type MockSelection,
  type MockStateName,
} from './scenarios';

let active: MockStateName | null = null;

/** Estado activo; se fija al arrancar y no cambia sin recargar la página. */
export function activateState(name: MockStateName): void {
  active = name;
}

export function activeState(): MockStateName {
  if (active === null) throw new Error('el modo simulado no ha fijado ningún estado');
  return active;
}

export function selection(): MockSelection {
  return SCENARIOS[activeState()].select;
}

/** Entrada de fixture de un área, o un fallo explícito si la clave no existe. */
export function entry(area: FixtureArea, key: string): FixtureEntry {
  const found = FIXTURES[area][key];
  if (found === undefined) {
    throw new Error(`fixture inexistente: ${area}.${key}`);
  }
  return found;
}

/** Cuerpo de la variante que el estado activo sirve en un área concreta. */
export function payload(area: FixtureArea, key: string): unknown {
  return structuredClone(entry(area, key).body);
}

/** Variante de lectura que corresponde al estado: `sources`/`sourcesNone`, `draft`/`draftEmpty`. */
export function readVariant(area: FixtureArea, rich: string, empty: string): string {
  const select = selection();
  switch (area) {
    case 'traffic':
      return select.traffic === 'none' ? empty : rich;
    case 'rules':
      return select.rules === 'empty' ? empty : rich;
    default:
      return rich;
  }
}

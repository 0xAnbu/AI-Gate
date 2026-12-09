/**
 * Estados simulados del contrato `/api/v1`: **un** juego de parámetros por situación, no una
 * variante por pantalla.
 *
 * Cada estado elige entre las variantes de los fixtures de su área (`fixtures/*.json`), así que
 * añadir una situación no duplica datos: se declara qué variante se sirve en cada dominio. Los
 * datos reproducen la **forma** del contrato; no acreditan ninguna garantía de enforcement.
 */

import enforcement from './fixtures/enforcement.json';
import rules from './fixtures/rules.json';
import simulation from './fixtures/simulation.json';
import system from './fixtures/system.json';
import traffic from './fixtures/traffic.json';
import verification from './fixtures/verification.json';

/** Entrada de fixture: endpoint del contrato, código y cuerpo que la API publicaría. */
export interface FixtureEntry {
  readonly endpoint: string;
  readonly status: string;
  readonly body: unknown;
}

export type FixtureMap = Readonly<Record<string, FixtureEntry>>;

export const FIXTURES = {
  system: system as unknown as FixtureMap,
  traffic: traffic as unknown as FixtureMap,
  rules: rules as unknown as FixtureMap,
  simulation: simulation as unknown as FixtureMap,
  enforcement: enforcement as unknown as FixtureMap,
  verification: verification as unknown as FixtureMap,
} as const;

export type FixtureArea = keyof typeof FIXTURES;

/**
 * Parámetros de un estado: qué variante se sirve en cada área y cómo se comporta el transporte.
 *
 * `transport: 'down'` no sirve ningún cuerpo: toda petición falla como un corte de comunicación,
 * que es el único modo honesto de reproducir «la API no responde» sin inventar una respuesta.
 */
export interface MockSelection {
  readonly traffic: 'with-data' | 'none';
  readonly rules: 'draft' | 'empty';
  readonly revision: 'ok' | 'conflict';
  readonly simulation: 'current' | 'stale';
  readonly helper: 'available' | 'absent';
  readonly capabilities: 'linux' | 'windows';
  readonly operations: 'mixed' | 'none';
  readonly confirmation: 'open' | 'expired';
  readonly verification: 'verified' | 'inconclusive';
  readonly transport: 'ok' | 'down';
}

export const MOCK_STATE_NAMES = [
  'trafico-con-datos',
  'trafico-sin-datos',
  'reglas-con-borrador',
  'reglas-borrador-vacio',
  'revision-conflicto',
  'simulacion-vigente',
  'simulacion-obsoleta',
  'helper-disponible',
  'helper-ausente',
  'capacidades-linux',
  'capacidades-windows',
  'operacion-pendiente-y-fallida',
  'confirmacion-caducada',
  'bloqueo-verificado',
  'evidencia-inconclusa',
  'error-comunicacion',
] as const;

export type MockStateName = (typeof MOCK_STATE_NAMES)[number];

export const DEFAULT_MOCK_STATE: MockStateName = 'trafico-con-datos';

/** Situación completa y coherente: es la base que cada estado retoca. */
const BASE: MockSelection = {
  traffic: 'with-data',
  rules: 'draft',
  revision: 'ok',
  simulation: 'current',
  helper: 'available',
  capabilities: 'linux',
  operations: 'mixed',
  confirmation: 'open',
  verification: 'verified',
  transport: 'ok',
};

export interface MockScenario {
  readonly name: MockStateName;
  /** Texto que la interfaz muestra junto al aviso de modo simulado. */
  readonly label: string;
  /** Pantalla donde el estado se lee; lo usa el gate de navegador. */
  readonly screen: '/' | '/reglas';
  readonly select: MockSelection;
}

function state(
  name: MockStateName,
  label: string,
  screen: '/' | '/reglas',
  select: Partial<MockSelection> = {},
): MockScenario {
  return { name, label, screen, select: { ...BASE, ...select } };
}

/** Los estados aprobados en el ticket, uno por situación. Sin variantes adicionales. */
export const SCENARIOS: Readonly<Record<MockStateName, MockScenario>> = {
  'trafico-con-datos': state('trafico-con-datos', 'tráfico con datos', '/'),
  'trafico-sin-datos': state('trafico-sin-datos', 'sin tráfico publicado', '/', {
    traffic: 'none',
    operations: 'none',
  }),
  'reglas-con-borrador': state('reglas-con-borrador', 'borrador con reglas', '/reglas'),
  'reglas-borrador-vacio': state('reglas-borrador-vacio', 'borrador vacío', '/reglas', {
    rules: 'empty',
    operations: 'none',
  }),
  'revision-conflicto': state('revision-conflicto', 'conflicto de revisión', '/reglas', {
    revision: 'conflict',
  }),
  'simulacion-vigente': state('simulacion-vigente', 'simulación vigente', '/reglas'),
  'simulacion-obsoleta': state('simulacion-obsoleta', 'simulación obsoleta', '/reglas', {
    simulation: 'stale',
  }),
  'helper-disponible': state('helper-disponible', 'helper disponible', '/reglas'),
  'helper-ausente': state('helper-ausente', 'helper ausente', '/reglas', { helper: 'absent' }),
  'capacidades-linux': state('capacidades-linux', 'capacidades Linux', '/'),
  'capacidades-windows': state('capacidades-windows', 'capacidades Windows (sin acreditar)', '/', {
    capabilities: 'windows',
    helper: 'absent',
  }),
  'operacion-pendiente-y-fallida': state(
    'operacion-pendiente-y-fallida',
    'operación pendiente y fallida',
    '/reglas',
  ),
  'confirmacion-caducada': state('confirmacion-caducada', 'confirmación caducada', '/reglas', {
    confirmation: 'expired',
  }),
  'bloqueo-verificado': state('bloqueo-verificado', 'bloqueo verificado', '/reglas'),
  'evidencia-inconclusa': state('evidencia-inconclusa', 'evidencia inconclusa', '/reglas', {
    verification: 'inconclusive',
  }),
  'error-comunicacion': state('error-comunicacion', 'error de comunicación', '/', {
    transport: 'down',
  }),
};

const KNOWN: Readonly<Record<string, MockStateName>> = Object.fromEntries(
  MOCK_STATE_NAMES.map((name) => [name, name]),
);

/**
 * Estado pedido por entorno o por URL (`?mock=helper-ausente`).
 *
 * Un nombre desconocido **falla**: pintar el estado por defecto ante una errata ocultaría que el
 * operador no está viendo lo que pidió.
 */
export function resolveMockState(value: string | undefined | null): MockStateName {
  const name = (value ?? '').trim().toLowerCase();
  if (name === '') return DEFAULT_MOCK_STATE;
  const known = KNOWN[name];
  if (known === undefined) {
    throw new Error(
      `Estado simulado desconocido: "${value}". Valores admitidos: ${MOCK_STATE_NAMES.join(', ')}.`,
    );
  }
  return known;
}

/** Variante de fixture que sirve un estado en un área. */
export function variantOf(area: FixtureArea, selection: MockSelection): string {
  switch (area) {
    case 'system':
      return selection.capabilities === 'windows' ? 'capabilitiesWindows' : 'capabilitiesLinux';
    case 'traffic':
      return selection.traffic === 'none' ? 'sourcesNone' : 'sources';
    case 'rules':
      return selection.rules === 'empty' ? 'draftEmpty' : 'draft';
    default:
      return '';
  }
}

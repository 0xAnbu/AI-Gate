import type {
  CapabilitiesResponse,
  CapabilityItem,
  CapabilityState,
  HealthResponse,
} from '../api/system';
import type { Tone } from './tones';

/**
 * Cómo se lee el estado del sistema en la consola.
 *
 * Nada de aquí decide: el backend publica el estado de cada responsabilidad con los cinco valores
 * del mandato (`aigate.application.capabilities`), la identidad de la instancia y el estado del
 * artefacto servido. Este módulo solo los nombra en castellano, los ordena y dice con qué tono se
 * pintan —texto siempre, color como refuerzo—.
 */

/**
 * Los cinco estados, con la palabra que usa el baseline cuando habla del entorno
 * (`traffic.EXECUTION_TONE`, `theme.badge`) y sin ambigüedad entre «no existe» y «no se ha probado».
 */
const CAPABILITY_STATE_LABELS: Readonly<Record<CapabilityState, string>> = {
  implemented: 'implementada',
  available: 'disponible',
  unavailable: 'no disponible',
  unsupported: 'no soportada',
  unvalidated: 'no validada',
};

/**
 * Tono de cada estado. `implemented` y `unsupported` no llevan punto: no son ni un éxito ni un
 * fallo del entorno, y pintarlos con color sugeriría un veredicto que el backend no ha dado.
 */
const CAPABILITY_STATE_TONES: Readonly<Record<CapabilityState, Tone | null>> = {
  implemented: null,
  available: 'ok',
  unavailable: 'warn',
  unsupported: null,
  unvalidated: 'warn',
};

/**
 * Forma plural de cada estado, para el resumen de cabecera del panel. Se declara aparte de la
 * etiqueta de una fila porque el castellano no pluraliza uniendo una «s» al final.
 */
const CAPABILITY_STATE_PLURALS: Readonly<Record<CapabilityState, string>> = {
  implemented: 'implementadas',
  available: 'disponibles',
  unavailable: 'no disponibles',
  unsupported: 'no soportadas',
  unvalidated: 'no validadas',
};

export function capabilityStateLabel(state: CapabilityState): string {
  return CAPABILITY_STATE_LABELS[state];
}

export function capabilityStateTone(state: CapabilityState): Tone | null {
  return CAPABILITY_STATE_TONES[state];
}

/**
 * Nombre legible de cada responsabilidad. Las claves son las del backend
 * (`platform.capabilities`); una clave nueva se pinta tal cual en vez de desaparecer.
 */
const CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  execution: 'Ejecución',
  scope: 'Ámbito',
  observation: 'Observación',
  capture: 'Captura',
  enforcement: 'Enforcement',
  helper: 'Helper',
  install: 'Instalación',
};

export function capabilityLabel(name: string): string {
  return CAPABILITY_LABELS[name] ?? name;
}

/** Una fila de la lista de datos; `value === null` significa «el contrato no lo publica». */
export interface Fact {
  readonly label: string;
  readonly value: string | null;
}

/** Estado del artefacto compilado que sirve este proceso (`FrontendState.state`). */
const FRONTEND_STATE_LABELS: Readonly<Record<string, string>> = {
  ok: 'coherente',
  missing: 'ausente',
  incompatible: 'incompatible',
};

/** Uptime legible a partir de los segundos del contrato. */
export function uptimeLabel(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 120) return `${whole} s`;
  if (whole < 7200) return `${Math.floor(whole / 60)} min`;
  return `${Math.floor(whole / 3600)} h ${Math.floor((whole % 3600) / 60)} min`;
}

/**
 * Identificación de la instancia (`_health` de la consola).
 *
 * Cada fila sale de `GET /system/health`; un campo que el contrato no publica se queda en `null`
 * para que la vista escriba «sin dato» en lugar de rellenarlo.
 */
export function identificationOf(health: HealthResponse | undefined): readonly Fact[] {
  if (health === undefined) return [];
  const frontend = health.frontend ?? null;
  return [
    { label: 'Vitalidad', value: `${health.status} · ${health.service}` },
    { label: 'Instancia', value: health.instance_id || null },
    { label: 'Versión', value: health.version || null },
    { label: 'Contrato', value: health.api_version || null },
    { label: 'Arrancada', value: health.started_at || null },
    { label: 'En marcha', value: uptimeLabel(health.uptime_seconds) },
    {
      label: 'Artefacto servido',
      value:
        frontend === null
          ? null
          : `${FRONTEND_STATE_LABELS[frontend.state] ?? frontend.state} · contrato ${
              frontend.api_version || 'sin dato'
            } · compilado ${frontend.built_at || 'sin fecha'}`,
    },
    frontend === null || frontend.message === ''
      ? { label: 'Aviso del artefacto', value: null }
      : { label: 'Aviso del artefacto', value: frontend.message },
  ];
}

/**
 * Responsabilidades con su estado, en el orden publicado.
 *
 * El motivo se muestra siempre —también cuando el backend no lo rellena—: un estado sin motivo se
 * declara («sin motivo publicado») en vez de dejar la celda vacía.
 */
export interface CapabilityRow {
  readonly name: string;
  readonly label: string;
  readonly implementation: string;
  readonly state: CapabilityState;
  readonly stateLabel: string;
  readonly reason: string | null;
}

export function capabilityRowsOf(
  capabilities: CapabilitiesResponse | undefined,
): readonly CapabilityRow[] {
  if (capabilities === undefined) return [];
  return capabilities.capabilities.map((item: CapabilityItem) => ({
    name: item.name,
    label: capabilityLabel(item.name),
    implementation: item.implementation,
    state: item.state,
    stateLabel: capabilityStateLabel(item.state),
    reason: item.reason === '' ? null : item.reason,
  }));
}

/**
 * Plataforma y transporte declarados, con el número de responsabilidades en cada estado.
 *
 * Es el resumen de cabecera del panel: no agrupa estados distintos ni los redondea a «ok».
 */
export function capabilitySummaryOf(capabilities: CapabilitiesResponse | undefined): string | null {
  if (capabilities === undefined) return null;
  const rows = capabilityRowsOf(capabilities);
  if (rows.length === 0) return 'sin responsabilidades publicadas';
  const tally = new Map<CapabilityState, number>();
  for (const row of rows) tally.set(row.state, (tally.get(row.state) ?? 0) + 1);
  const parts = (['available', 'implemented', 'unvalidated', 'unavailable', 'unsupported'] as const)
    .filter((state) => (tally.get(state) ?? 0) > 0)
    .map((state) => `${tally.get(state)} ${CAPABILITY_STATE_PLURALS[state]}`);
  return `${rows.length} responsabilidades · ${parts.join(' · ')}`;
}

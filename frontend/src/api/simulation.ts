import { postJson } from './client';
import type { components } from './generated/schema';
import { isRecord, numberOf, text } from './narrow';

export type SimulationOut = components['schemas']['SimulationOut'];

/** Identidad de cálculo de una simulación: es lo que permite declarar un resultado obsoleto. */
export interface SimulationKey {
  readonly source: string | null;
  readonly base: { readonly ref: string; readonly digest: string | null } | null;
  readonly candidate: { readonly ref: string; readonly version: number } | null;
  readonly model: string | null;
}

export interface ImpactTotals {
  readonly events: number;
  readonly actionChanged: number;
  readonly explanationChanged: number;
  readonly unchanged: number;
}

export interface ImpactExample {
  readonly eventId: string;
  readonly destination: string;
  readonly before: { readonly action: string; readonly ruleId: string | null };
  readonly after: { readonly action: string; readonly ruleId: string | null };
  readonly change: string;
}

export interface Impact {
  readonly unit: string;
  readonly totals: ImpactTotals;
  readonly transitions: Readonly<Record<string, number>>;
  readonly responsibleRules: Readonly<Record<string, number>>;
  readonly examples: readonly ImpactExample[];
  readonly limitations: readonly string[];
}

export interface PlanRule {
  readonly ruleId: string;
  readonly action: string;
  readonly status: string;
  readonly mechanism: string;
  readonly limitations: readonly string[];
  readonly conflicts: readonly string[];
  readonly exceptions: readonly string[];
}

export interface Plan {
  readonly revision: string;
  readonly effectiveState: string;
  readonly rules: readonly PlanRule[];
  readonly installOrder: readonly string[];
  readonly excluded: readonly {
    readonly ruleId: string;
    readonly reason: string;
    readonly status: string;
  }[];
  readonly selectorTable: readonly Readonly<Record<string, string>>[];
  readonly summary: { readonly meaning: string };
}

/** Resultado de SIMULATE del borrador (`POST /simulation`). */
export interface Simulation {
  readonly at: string;
  readonly key: SimulationKey;
  readonly impact: Impact | null;
  readonly plan: Plan | null;
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const map: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) map[key] = text(item);
  return map;
}

function numberMap(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const map: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    const parsed = numberOf(item);
    if (parsed !== null) map[key] = parsed;
  }
  return map;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * Referencia resuelta: `ref` y su digest.
 *
 * La revisión vacía (`empty`) publica `digest: null` porque no hay reglas que resumir. Si ese
 * `null` se convirtiera en cadena vacía, el resultado de simularla parecería viejo para siempre
 * (la base actual de una revisión vacía tampoco tiene digest): el estado del contrato se conserva
 * como `null` para que la comparación de obsolescencia sea la misma en los dos lados.
 */
function refOf(value: unknown): { ref: string; digest: string | null } | null {
  if (!isRecord(value)) return null;
  const ref = text(value.ref);
  return ref === '' ? null : { ref, digest: text(value.digest) || null };
}

function impactOf(raw: unknown): Impact | null {
  if (!isRecord(raw)) return null;
  const totals = isRecord(raw.totals) ? raw.totals : {};
  const examples = isRecord(raw.examples) ? raw.examples : {};
  const exampleRows = [
    ...(Array.isArray(examples.action) ? examples.action : []),
    ...(Array.isArray(examples.explanation) ? examples.explanation : []),
  ];
  return {
    unit: text(raw.unit, 'eventos'),
    totals: {
      events: numberOf(totals.events) ?? 0,
      actionChanged: numberOf(totals.action_changed) ?? 0,
      explanationChanged: numberOf(totals.explanation_changed) ?? 0,
      unchanged: numberOf(totals.unchanged) ?? 0,
    },
    transitions: numberMap(raw.transitions),
    responsibleRules: numberMap(raw.responsible_rules),
    examples: exampleRows.flatMap((item) => {
      if (!isRecord(item)) return [];
      const before = isRecord(item.before) ? item.before : {};
      const after = isRecord(item.after) ? item.after : {};
      const flow = isRecord(item.flow) ? item.flow : {};
      return [
        {
          eventId: text(item.event_id),
          destination: `${text(flow.resp_h)}:${numberOf(flow.resp_p) ?? ''}`,
          before: { action: text(before.action), ruleId: text(before.rule_id) || null },
          after: { action: text(after.action), ruleId: text(after.rule_id) || null },
          change: text(item.change),
        },
      ];
    }),
    limitations: stringList(raw.limitations),
  };
}

function planOf(raw: unknown): Plan | null {
  if (!isRecord(raw)) return null;
  const summary = isRecord(raw.summary) ? raw.summary : {};
  return {
    revision: text(raw.revision),
    effectiveState: text(raw.effective_state),
    rules: (Array.isArray(raw.rules) ? raw.rules : []).flatMap((item) => {
      if (!isRecord(item)) return [];
      const ruleId = text(item.rule_id);
      if (ruleId === '') return [];
      return [
        {
          ruleId,
          action: text(item.action),
          status: text(item.status),
          mechanism: text(item.mechanism),
          limitations: stringList(item.limitations),
          conflicts: (Array.isArray(item.conflicts) ? item.conflicts : []).flatMap((conflict) =>
            isRecord(conflict) ? [text(conflict.reason)] : [],
          ),
          exceptions: stringList(item.exceptions),
        },
      ];
    }),
    installOrder: stringList(raw.install_order),
    excluded: (Array.isArray(raw.excluded) ? raw.excluded : []).flatMap((item) => {
      if (!isRecord(item)) return [];
      const ruleId = text(item.rule_id);
      if (ruleId === '') return [];
      return [{ ruleId, reason: text(item.reason), status: text(item.status) }];
    }),
    selectorTable: (Array.isArray(raw.selector_table) ? raw.selector_table : []).map((row) =>
      stringMap(row),
    ),
    summary: { meaning: text(summary.meaning) },
  };
}

/**
 * Ejecuta SIMULATE del borrador frente a una base. Es un cálculo: no muta nada.
 *
 * El cuerpo lleva la identidad de la fuente y la revisión base que el operador tiene delante; el
 * borrador no viaja porque SIMULATE siempre evalúa el vigente, y su versión vuelve en
 * `key.candidate` — es contra esa huella contra la que después se decide si el resultado caducó
 * (`staleReasons`). `use_model` es el estado declarado del modelo: sin él el motor no consulta el
 * modelo de clasificación y `key.model` lo publica como ausente en vez de devolver scores en cero.
 */
export async function runSimulation(
  sourceId: string | null,
  base: string,
  useModel = false,
): Promise<Simulation> {
  const raw = await postJson<SimulationOut>('/simulation', {
    source_id: sourceId,
    base,
    manifest_agent: true,
    use_model: useModel,
  });
  const view: unknown = raw;
  const record = isRecord(view) ? view : {};
  const key = isRecord(record.key) ? record.key : {};
  const candidate = isRecord(key.candidate) ? key.candidate : {};
  return {
    at: text(record.at),
    key: {
      source: text(key.source) || null,
      base: refOf(key.base),
      candidate:
        numberOf(candidate.version) === null && text(candidate.ref) === ''
          ? null
          : { ref: text(candidate.ref, 'draft'), version: numberOf(candidate.version) ?? 0 },
      model: text(key.model) || null,
    },
    impact: impactOf(record.impact),
    plan: planOf(record.plan),
  };
}

/** Estado actual de lo que la simulación dependía, para decidir si su resultado caducó. */
export interface SimulationBasis {
  readonly source: string | null;
  readonly baseDigest: string | null;
  readonly draftVersion: number;
  readonly model: string | null;
}

/**
 * Motivos por los que una simulación ya no describe el estado actual.
 *
 * El baseline compara además la huella del borrador; `DraftOut` no la publica (hueco del
 * contrato registrado en la evidencia), así que se compara su versión: el almacén incrementa la
 * versión en **cada** mutación del borrador, así que dos huellas distintas nunca comparten
 * versión.
 */
export function staleReasons(simulation: Simulation, current: SimulationBasis): string[] {
  const reasons: string[] = [];
  if (simulation.key.source !== current.source) reasons.push('la fuente de datos');
  if ((simulation.key.base?.digest ?? null) !== current.baseDigest)
    reasons.push('la revisión base');
  if (
    simulation.key.candidate !== null &&
    simulation.key.candidate.version !== current.draftVersion
  ) {
    reasons.push('el borrador');
  }
  if (simulation.key.model !== current.model) reasons.push('la configuración ML');
  return reasons;
}

/**
 * Identidad del modelo que la configuración actual implica, comparable con `key.model`.
 *
 * `key.model` publica la ruta del bundle ML cuando el motor lo usó, o `null` cuando no se pidió.
 * Sin modelo declarado la identidad presente es `null`; con el modelo declarado es la ruta que el
 * motor publicó al simular —o el marcador de «declarado sin resultado que lo confirme» si la última
 * simulación no lo consultó—, así que apagar o encender el interruptor cambia la identidad y
 * `staleReasons` marca el resultado como obsoleto en vez de presentarlo como vigente.
 */
export const MODEL_DECLARED = 'modelo de clasificación declarado, sin simular';

export function modelBasis(useModel: boolean, simulation: Simulation | null): string | null {
  if (!useModel) return null;
  return simulation?.key.model ?? MODEL_DECLARED;
}

/**
 * Qué ha provocado el resultado que se está viendo.
 *
 * `operator`: el operador pidió un cálculo nuevo con «Simular borrador».
 * `refresh`: el operador refrescó explícitamente el resultado obsoleto con «Recalcular».
 *
 * No hay un tercer valor posible: SIMULATE no se relanza solo. Si un resultado caduca, la vista lo
 * dice y espera; nunca lo sustituye por otro ni lo presenta como actual.
 */
export type RecomputeCause = 'operator' | 'refresh';

/** Cómo se produjo el resultado, en palabras: la vista tiene que poder decir cuál de los dos fue. */
export function causeLabel(cause: RecomputeCause | null): string {
  if (cause === 'operator') return 'Acción del operador («Simular borrador»)';
  if (cause === 'refresh') return 'Refresco explícito («Recalcular»)';
  return 'Sin declarar';
}

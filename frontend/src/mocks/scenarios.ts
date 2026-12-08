/**
 * Escenarios simulados del contrato `/api/v1`.
 *
 * Cada escenario es un **juego de datos de lectura**: lo que el backend declararía
 * en una situación concreta (plataforma, capacidades, fuentes, borrador,
 * revisiones, helper y verificación). Las mutaciones no viven aquí: las resuelve
 * el almacén simulado (`store.ts`) con las mismas precondiciones que el contrato.
 *
 * Los nombres son identificadores de código; los textos de interfaz van en
 * español, igual que el resto de la consola.
 */

/** Escenarios disponibles; `offline` simula un fallo de comunicación. */
export const SCENARIO_NAMES = ['baseline', 'empty', 'windows', 'degraded', 'offline'] as const;

export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export const DEFAULT_SCENARIO: ScenarioName = 'baseline';

const KNOWN: Record<string, ScenarioName> = {
  baseline: 'baseline',
  empty: 'empty',
  windows: 'windows',
  degraded: 'degraded',
  offline: 'offline',
};

/**
 * Escenario pedido por entorno o por URL (`?mock=windows`).
 *
 * Un nombre desconocido falla: pintar el escenario por defecto ante una errata
 * ocultaría que el operador no está viendo lo que pidió.
 */
export function resolveScenarioName(value: string | undefined | null): ScenarioName {
  const name = (value ?? '').trim().toLowerCase();
  if (name === '') return DEFAULT_SCENARIO;
  const known = KNOWN[name];
  if (known === undefined) {
    throw new Error(
      `Escenario simulado desconocido: "${value}". Valores admitidos: ${SCENARIO_NAMES.join(', ')}.`,
    );
  }
  return known;
}

export interface CapabilityDto {
  name: string;
  implementation: string;
  state: 'implemented' | 'available' | 'unavailable' | 'unsupported' | 'unvalidated';
  reason: string;
  evidence: Record<string, string>;
}

export interface SourceDto {
  id: string;
  kind: string;
  label: string;
  detail: string;
}

export interface RuleDto {
  id: string;
  kind: string;
  action: string;
  priority: number;
  enabled: boolean;
  reason: string;
  scope: string;
  match: Record<string, unknown>;
}

export interface RevisionDto {
  id: string;
  seq: number;
  parent: string | null;
  message: string;
  created_at: string;
  digest: string;
  plan_digest: string;
  rules: RuleDto[];
  saved: boolean;
  applied: boolean;
}

export interface DraftDto {
  base: string | null;
  head: string | null;
  version: number;
  rules: RuleDto[];
}

/** Entrada del journal simulado: el historial llega ya con sus desenlaces. */
export interface OperationSeed {
  id: string;
  kind: 'apply' | 'rollback' | 'cleanup' | 'rebind';
  state: string;
  result: string | null;
  error: string | null;
  created_at: string;
}

export interface Scenario {
  readonly name: ScenarioName;
  /** Nombre de plataforma que publica el backend (`linux`, `windows`, …). */
  readonly platform: string;
  readonly transport: string;
  /** Versión del paquete que la instancia declara. */
  readonly version: string;
  readonly capabilities: readonly CapabilityDto[];
  readonly sources: readonly SourceDto[];
  readonly draft: DraftDto;
  readonly revisions: readonly RevisionDto[];
  /** El helper privilegiado responde (`baseline`) o no está disponible. */
  readonly helper: { readonly available: boolean; readonly reason: string };
  /** Veredicto de la verificación independiente en este escenario. */
  readonly verification: 'blocked' | 'inconclusive';
  /** Journal simulado: una operación pendiente y otra fallida llegan resueltas. */
  readonly operations: readonly OperationSeed[];
}

const LINUX_IMPLEMENTATIONS = {
  execution: 'cgroup v2 (systemd-run --user --scope)',
  scope: 'network namespace',
  observation: '/proc',
  capture: 'tcpdump/tshark → Zeek',
  enforcement: 'nftables (helper con sudo)',
  helper: 'helper privilegiado por stdin/stdout',
  install: 'bash',
} as const;

const WINDOWS_IMPLEMENTATIONS = {
  execution: 'Job Objects',
  scope: 'identidad de seguridad dedicada (SID)',
  observation: 'tabla de conexiones + ETW',
  capture: 'Pktmon → PCAP → Zeek',
  enforcement: 'WFP (Fwpuclnt)',
  helper: 'servicio local por Named Pipe',
  install: 'PowerShell',
} as const;

function linuxCapabilities(options: { helperInstalled: boolean }): CapabilityDto[] {
  return [
    {
      name: 'execution',
      implementation: LINUX_IMPLEMENTATIONS.execution,
      state: 'available',
      reason: '',
      evidence: { capability: 'execution', platform: 'linux' },
    },
    {
      name: 'scope',
      implementation: LINUX_IMPLEMENTATIONS.scope,
      state: 'available',
      reason: '',
      evidence: { capability: 'scope', tool: 'unshare' },
    },
    {
      name: 'observation',
      implementation: LINUX_IMPLEMENTATIONS.observation,
      state: 'available',
      reason: '',
      evidence: { capability: 'observation', path: '/proc' },
    },
    {
      name: 'capture',
      implementation: LINUX_IMPLEMENTATIONS.capture,
      state: 'unavailable',
      reason: 'faltan herramientas de captura en PATH: tcpdump',
      evidence: { capability: 'capture' },
    },
    {
      name: 'enforcement',
      implementation: LINUX_IMPLEMENTATIONS.enforcement,
      state: 'available',
      reason: '',
      evidence: { capability: 'enforcement', tool: 'nft' },
    },
    {
      name: 'helper',
      implementation: LINUX_IMPLEMENTATIONS.helper,
      state: options.helperInstalled ? 'available' : 'unavailable',
      reason: options.helperInstalled
        ? ''
        : 'helper privilegiado no instalado en /usr/local/lib/aigate/aigate-helper',
      evidence: {
        capability: 'helper',
        path: '/usr/local/lib/aigate/aigate-helper',
      },
    },
    {
      name: 'install',
      implementation: LINUX_IMPLEMENTATIONS.install,
      state: 'available',
      reason: '',
      evidence: { capability: 'install', tool: 'bash' },
    },
  ];
}

function windowsCapabilities(): CapabilityDto[] {
  return [
    {
      name: 'execution',
      implementation: WINDOWS_IMPLEMENTATIONS.execution,
      state: 'unvalidated',
      reason: 'Job Objects implementados; no acreditados en Windows real',
      evidence: { capability: 'execution', platform: 'windows' },
    },
    {
      name: 'scope',
      implementation: WINDOWS_IMPLEMENTATIONS.scope,
      state: 'unvalidated',
      reason: 'el ámbito por SID está implementado; no acreditado en Windows real',
      evidence: { capability: 'scope' },
    },
    {
      name: 'observation',
      implementation: WINDOWS_IMPLEMENTATIONS.observation,
      state: 'unvalidated',
      reason: 'tabla de conexiones + ETW implementadas; no acreditadas en Windows real',
      evidence: { capability: 'observation' },
    },
    {
      name: 'capture',
      implementation: WINDOWS_IMPLEMENTATIONS.capture,
      state: 'unavailable',
      reason: 'Pktmon.exe no encontrado',
      evidence: { capability: 'capture', pktmon: 'C:/Windows/System32/Pktmon.exe' },
    },
    {
      name: 'enforcement',
      implementation: WINDOWS_IMPLEMENTATIONS.enforcement,
      state: 'unavailable',
      reason: 'Fwpuclnt.dll no encontrado',
      evidence: { capability: 'enforcement', wfp: 'C:/Windows/System32/Fwpuclnt.dll' },
    },
    {
      name: 'helper',
      implementation: WINDOWS_IMPLEMENTATIONS.helper,
      state: 'unsupported',
      reason: 'sin servicio de helper por Named Pipe en esta máquina',
      evidence: { capability: 'helper' },
    },
    {
      name: 'install',
      implementation: WINDOWS_IMPLEMENTATIONS.install,
      state: 'implemented',
      reason: 'sin sondeo de disponibilidad para esta responsabilidad',
      evidence: { capability: 'install', tool: 'pwsh' },
    },
  ];
}

const SOURCES: SourceDto[] = [
  {
    id: 'upload:demo-e6.jsonl',
    kind: 'upload',
    label: 'demo-e6.jsonl',
    detail: '120 eventos · subido por el operador',
  },
  {
    id: 'capture:zeek-2026-01-12',
    kind: 'capture',
    label: 'zeek 2026-01-12',
    detail: '84 conexiones · capturadas en el laboratorio',
  },
];

const RULE_ALLOW: RuleDto = {
  id: 'r-proveedor-allow',
  kind: 'whitelist',
  action: 'ALLOW',
  priority: 10,
  enabled: true,
  reason: 'tráfico del agente hacia el proveedor declarado',
  scope: 'agent:claude-code',
  match: {
    dst_net: ['160.79.104.0/23'],
    dst_port: [443],
    protocol: ['tcp'],
    direction: ['outbound'],
    domain: ['api.anthropic.com'],
    category: ['PROVIDER_API'],
  },
};

const RULE_BLOCK: RuleDto = {
  id: 'r-metadata-block',
  kind: 'deterministic',
  action: 'BLOCK',
  priority: 20,
  enabled: true,
  reason: 'metadatos del proveedor de nube: nunca desde el agente',
  scope: 'agent:claude-code',
  match: {
    dst_net: ['169.254.169.254/32'],
    dst_port: [80, 443],
    protocol: ['tcp'],
    direction: ['outbound'],
  },
};

const RULE_REVIEW: RuleDto = {
  id: 'r-comportamiento-review',
  kind: 'ml',
  action: 'REVIEW',
  priority: 30,
  enabled: false,
  reason: 'comportamiento agent-like: exige revisión humana antes de decidir',
  scope: 'agent:claude-code',
  match: { ml_score_min: 0.82 },
};

const RULES: RuleDto[] = [RULE_ALLOW, RULE_BLOCK, RULE_REVIEW];

const REVISIONS: RevisionDto[] = [
  {
    id: 'r0002',
    seq: 2,
    parent: 'r0001',
    message: 'bloqueo de metadatos del proveedor de nube',
    created_at: '2026-01-12T09:15:00Z',
    digest: 'sim:5f3a91c2',
    plan_digest: 'sim:plan-5f3a91c2',
    rules: [{ ...RULE_ALLOW }, { ...RULE_BLOCK }],
    saved: true,
    applied: true,
  },
  {
    id: 'r0001',
    seq: 1,
    parent: null,
    message: 'perímetro inicial del agente',
    created_at: '2026-01-08T17:40:00Z',
    digest: 'sim:8b1d04ae',
    plan_digest: 'sim:plan-8b1d04ae',
    rules: [{ ...RULE_ALLOW }],
    saved: true,
    applied: false,
  },
];

const EMPTY_DRAFT: DraftDto = { base: null, head: null, version: 0, rules: [] };

const OPERATION_APPLIED: OperationSeed = {
  id: '7a4c1e9b02d3f5a608c1',
  kind: 'apply',
  state: 'success',
  result: 'applied',
  error: null,
  created_at: '2026-01-12T09:16:20Z',
};

const OPERATION_FAILED: OperationSeed = {
  id: '2b9d7f4c10ae83d5e6f2',
  kind: 'cleanup',
  state: 'failed',
  result: 'failed',
  error: 'nft: la tabla AIGate no existe en el namespace del agente',
  created_at: '2026-01-11T18:02:44Z',
};

/** Operación enviada sin respuesta: resultado desconocido, pendiente de resolución. */
const OPERATION_PENDING: OperationSeed = {
  id: 'c3e18a5d97b240f6a8d1',
  kind: 'apply',
  state: 'sending',
  result: null,
  error: 'envío interrumpido: el helper no respondió',
  created_at: '2026-01-12T09:30:05Z',
};

export const SCENARIOS: Record<ScenarioName, Scenario> = {
  baseline: {
    name: 'baseline',
    platform: 'linux',
    transport: 'sudo',
    version: '0.1.0-simulado',
    capabilities: linuxCapabilities({ helperInstalled: true }),
    sources: SOURCES,
    draft: {
      base: 'r0002',
      head: 'r0002',
      version: 4,
      rules: RULES.map((rule) => ({ ...rule })),
    },
    revisions: REVISIONS.map((revision) => ({ ...revision })),
    helper: { available: true, reason: '' },
    verification: 'blocked',
    operations: [OPERATION_APPLIED, OPERATION_FAILED],
  },
  empty: {
    name: 'empty',
    platform: 'linux',
    transport: 'sudo',
    version: '0.1.0-simulado',
    capabilities: linuxCapabilities({ helperInstalled: false }),
    sources: [],
    draft: { ...EMPTY_DRAFT, rules: [] },
    revisions: [],
    helper: { available: false, reason: 'helper privilegiado no instalado' },
    verification: 'inconclusive',
    operations: [OPERATION_FAILED],
  },
  windows: {
    name: 'windows',
    platform: 'windows',
    transport: 'pipe',
    version: '0.1.0-simulado',
    capabilities: windowsCapabilities(),
    sources: [],
    draft: { ...EMPTY_DRAFT, rules: [] },
    revisions: [],
    helper: { available: false, reason: 'servicio de helper por Named Pipe no instalado' },
    verification: 'inconclusive',
    operations: [OPERATION_FAILED],
  },
  degraded: {
    name: 'degraded',
    platform: 'linux',
    transport: 'sudo',
    version: '0.1.0-simulado',
    capabilities: linuxCapabilities({ helperInstalled: false }),
    sources: SOURCES,
    draft: {
      base: 'r0002',
      head: 'r0002',
      version: 4,
      rules: RULES.map((rule) => ({ ...rule })),
    },
    revisions: REVISIONS.map((revision) => ({ ...revision })),
    helper: { available: false, reason: 'helper privilegiado no instalado' },
    verification: 'inconclusive',
    operations: [OPERATION_PENDING, OPERATION_APPLIED, OPERATION_FAILED],
  },
  offline: {
    name: 'offline',
    platform: 'linux',
    transport: 'sudo',
    version: '0.1.0-simulado',
    capabilities: linuxCapabilities({ helperInstalled: true }),
    sources: [],
    draft: { ...EMPTY_DRAFT, rules: [] },
    revisions: [],
    helper: { available: false, reason: 'sin comunicación con el helper' },
    verification: 'inconclusive',
    operations: [OPERATION_PENDING],
  },
};

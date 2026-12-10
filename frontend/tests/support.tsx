import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

import { routes } from '../src/app/router';

/** Respuesta mínima que el cliente consume: `ok`, `status` y `json()`. */
export interface FakeResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
}

/** Doble de una ruta: cuerpo JSON inmediato, o respuesta construida por el test. */
export type Stub =
  { readonly body: unknown } | { readonly respond: () => FakeResponse | Promise<FakeResponse> };

export function jsonResponse(body: unknown, status = 200): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** Respuesta que nunca llega: fija el estado de carga de una lectura. */
export function pendingResponse(): Promise<FakeResponse> {
  return new Promise<FakeResponse>(() => undefined);
}

export const CAPABILITIES = {
  platform: 'linux',
  transport: 'sudo',
  capabilities: [
    {
      name: 'execution',
      implementation: 'cgroup v2 (systemd-run --user --scope)',
      state: 'available',
    },
    { name: 'enforcement', implementation: 'nftables (helper con sudo)', state: 'available' },
    { name: 'scope', implementation: 'network namespace', state: 'available' },
  ],
};

/** `GET /api/v1/system/health`: identidad de la instancia, con su artefacto compilado. */
export const HEALTH = {
  status: 'ok',
  service: 'aigate',
  instance_id: '9f1c0a2b7d3e',
  version: '0.1.0',
  api_version: 'v1',
  started_at: '2026-12-08T21:00:00Z',
  uptime_seconds: 42.5,
  frontend: {
    state: 'ok',
    built_at: '2026-12-08T20:59:00Z',
    api_version: 'v1',
    message: '',
  },
};

export const EXECUTION_NOT_RUNNING = {
  supported: true,
  support_reason: '',
  status: 'NOT_RUNNING',
  reason: 'sin ejecución registrada',
  record: null,
  observation: null,
};

/** Nadie ha consultado al helper todavía: es el estado del baseline sin laboratorio. */
export const HELPER_NOT_CONSULTED = {
  record: null,
  checks: [
    { check: 'helper', ok: false, detail: 'sin consultar' },
    { check: 'versión', ok: false, detail: 'helper None / checkout 943363e7e3eb56d8' },
    { check: 'agente acreditado', ok: false, detail: 'proceso y namespace en vivo' },
    { check: 'namespace', ok: false, detail: 'sin ámbito fijado' },
    { check: 'recuperación', ok: true, detail: 'sin recuperación bloqueante' },
    { check: 'pendiente', ok: true, detail: 'sin pendiente' },
    { check: 'kernel coherente', ok: false, detail: 'sin consultar' },
    { check: 'revisión efectiva', ok: false, detail: 'Desconocida: sin consulta al helper' },
  ],
  correlation: {
    state: 'unknown',
    label: 'Desconocida: sin consulta al helper',
    epoch: null,
    generation: null,
    binding: null,
    namespace: null,
    agent: null,
    effective: null,
    store_digest: null,
  },
  apply_ready: false,
  unresolved: [],
};

export const SOURCES = [
  {
    id: 'fixture:events-lab-e7.json',
    kind: 'fixture',
    label: 'Fixture sintético · events-lab-e7.json',
    detail: 'FIXTURE público, no captura',
  },
];

/** Una decisión con la forma exacta que publica el motor (`engine.decide`). */
function decision(index: number, overrides: Record<string, unknown> = {}) {
  return {
    event_id: `lab-agent-18080-${index}`,
    origin: { kind: 'synthetic', source: 'fixtures/policy/events-lab-e7.json', historical: true },
    ts: 1767225600 + index,
    flow: {
      orig_h: '10.203.7.2',
      orig_p: 41000 + index,
      resp_h: index % 2 === 0 ? '10.203.7.1' : '10.203.7.9',
      resp_p: 18080,
      proto: index % 2 === 0 ? 'tcp' : 'udp',
      direction: 'outbound',
      session_id: null,
      flow_index: null,
      uid: null,
    },
    observed: {
      sni: null,
      http_host: 'fixture',
      domain: 'fixture',
      domain_conflict: false,
      service: ['http'],
      category: 'TOOL_LOCAL',
    },
    scope: {
      agent: 'lab-agent',
      provenance: 'historical',
      evidence: 'FIXTURE: agente de laboratorio en el netns aigate-e7',
      credits_current_membership: false,
    },
    ml: {
      status: 'disabled',
      reason: 'clasificación ML no solicitada',
      score: null,
      predicted_class: null,
      model_threshold: null,
      model_version: null,
      contract_id: null,
    },
    revision: 'r0002',
    action: 'ALLOW',
    basis: 'default',
    rule_id: null,
    rule_kind: null,
    reason: 'sin regla coincidente: política por defecto ALLOW con registro',
    would_be: null,
    overridden: [],
    missing_evidence: [],
    ml_rules_skipped: [],
    trace: [
      {
        rule_id: 'wl-demo-api',
        kind: 'whitelist',
        action: 'ALLOW',
        result: 'no_match',
        missing: [],
        detail: "ámbito 'lab-agent'",
      },
    ],
    enforcement: {
      state: 'not_applied',
      network_effect: false,
      translatable: false,
      meaning: 'sin traducción fiel al filtro de red',
      conditions: null,
      impediments: [
        'el motor de políticas no aplica cambios de red: estado efectivo sin aplicar',
        'sin regla ganadora: nada que aplicar',
      ],
    },
    ml_probability: { probability: 0.87, state: 'ok', reason: '' },
    ...overrides,
  };
}

export const DECISIONS = [0, 1, 2, 3, 4, 5].map((index) => decision(index));

export const MONITOR = {
  key: { source: '41224daff84051db', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
  decisions: DECISIONS,
  counts: { TOOL_LOCAL: 6 },
  facets: {
    scope: ['lab-agent (historical)'],
    category: ['TOOL_LOCAL'],
    action: ['ALLOW'],
    rule: ['por defecto'],
    protocol: ['tcp', 'udp'],
    direction: ['outbound'],
  },
  notes: [],
  events: 6,
  actions: { ALLOW: 6 },
  revision: 'r0002',
  unit: 'eventos (flujos completados)',
  mode: 'MONITOR',
  effective_state: 'not_applied',
  ml: { states: { disabled: 6 }, reasons: [], model_versions: [] },
  ml_probability: {
    model: 'models/flow-classifier',
    states: { ok: 6 },
    reasons: [],
    model_versions: ['flow-classifier-5'],
  },
  provenance: null,
  session: null,
  sources: ['synthetic:fixtures/policy/events-lab-e7.json'],
};

/**
 * Cuatro decisiones con las seis dimensiones variadas, para probar cada filtro por separado.
 *
 * Los valores filtrables son los del motor (`services.facets`): el ámbito lleva su procedencia, la
 * regla ausente es «por defecto» y la evidencia ausente se declara. El evento `varied-d` no tiene
 * instante, así que el filtro de tiempo lo deja fuera sin inventarle un momento.
 */
const VARIED_SPEC = [
  {
    eventId: 'varied-a',
    ts: 1767225600 as number | null,
    action: 'ALLOW',
    ruleId: null as string | null,
    proto: 'tcp' as string | null,
    direction: 'outbound',
    agent: 'lab-agent' as string | null,
    provenance: 'historical',
    category: 'TOOL_LOCAL' as string | null,
  },
  {
    eventId: 'varied-b',
    ts: 1767225602 as number | null,
    action: 'BLOCK',
    ruleId: 'blk-demo',
    proto: 'udp',
    direction: 'internal',
    agent: 'lab-agent',
    provenance: 'historical',
    category: 'PROVIDER_API',
  },
  {
    eventId: 'varied-c',
    ts: 1767225604 as number | null,
    action: 'REVIEW',
    ruleId: 'wl-demo',
    proto: 'tcp',
    direction: 'inbound',
    agent: null,
    provenance: 'external',
    category: 'PROVIDER_AUX',
  },
  {
    eventId: 'varied-d',
    ts: null as number | null,
    action: 'ALERT',
    ruleId: 'ml-demo',
    proto: null as string | null,
    direction: 'external',
    agent: 'lab-child',
    provenance: 'historical',
    category: null as string | null,
  },
];

export const VARIED_DECISIONS = VARIED_SPEC.map((spec, index) =>
  decision(index, {
    event_id: spec.eventId,
    ts: spec.ts,
    action: spec.action,
    rule_id: spec.ruleId,
    flow: {
      orig_h: '10.203.7.2',
      orig_p: 41000 + index,
      resp_h: '10.203.7.1',
      resp_p: 18080,
      proto: spec.proto,
      direction: spec.direction,
      session_id: null,
      flow_index: null,
      uid: null,
    },
    scope: {
      agent: spec.agent,
      provenance: spec.provenance,
      evidence: 'FIXTURE: ámbito del evento',
      credits_current_membership: false,
    },
    observed: {
      sni: null,
      http_host: spec.category === null ? null : 'fixture',
      domain: spec.category === null ? null : 'fixture',
      domain_conflict: false,
      service: ['http'],
      category: spec.category,
    },
  }),
);

/**
 * MONITOR de esas cuatro decisiones con las facetas **servidas** tal cual: el motor publica un
 * protocolo que ningún evento usa (`icmp`) y omite una dirección que uno de ellos sí tiene
 * (`outbound`). Si la consola ofreciera lo que hay en las decisiones en vez de lo que publica el
 * motor, estas dos listas no coincidirían y la prueba lo vería.
 */
export const MONITOR_VARIED = {
  ...MONITOR,
  decisions: VARIED_DECISIONS,
  counts: { PROVIDER_API: 1, PROVIDER_AUX: 1, TOOL_LOCAL: 1, 'sin evidencia': 1 },
  facets: {
    scope: ['lab-agent (historical)', 'lab-child (historical)', 'sin agente (external)'],
    category: ['PROVIDER_API', 'PROVIDER_AUX', 'TOOL_LOCAL', 'sin evidencia'],
    action: ['ALERT', 'ALLOW', 'BLOCK', 'REVIEW'],
    rule: ['blk-demo', 'ml-demo', 'por defecto', 'wl-demo'],
    protocol: ['icmp', 'sin dato', 'tcp', 'udp'],
    direction: ['external', 'inbound', 'internal'],
  },
  events: 4,
  actions: { ALERT: 1, ALLOW: 1, BLOCK: 1, REVIEW: 1 },
};

/** Treinta eventos para la paginación de 25 en 25 (`traffic.PAGE_SIZE`). */
export const MONITOR_MANY = {
  ...MONITOR,
  decisions: Array.from({ length: 30 }, (_, index) =>
    decision(index, { event_id: `many-${String(index).padStart(2, '0')}` }),
  ),
  counts: { TOOL_LOCAL: 30 },
  events: 30,
  actions: { ALLOW: 30 },
  ml: { states: { disabled: 30 }, reasons: [], model_versions: [] },
  ml_probability: {
    model: 'models/flow-classifier',
    states: { ok: 30 },
    reasons: [],
    model_versions: ['flow-classifier-5'],
  },
};

/** MONITOR con la probabilidad sin modelo: el motor declara `absent` por evento. */
export const MONITOR_NO_MODEL = {
  ...MONITOR,
  actions: { ALLOW: 6 },
  ml: {
    states: { absent: 6 },
    reasons: [
      'sin clasificación ML: No hay modelo en models/flow-classifier. Entrena con: make train',
    ],
    model_versions: [],
  },
  // La probabilidad informativa no tiene bundle: cada fila publica `N/D` con el motivo.
  ml_probability: {
    model: null,
    states: { absent: 6 },
    reasons: [
      'sin clasificación ML: No hay modelo en models/flow-classifier. Entrena con: make train',
    ],
    model_versions: [],
  },
  decisions: DECISIONS.map((item) => ({
    ...item,
    ml: {
      status: 'absent',
      reason:
        'sin clasificación ML: No hay modelo en models/flow-classifier. Entrena con: make train',
      score: null,
      predicted_class: null,
      model_threshold: null,
      model_version: null,
      contract_id: null,
    },
    ml_probability: {
      probability: null,
      state: 'absent',
      reason:
        'sin clasificación ML: No hay modelo en models/flow-classifier. Entrena con: make train',
    },
  })),
};

/** `GET /api/v1/traffic/evidence`: las distinciones del maestro §2, resueltas en backend. */
export const EVENT_EVIDENCE = {
  key: { source: '41224daff84051db', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
  event_id: 'lab-agent-18080-1',
  classes: [
    {
      class: 'Contexto de agente (histórico)',
      basis: 'perímetro registrado en el manifiesto; no acredita pertenencia actual',
    },
    {
      class: 'Servicio de IA (destino)',
      basis: 'categoría PROVIDER_API por provenance-rules-v1 (nombre o IP observados)',
    },
  ],
  provenance: null,
};

/**
 * Fotograma del replay que publica el servidor (`GET /api/v1/traffic/replay`).
 *
 * En el instante 0 no hay eventos visibles; con `offset` alto, los seis. El cliente no calcula
 * nada de esto: se limita a pintarlo.
 */
export const REPLAY = {
  key: { source: '41224daff84051db', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
  position: 0,
  speed: 5,
  frame: { revealed: [], duration: 8, untimed: 0, start: 0, done: false },
  visible: DECISIONS,
};

/** Fotograma con los eventos ya revelados: lo que el servidor devuelve al avanzar el reloj. */
export const REPLAY_DONE = {
  ...REPLAY,
  position: 8,
  frame: { revealed: DECISIONS, duration: 8, untimed: 0, start: 0, done: true },
};

const RULE_BLOCKED = {
  id: 'blk-demo-blocked',
  kind: 'blacklist',
  action: 'BLOCK',
  scope: 'agent:lab-demo',
  priority: 100,
  enabled: true,
  reason: 'endpoint de prueba bloqueado por nombre exacto',
  match: { domain: ['demo-blocked.lab.invalid'] },
};

const RULE_ALLOWED = {
  id: 'wl-demo-api',
  kind: 'whitelist',
  action: 'ALLOW',
  scope: 'agent:lab-demo',
  priority: 100,
  enabled: true,
  reason: 'API de demostración permitida',
  match: { domain: ['demo-api.lab.invalid'] },
};

export const DRAFT = {
  version: 4,
  head: 'r0002',
  base: 'r0002',
  rules: [RULE_BLOCKED, RULE_ALLOWED],
};

export const RULES_SCHEMA = {
  kinds: ['blacklist', 'deterministic', 'ml', 'whitelist'],
  actions: ['ALLOW', 'ALERT', 'BLOCK', 'REVIEW'],
  allowed_actions: {
    whitelist: ['ALLOW'],
    blacklist: ['BLOCK'],
    deterministic: ['BLOCK', 'ALERT', 'REVIEW'],
    ml: ['ALERT', 'REVIEW'],
  },
  protocols: ['tcp', 'udp', 'icmp'],
  directions: ['outbound', 'inbound', 'internal', 'external'],
  categories: ['PROVIDER_API', 'PROVIDER_AUX', 'TOOL_LOCAL', 'UNKNOWN_IN_SESSION'],
  default_priority: 100,
  selector_table: [
    {
      selector: 'scope agent:<nombre>',
      decision: 'condición previa de cualquier regla de agente',
      mechanism:
        'el laboratorio de red verifica en vivo namespace/cgroup del agente y descendientes',
      limitation: 'historical/declared/external no acreditan pertenencia actual',
    },
  ],
};

export const REVISIONS = [
  {
    id: 'r0002',
    parent: 'r0001',
    created_at: '2026-12-08T18:14:46Z',
    message: 'demo de extremo a extremo: bloqueo del endpoint de prueba',
    restored_from: null,
    rules: 2,
    enabled: 2,
    digest: 'd61cd88c652bd1a4',
    is_head: true,
    saved: true,
    applied: false,
  },
  {
    id: 'r0001',
    parent: null,
    created_at: '2026-12-08T17:00:00Z',
    message: 'revisión inicial',
    restored_from: null,
    rules: 1,
    enabled: 1,
    digest: 'aaaa1111bbbb2222',
    is_head: false,
    saved: true,
    applied: false,
  },
];

export const NO_DIFF = {
  from: 'head',
  to: 'draft',
  added: [],
  removed: [],
  changed: [],
  unchanged: 2,
};

export const VALIDATION = { ok: true, errors: [], warnings: [], rules: [] };

export const SIMULATION = {
  at: '2026-12-08T21:40:41Z',
  key: {
    source: '41224daff84051db',
    base: { ref: 'r0002', digest: 'd61cd88c652bd1a4' },
    candidate: { ref: 'draft', version: 4, digest: 'd61cd88c652bd1a4' },
    model: null,
  },
  impact: {
    unit: 'eventos (flujos completados)',
    totals: { events: 6, action_changed: 0, explanation_changed: 0, unchanged: 6 },
    transitions: {},
    responsible_rules: {},
    examples: { action: [], explanation: [] },
    limitations: [
      'eventos históricos: la simulación no prueba conectividad; el laboratorio de red lo demostrará',
    ],
  },
  plan: {
    revision: 'draft',
    effective_state: 'not_applied',
    requires_live_scope_check: ['agent:lab-demo'],
    rules: [
      {
        rule_id: 'wl-demo-api',
        kind: 'whitelist',
        action: 'ALLOW',
        scope: 'agent:lab-demo',
        status: 'not_required',
        mechanism: 'ninguno: ALLOW coincide con la política por defecto',
        conditions: null,
        limitations: [],
        conflicts: [],
        exceptions: [],
      },
    ],
    install_order: [],
    excluded: [],
    selector_table: [
      {
        selector: 'scope agent:<nombre>',
        decision: 'condición previa de cualquier regla de agente',
        mechanism: 'el laboratorio de red verifica en vivo namespace/cgroup del agente',
        limitation: 'historical/declared/external no acreditan pertenencia actual',
      },
    ],
    summary: {
      translatable: [],
      monitor_only: [],
      not_required: ['wl-demo-api'],
      meaning:
        'revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo; no autoriza a aplicar',
    },
  },
  validation: { ref: 'draft', ok: true, errors: [], warnings: [] },
};

export const OPERATIONS = { operations: [], unresolved: [] };

export const EVIDENCE = { evidences: [], status_at: null };

export const CSRF_HEADER = 'x-aigate-csrf';
export const CSRF_TOKEN = 'testigo-de-prueba';

const DEFAULT_TABLE: Record<string, Stub> = {
  '/api/v1/session': {
    body: { session_cookie: 'aigate_session', csrf_token: CSRF_TOKEN, csrf_header: CSRF_HEADER },
  },
  '/api/v1/system/capabilities': { body: CAPABILITIES },
  '/api/v1/system/health': { body: HEALTH },
  '/api/v1/execution/status': { body: EXECUTION_NOT_RUNNING },
  '/api/v1/enforcement/status': { body: HELPER_NOT_CONSULTED },
  '/api/v1/sources': { body: SOURCES },
  '/api/v1/traffic/monitor': { body: MONITOR },
  '/api/v1/traffic/replay': { body: REPLAY },
  '/api/v1/traffic/evidence': { body: EVENT_EVIDENCE },
  '/api/v1/rules/draft': { body: DRAFT },
  '/api/v1/rules/schema': { body: RULES_SCHEMA },
  '/api/v1/rules/validate': { body: VALIDATION },
  '/api/v1/revisions': { body: REVISIONS },
  '/api/v1/revisions/diff': { body: NO_DIFF },
  '/api/v1/simulation': { body: SIMULATION },
  '/api/v1/operations': { body: OPERATIONS },
  '/api/v1/verification/evidence': { body: EVIDENCE },
};

/** Sustituye `fetch` por una tabla de rutas; las no declaradas contestan 404 del contrato. */
export function stubApi(overrides: Record<string, Stub> = {}): void {
  const table: Record<string, Stub> = { ...DEFAULT_TABLE, ...overrides };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const path = new URL(String(input), 'http://127.0.0.1').pathname;
      const entry = table[path];
      if (entry === undefined) {
        return jsonResponse({ error: { code: 'not_found', message: `no existe ${path}` } }, 404);
      }
      return 'respond' in entry ? entry.respond() : jsonResponse(entry.body);
    }),
  );
}

/** Rutas pedidas hasta ahora, para afirmar qué se consultó y qué no. */
export function requestedPaths(): string[] {
  return vi.mocked(fetch).mock.calls.map(([input]) => String(input));
}

/** Monta la consola completa en memoria; devuelve el router para inspeccionar la URL. */
export function renderApp(initialEntries: readonly string[] = ['/']) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [...initialEntries] });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client, router };
}

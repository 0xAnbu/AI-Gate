/**
 * Handlers MSW del contrato `/api/v1`.
 *
 * Cada handler responde con la forma exacta del contrato —códigos de estado,
 * `{ error: { code, message, fields } }` y los cuerpos que publican las rutas—
 * apoyándose en los módulos de simulación. El escenario `offline` hace que toda
 * respuesta sea un fallo de comunicación, que es lo que la consola debe saber
 * mostrar.
 *
 * Los handlers no conceden nada: el modo simulado no ejecuta operaciones
 * reales, porque aquí no hay helper, ni sistema de archivos, ni red.
 */

import { http, HttpResponse, type JsonBodyType } from 'msw';

import { isRecord } from './json';
import * as enforcement from './enforcement';
import * as rules from './rules';
import { activeScenario, mockState, MockContractError, nowIso } from './state';
import * as traffic from './traffic';

const BASE = '*/api/v1';

/** Sesión simulada: el token no protege nada, solo permite mutaciones del mock. */
const SESSION = {
  session_cookie: 'aigate_session',
  csrf_token: 'simulado-csrf-token',
  csrf_header: 'x-aigate-csrf',
};

function failure(error: unknown): Response {
  if (error instanceof MockContractError) {
    const payload: Record<string, unknown> = { code: error.code, message: error.message };
    if (error.fields !== undefined) payload.fields = error.fields;
    if (error.details !== undefined) payload.details = error.details;
    return HttpResponse.json({ error: payload }, { status: error.status });
  }
  console.error('[mock] fallo inesperado al componer la respuesta', error);
  return HttpResponse.json(
    { error: { code: 'internal_error', message: 'El modo simulado falló al responder.' } },
    { status: 500 },
  );
}

function invalid(message: string): MockContractError {
  return new MockContractError(422, 'validation_failed', message);
}

/**
 * Ejecuta el cuerpo del handler y traduce un error de contrato a su respuesta.
 * En el escenario `offline` toda respuesta es un fallo de comunicación.
 *
 * El cuerpo lo componen los módulos de simulación y el OpenAPI no tipa estas
 * respuestas (`dict[str, Any]`), así que el adaptador es la frontera donde el
 * cuerpo se entrega como JSON.
 */
function handle(run: () => unknown, status = 200): Response {
  if (mockState().scenario === 'offline') return HttpResponse.error();
  try {
    return HttpResponse.json(run() as JsonBodyType, { status });
  } catch (error) {
    return failure(error);
  }
}

function queryNumber(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function queryFlag(url: URL, name: string): boolean {
  const raw = url.searchParams.get(name);
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function queryText(url: URL, name: string): string {
  return url.searchParams.get(name) ?? '';
}

function expectedVersionOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function draftOptions(url: URL) {
  return {
    expectedVersion: queryNumber(url, 'expected_version'),
    acknowledgeEmptySelector: queryFlag(url, 'acknowledge_empty_selector'),
  };
}

/** Cuerpo de `POST /enforcement/confirm`. */
function confirmationFrom(body: unknown): { id: string; acknowledgeRemoval: boolean } {
  if (!isRecord(body) || typeof body.confirmation_id !== 'string' || body.confirmation_id === '') {
    throw invalid('El cuerpo debe incluir `confirmation_id`.');
  }
  return {
    id: body.confirmation_id,
    acknowledgeRemoval: body.acknowledge_removal === true,
  };
}

/** Cuerpo de `POST /rules/{id}/enabled`. */
function enabledFrom(body: unknown): { enabled: boolean; expectedVersion: number | null } {
  if (!isRecord(body) || typeof body.enabled !== 'boolean') {
    throw invalid('El cuerpo debe incluir `enabled`.');
  }
  return { enabled: body.enabled, expectedVersion: expectedVersionOf(body.expected_version) };
}

/** Cuerpo de `POST /revisions` y `POST /revisions/{id}/restore`. */
function revisionMessageFrom(body: unknown): { message: string; expectedVersion: number | null } {
  if (!isRecord(body)) throw invalid('El cuerpo debe ser un objeto JSON.');
  return {
    message: typeof body.message === 'string' ? body.message : '',
    expectedVersion: expectedVersionOf(body.expected_version),
  };
}

export const handlers = [
  http.get(`${BASE}/session`, () => handle(() => SESSION)),

  http.get(`${BASE}/system/health`, () =>
    handle(() => {
      const state = mockState();
      const scenario = activeScenario();
      const startedAt = nowIso(state.startedAt);
      return {
        service: 'aigate',
        status: 'ok',
        instance_id: `simulado-${scenario.name}`,
        version: scenario.version,
        api_version: 'v1',
        started_at: startedAt,
        uptime_seconds: Math.max(0, Math.round((Date.now() - state.startedAt) / 1000)),
        frontend: {
          state: 'ok',
          api_version: 'v1',
          built_at: startedAt,
          message: 'artefacto simulado: MSW responde en lugar del backend',
        },
      };
    }),
  ),

  http.get(`${BASE}/system/capabilities`, () =>
    handle(() => {
      const scenario = activeScenario();
      return {
        platform: scenario.platform,
        transport: scenario.transport,
        capabilities: scenario.capabilities.map((capability) => ({ ...capability })),
      };
    }),
  ),

  http.get(`${BASE}/sources`, () => handle(() => traffic.listSources())),

  http.post(`${BASE}/sources/upload`, async ({ request }) => {
    try {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) throw invalid('Falta el campo `file`.');
      return handle(() => traffic.uploadSource(file.name, file.size), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/traffic/monitor`, async ({ request }) => {
    const body: unknown = await request.json();
    return handle(() => traffic.monitorTraffic(body));
  }),

  http.get(`${BASE}/traffic/evidence`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      return traffic.evidenceOfDecision(queryText(url, 'source_id'), queryText(url, 'event_id'));
    }),
  ),

  http.get(`${BASE}/traffic/replay`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      return traffic.replayFrameOf(
        queryText(url, 'source_id'),
        queryNumber(url, 'offset') ?? 0,
        queryNumber(url, 'speed') ?? 1,
      );
    }),
  ),

  http.post(`${BASE}/simulation`, async ({ request }) => {
    const body: unknown = await request.json();
    return handle(() => traffic.simulateDraft(body));
  }),

  http.get(`${BASE}/rules/schema`, () => handle(() => rules.rulesSchema())),

  http.get(`${BASE}/rules/draft`, () => handle(() => rules.draftSnapshot())),

  http.post(`${BASE}/rules/validate`, async ({ request }) => {
    const body: unknown = await request.json();
    return handle(() => rules.validateRuleSet(body));
  }),

  http.post(`${BASE}/rules/import`, async ({ request }) => {
    const body: unknown = await request.json();
    if (!isRecord(body) || !Array.isArray(body.rules)) {
      return failure(invalid('El cuerpo debe incluir `rules`.'));
    }
    const items: unknown[] = body.rules;
    const expectedVersion = expectedVersionOf(body.expected_version);
    const acknowledgeEmptySelector = body.acknowledge_empty_selector === true;
    return handle(() => rules.replaceDraft(items, { expectedVersion, acknowledgeEmptySelector }));
  }),

  http.post(`${BASE}/rules`, async ({ request }) => {
    const body: unknown = await request.json();
    const url = new URL(request.url);
    const options = draftOptions(url);
    return handle(() => rules.createRule(body, options), 201);
  }),

  http.put(`${BASE}/rules/:ruleId`, async ({ request, params }) => {
    const body: unknown = await request.json();
    const url = new URL(request.url);
    const options = draftOptions(url);
    const ruleId = String(params.ruleId);
    return handle(() => rules.updateRule(ruleId, body, options));
  }),

  http.delete(`${BASE}/rules/:ruleId`, ({ request, params }) =>
    handle(() => {
      const url = new URL(request.url);
      return rules.deleteRule(String(params.ruleId), draftOptions(url));
    }),
  ),

  http.post(`${BASE}/rules/:ruleId/enabled`, async ({ request, params }) => {
    const body: unknown = await request.json();
    try {
      const { enabled, expectedVersion } = enabledFrom(body);
      const ruleId = String(params.ruleId);
      return handle(() => rules.setRuleEnabled(ruleId, enabled, expectedVersion));
    } catch (error) {
      return failure(error);
    }
  }),

  http.get(`${BASE}/revisions`, () => handle(() => rules.listRevisions())),

  http.get(`${BASE}/revisions/diff`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      return rules.diffRevisions(queryText(url, 'old'), queryText(url, 'new'));
    }),
  ),

  http.get(`${BASE}/revisions/:revisionId`, ({ params }) =>
    handle(() => rules.readRevision(String(params.revisionId))),
  ),

  http.post(`${BASE}/revisions`, async ({ request }) => {
    const body: unknown = await request.json();
    try {
      const { message, expectedVersion } = revisionMessageFrom(body);
      return handle(() => rules.saveDraft(message, expectedVersion), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/revisions/:revisionId/restore`, async ({ request, params }) => {
    const body: unknown = await request.json();
    try {
      const { message, expectedVersion } = revisionMessageFrom(body);
      const revisionId = String(params.revisionId);
      return handle(() => rules.restoreRevision(revisionId, message, expectedVersion), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.get(`${BASE}/enforcement/status`, () => handle(() => enforcement.statusView())),

  http.post(`${BASE}/enforcement/status/refresh`, () => handle(() => enforcement.refreshStatus())),

  http.post(`${BASE}/enforcement/prepare`, async ({ request }) => {
    const body: unknown = await request.json();
    if (!isRecord(body)) return failure(invalid('El cuerpo debe ser un objeto JSON.'));
    const kind: unknown = body.kind;
    const ref: unknown = body.ref;
    return handle(() => enforcement.prepare(kind, ref), 201);
  }),

  http.post(`${BASE}/enforcement/confirm`, async ({ request }) => {
    const body: unknown = await request.json();
    try {
      const { id, acknowledgeRemoval } = confirmationFrom(body);
      return handle(() => enforcement.confirm(id, acknowledgeRemoval));
    } catch (error) {
      return failure(error);
    }
  }),

  http.get(`${BASE}/operations`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      const limit = queryNumber(url, 'limit') ?? 50;
      return enforcement.listOperations(Math.max(1, Math.min(500, Math.trunc(limit))));
    }),
  ),

  http.get(`${BASE}/operations/:opId`, ({ params }) =>
    handle(() => enforcement.readOperation(String(params.opId))),
  ),

  http.post(`${BASE}/operations/:opId/resolve`, ({ params }) =>
    handle(() => enforcement.resolveOperation(String(params.opId))),
  ),

  http.get(`${BASE}/execution/status`, () => handle(() => enforcement.executionView())),

  http.get(`${BASE}/verification/evidence`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      const limit = queryNumber(url, 'limit') ?? 50;
      return enforcement.evidenceCollection(Math.max(1, Math.min(500, Math.trunc(limit))));
    }),
  ),

  http.post(`${BASE}/verification`, () => handle(() => enforcement.runVerification(), 201)),

  /**
   * Red de seguridad: ninguna ruta del contrato se reenvía al backend real.
   * Una ruta que el modo simulado no implementa responde un error explícito;
   * nunca hace `passthrough`, así que el modo mock no puede ejecutar nada real.
   */
  http.all(`${BASE}/*`, ({ request }) => {
    if (mockState().scenario === 'offline') return HttpResponse.error();
    const path = new URL(request.url).pathname;
    return failure(
      new MockContractError(
        501,
        'unsupported',
        `El modo simulado no responde a ${request.method} ${path}: no se reenvía al backend.`,
      ),
    );
  }),
];

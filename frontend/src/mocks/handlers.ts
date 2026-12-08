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

import { http, HttpResponse } from 'msw';

import { isRecord } from './json';
import * as enforcement from './enforcement';
import * as rules from './rules';
import { activeScenario, mockState, MockContractError, nowIso } from './state';
import * as traffic from './traffic';

const BASE = '*/api/v1';

/** Cuerpos que componen los handlers: objetos del contrato o listas de ellos. */
type JsonBody = Record<string, unknown> | unknown[];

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

/**
 * Ejecuta el cuerpo del handler y traduce un error de contrato a su respuesta.
 * En el escenario `offline` toda respuesta es un fallo de comunicación.
 */
function handle(run: () => JsonBody, status = 200): Response {
  if (mockState().scenario === 'offline') return HttpResponse.error();
  try {
    return HttpResponse.json(run(), { status });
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

function confirmationIdOf(value: unknown): string {
  if (typeof value === 'string' && value.trim() !== '') return value;
  throw new MockContractError(
    422,
    'validation_failed',
    'El cuerpo debe incluir `confirmation_id`.',
  );
}

function draftOptions(url: URL) {
  return {
    expectedVersion: queryNumber(url, 'expected_version'),
    acknowledgeEmptySelector: queryFlag(url, 'acknowledge_empty_selector'),
  };
}

function enabledBody(value: unknown): { enabled: boolean; expectedVersion: number | null } {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    throw new MockContractError(422, 'validation_failed', 'El cuerpo debe incluir `enabled`.');
  }
  const expected = value.expected_version;
  return {
    enabled: value.enabled,
    expectedVersion: typeof expected === 'number' && Number.isFinite(expected) ? expected : null,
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
    if (mockState().scenario === 'offline') return HttpResponse.error();
    try {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        throw new MockContractError(422, 'validation_failed', 'Falta el campo `file`.');
      }
      return HttpResponse.json(traffic.uploadSource(file.name, file.size), { status: 201 });
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/traffic/monitor`, async ({ request }) =>
    handle(() => traffic.monitorTraffic(await request.json())),
  ),

  http.get(`${BASE}/traffic/evidence`, ({ request }) =>
    handle(() => {
      const url = new URL(request.url);
      return traffic.evidenceOfDecision(
        queryText(url, 'source_id'),
        queryText(url, 'event_id'),
      );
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

  http.post(`${BASE}/simulation`, async ({ request }) =>
    handle(() => traffic.simulateDraft(await request.json())),
  ),

  http.get(`${BASE}/rules/schema`, () => handle(() => rules.rulesSchema())),

  http.get(`${BASE}/rules/draft`, () => handle(() => rules.draftSnapshot())),

  http.post(`${BASE}/rules/validate`, async ({ request }) =>
    handle(() => rules.validateRuleSet(await request.json())),
  ),

  http.post(`${BASE}/rules/import`, async ({ request }) => {
    try {
      const body = await request.json();
      if (!isRecord(body) || !Array.isArray(body.rules)) {
        throw new MockContractError(422, 'validation_failed', 'El cuerpo debe incluir `rules`.');
      }
      return handle(
        () =>
          rules.replaceDraft(body.rules, {
            expectedVersion:
              typeof body.expected_version === 'number' ? body.expected_version : null,
            acknowledgeEmptySelector: body.acknowledge_empty_selector === true,
          }),
        200,
      );
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/rules`, async ({ request }) => {
    try {
      const url = new URL(request.url);
      const body = await request.json();
      return handle(() => rules.createRule(body, draftOptions(url)), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.put(`${BASE}/rules/:ruleId`, async ({ request, params }) => {
    try {
      const url = new URL(request.url);
      const body = await request.json();
      return handle(
        () => rules.updateRule(String(params.ruleId), body, draftOptions(url)),
        200,
      );
    } catch (error) {
      return failure(error);
    }
  }),

  http.delete(`${BASE}/rules/:ruleId`, ({ request, params }) =>
    handle(() => {
      const url = new URL(request.url);
      return rules.deleteRule(String(params.ruleId), draftOptions(url));
    }),
  ),

  http.post(`${BASE}/rules/:ruleId/enabled`, async ({ request, params }) => {
    try {
      const body = enabledBody(await request.json());
      return handle(
        () => rules.setRuleEnabled(String(params.ruleId), body.enabled, body.expectedVersion),
        200,
      );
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
    try {
      const body = await request.json();
      if (!isRecord(body)) {
        throw new MockContractError(422, 'validation_failed', 'El cuerpo debe ser un objeto.');
      }
      const message = typeof body.message === 'string' ? body.message : '';
      const expected = typeof body.expected_version === 'number' ? body.expected_version : null;
      return handle(() => rules.saveDraft(message, expected), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/revisions/:revisionId/restore`, async ({ request, params }) => {
    try {
      const body = await request.json();
      if (!isRecord(body)) {
        throw new MockContractError(422, 'validation_failed', 'El cuerpo debe ser un objeto.');
      }
      const message = typeof body.message === 'string' ? body.message : '';
      const expected = typeof body.expected_version === 'number' ? body.expected_version : null;
      return handle(
        () => rules.restoreRevision(String(params.revisionId), message, expected),
        201,
      );
    } catch (error) {
      return failure(error);
    }
  }),

  http.get(`${BASE}/enforcement/status`, () => handle(() => enforcement.statusView())),

  http.post(`${BASE}/enforcement/status/refresh`, () =>
    handle(() => enforcement.refreshStatus()),
  ),

  http.post(`${BASE}/enforcement/prepare`, async ({ request }) => {
    try {
      const body = await request.json();
      if (!isRecord(body)) {
        throw new MockContractError(422, 'validation_failed', 'El cuerpo debe ser un objeto.');
      }
      return handle(() => enforcement.prepare(body.kind, body.ref), 201);
    } catch (error) {
      return failure(error);
    }
  }),

  http.post(`${BASE}/enforcement/confirm`, async ({ request }) => {
    try {
      const body = await request.json();
      if (!isRecord(body)) {
        throw new MockContractError(422, 'validation_failed', 'El cuerpo debe ser un objeto.');
      }
      return handle(
        () => enforcement.confirm(confirmationIdOf(body.confirmation_id), body.acknowledge_removal),
        200,
      );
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

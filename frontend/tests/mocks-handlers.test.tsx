import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { apiGet, apiRequest, setApiBaseUrl } from '../src/api/client';
import { ApiError } from '../src/api/errors';
import { resetSession } from '../src/api/session';
import { handlers } from '../src/mocks/handlers';
import { mockState, resetMockState } from '../src/mocks/state';

/**
 * El modo simulado se prueba contra su propio servidor MSW: mismas rutas,
 * mismos códigos y mismos cuerpos que el contrato. Cada caso comprueba una
 * situación que la consola debe saber mostrar sin backend.
 */
const server = setupServer(...handlers);

const BASE = 'http://mock.local/api/v1';

interface MonitorBody {
  decisions: unknown[];
  counts: Record<string, number>;
  key: { source: string; ref: { ref: string } };
}

interface DraftBody {
  version: number;
  rules: { id: string }[];
  head: string | null;
}

interface SimulationBody {
  key: { candidate: { version: number; digest: string } };
  impact: { totals: { events: number } } | null;
  plan: { install_order: string[] } | null;
  validation: { ok: boolean } | null;
}

interface StatusBody {
  record: { response: Record<string, unknown> | null; error: string | null } | null;
  checks: { check: string; ok: boolean }[];
  apply_ready: boolean;
  unresolved: unknown[];
}

interface OperationsBody {
  operations: { id: string; state: string; label: string; resolved: boolean }[];
  unresolved: { id: string; state: string }[];
}

interface EvidenceBody {
  evidence: {
    id: string;
    verdicts: { verdict: string; verified: boolean }[];
    helper_error: string | null;
  };
}

/** Devuelve el fallo del contrato que produce la petición (nunca su éxito). */
async function failureOf(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('se esperaba un fallo del contrato y la petición respondió bien');
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  resetSession();
  setApiBaseUrl(BASE);
  resetMockState('baseline');
});

afterEach(() => {
  server.resetHandlers();
  resetSession();
});

describe('tráfico', () => {
  it('con fuente: publica las fuentes y las decisiones del motor', async () => {
    const sources = await apiGet<{ id: string; label: string }[]>('/sources');
    expect(sources).toHaveLength(2);
    expect(sources[0]?.id).toBe('upload:demo-e6.jsonl');

    const monitor = await apiRequest<MonitorBody>('/traffic/monitor', {
      method: 'POST',
      body: { source_id: 'capture:zeek-2026-01-12', ref: 'head' },
    });
    expect(monitor.decisions).toHaveLength(4);
    expect(monitor.counts['UNKNOWN']).toBe(2);
    // `head` se resuelve a la revisión publicada, igual que hace el backend.
    expect(monitor.key.ref.ref).toBe('r0002');
  });

  it('sin fuente: la lista llega vacía y monitorizar responde source_unavailable', async () => {
    resetMockState('empty');
    expect(await apiGet<unknown[]>('/sources')).toEqual([]);

    const error = await failureOf(
      apiRequest('/traffic/monitor', {
        method: 'POST',
        body: { source_id: 'upload:demo-e6.jsonl', ref: 'head' },
      }),
    );
    expect(error.status).toBe(404);
    expect(error.code).toBe('source_unavailable');
  });

  it('un evento inexistente no se inventa: 404 not_found', async () => {
    const error = await failureOf(
      apiGet('/traffic/evidence?source_id=capture:zeek-2026-01-12&event_id=e6-9999'),
    );
    expect(error.status).toBe(404);
    expect(error.code).toBe('not_found');
  });
});

describe('reglas y borrador', () => {
  it('con reglas: el borrador trae versión, base y las reglas publicadas', async () => {
    const draft = await apiGet<DraftBody>('/rules/draft');
    expect(draft.version).toBe(4);
    expect(draft.rules.map((rule) => rule.id)).toContain('r-metadata-block');
    expect(draft.head).toBe('r0002');
  });

  it('borrador vacío: sin reglas ni versión previa', async () => {
    resetMockState('empty');
    const draft = await apiGet<DraftBody>('/rules/draft');
    expect(draft.version).toBe(0);
    expect(draft.rules).toEqual([]);
  });

  it('conflicto de edición: una versión ajena responde 409 revision_conflict', async () => {
    const error = await failureOf(
      apiRequest('/rules?expected_version=1&acknowledge_empty_selector=true', {
        method: 'POST',
        body: {
          id: 'r-nueva',
          kind: 'blacklist',
          action: 'BLOCK',
          priority: 40,
          enabled: true,
          reason: 'prueba',
          scope: 'agent:claude-code',
          match: { dst_net: ['198.51.100.0/24'] },
        },
      }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('revision_conflict');
    expect((await apiGet<DraftBody>('/rules/draft')).version).toBe(4);
  });

  it('el alta con la versión vigente avanza el borrador', async () => {
    const mutation = await apiRequest<{ draft: DraftBody; rule_id: string }>(
      '/rules?expected_version=4',
      {
        method: 'POST',
        body: {
          id: 'r-nueva',
          kind: 'blacklist',
          action: 'BLOCK',
          priority: 40,
          enabled: true,
          reason: 'prueba',
          scope: 'agent:claude-code',
          match: { dst_net: ['198.51.100.0/24'] },
        },
      },
    );
    expect(mutation.rule_id).toBe('r-nueva');
    expect(mutation.draft.version).toBe(5);
  });

  it('una regla sin selectores exige reconocimiento explícito', async () => {
    const error = await failureOf(
      apiRequest('/rules?expected_version=4', {
        method: 'POST',
        body: {
          id: 'r-sin-selectores',
          kind: 'deterministic',
          action: 'ALERT',
          priority: 50,
          enabled: true,
          reason: 'prueba',
          scope: 'any',
          match: {},
        },
      }),
    );
    expect(error.status).toBe(422);
    expect(error.code).toBe('rule_invalid');
    expect(error.fields['r-sin-selectores.match']).toContain('no_selectors');
  });
});

describe('simulación', () => {
  it('devuelve impacto, plan y validación con la identidad del borrador', async () => {
    const simulation = await apiRequest<SimulationBody>('/simulation', {
      method: 'POST',
      body: { base: 'head', source_id: 'capture:zeek-2026-01-12', use_model: true },
    });
    expect(simulation.key.candidate.version).toBe(4);
    expect(simulation.impact?.totals.events).toBe(4);
    expect(simulation.plan).not.toBeNull();
    expect(simulation.validation?.ok).toBe(true);
  });

  it('sus resultados quedan obsoletos cuando el borrador cambia', async () => {
    const before = await apiRequest<SimulationBody>('/simulation', {
      method: 'POST',
      body: { base: 'head', use_model: false },
    });
    await apiRequest('/rules?expected_version=4&acknowledge_empty_selector=true', {
      method: 'POST',
      body: {
        id: 'r-desplazada',
        kind: 'ml',
        action: 'REVIEW',
        priority: 60,
        enabled: true,
        reason: 'prueba',
        scope: 'any',
        match: {},
      },
    });
    const after = await apiRequest<SimulationBody>('/simulation', {
      method: 'POST',
      body: { base: 'head', use_model: false },
    });
    // La vista compara la versión simulada con la vigente: al cambiar, el
    // resultado anterior ya no describe el borrador.
    expect(before.key.candidate.version).not.toBe(after.key.candidate.version);
    expect(before.key.candidate.digest).not.toBe(after.key.candidate.digest);
  });
});

describe('enforcement: helper disponible y no disponible', () => {
  it('con helper: estado reconciliado y listo para aplicar', async () => {
    const status = await apiGet<StatusBody>('/enforcement/status');
    expect(status.record?.response).not.toBeNull();
    expect(status.apply_ready).toBe(true);
    expect(status.checks.every((check) => check.ok)).toBe(true);
    expect(status.unresolved).toEqual([]);
  });

  it('sin helper: el estado declara el fallo y preparar responde precondition_failed', async () => {
    resetMockState('degraded');
    const status = await apiGet<StatusBody>('/enforcement/status');
    expect(status.record?.response).toBeNull();
    expect(status.record?.error).toContain('helper privilegiado no instalado');
    expect(status.checks.find((check) => check.check === 'helper')?.ok).toBe(false);

    const error = await failureOf(
      apiRequest('/enforcement/prepare', { method: 'POST', body: { kind: 'apply', ref: 'r0002' } }),
    );
    expect(error.status).toBe(422);
    expect(error.code).toBe('precondition_failed');
  });

  it('una confirmación caducada responde 409 stale', async () => {
    const prepared = await apiRequest<{ confirmation: { id: string } }>('/enforcement/prepare', {
      method: 'POST',
      body: { kind: 'apply', ref: 'r0002' },
    });
    const id = prepared.confirmation.id;
    const confirmation = mockState().confirmations[id];
    if (confirmation === undefined)
      throw new Error('la confirmación no está en el almacén simulado');
    confirmation.expires_at = '2000-01-01T00:00:00Z';

    const error = await failureOf(
      apiRequest('/enforcement/confirm', {
        method: 'POST',
        body: { confirmation_id: id, acknowledge_removal: false },
      }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('stale');
  });

  it('una confirmación ya no vigente tras refrescar el estado responde 409 stale', async () => {
    const prepared = await apiRequest<{ confirmation: { id: string } }>('/enforcement/prepare', {
      method: 'POST',
      body: { kind: 'apply', ref: 'r0002' },
    });
    await apiRequest('/enforcement/status/refresh', { method: 'POST' });

    const error = await failureOf(
      apiRequest('/enforcement/confirm', {
        method: 'POST',
        body: { confirmation_id: prepared.confirmation.id, acknowledge_removal: false },
      }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('stale');
  });

  it('una confirmación desconocida tampoco se adivina: 409 stale', async () => {
    const error = await failureOf(
      apiRequest('/enforcement/confirm', {
        method: 'POST',
        body: { confirmation_id: 'no-existe-esta-confirmacion', acknowledge_removal: false },
      }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('stale');
  });

  it('preparar y confirmar produce una única operación aplicada', async () => {
    const prepared = await apiRequest<{ confirmation: { id: string; kind: string } }>(
      '/enforcement/prepare',
      { method: 'POST', body: { kind: 'apply', ref: 'r0002' } },
    );
    const confirmationId = prepared.confirmation.id;
    const confirmed = await apiRequest<{ view: { state: string; resolved: boolean } }>(
      '/enforcement/confirm',
      {
        method: 'POST',
        body: { confirmation_id: confirmationId, acknowledge_removal: false },
      },
    );
    expect(confirmed.view.state).toBe('success');

    // La misma confirmación no genera una segunda petición: devuelve la misma.
    const repeated = await apiRequest<{ view: { state: string } }>('/enforcement/confirm', {
      method: 'POST',
      body: { confirmation_id: confirmationId, acknowledge_removal: false },
    });
    expect(repeated.view.state).toBe('success');
  });
});

describe('journal de operaciones', () => {
  it('con operación fallida: el historial conserva su desenlace', async () => {
    const journal = await apiGet<OperationsBody>('/operations');
    const failed = journal.operations.find((operation) => operation.state === 'failed');
    expect(failed?.label).toBe('Fallida; el estado anterior se conserva');
    expect(failed?.resolved).toBe(true);
  });

  it('con operación pendiente: aparece en `unresolved` y resolverla responde 409 stale', async () => {
    resetMockState('degraded');
    const journal = await apiGet<OperationsBody>('/operations');
    const pending = journal.unresolved[0];
    if (pending === undefined) throw new Error('el escenario degradado no declaró pendientes');
    expect(pending.state).toBe('sending');

    const error = await failureOf(
      apiRequest(`/operations/${pending.id}/resolve`, { method: 'POST' }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('stale');
  });

  it('una operación fallida se resuelve registrando lo observado, sin reenviar', async () => {
    const journal = await apiGet<OperationsBody>('/operations');
    const failed = journal.operations.find((operation) => operation.state === 'failed');
    if (failed === undefined) throw new Error('el escenario base no declaró una operación fallida');

    const resolved = await apiRequest<{ view: { resolved: boolean; state: string } }>(
      `/operations/${failed.id}/resolve`,
      { method: 'POST' },
    );
    expect(resolved.view.state).toBe('failed');
    expect(resolved.view.resolved).toBe(true);
  });
});

describe('capacidades por plataforma', () => {
  it('linux: estados declarados y helper disponible', async () => {
    const report = await apiGet<{
      platform: string;
      capabilities: { name: string; state: string }[];
    }>('/system/capabilities');
    expect(report.platform).toBe('linux');
    expect(report.capabilities.find((item) => item.name === 'helper')?.state).toBe('available');
    expect(report.capabilities.find((item) => item.name === 'capture')?.state).toBe('unavailable');
  });

  it('windows: sin helper y capacidades no acreditadas', async () => {
    resetMockState('windows');
    const report = await apiGet<{
      platform: string;
      transport: string;
      capabilities: { name: string; state: string }[];
    }>('/system/capabilities');
    expect(report.platform).toBe('windows');
    expect(report.transport).toBe('pipe');
    expect(report.capabilities.find((item) => item.name === 'helper')?.state).toBe('unsupported');
    expect(report.capabilities.find((item) => item.name === 'execution')?.state).toBe(
      'unvalidated',
    );
  });
});

describe('verificación independiente', () => {
  it('bloqueo verificado: la evidencia lo declara con su veredicto', async () => {
    const result = await apiRequest<EvidenceBody>('/verification', { method: 'POST' });
    const verdict = result.evidence.verdicts.find((item) => item.verdict === 'bloqueo verificado');
    expect(verdict?.verified).toBe(true);
    expect(result.evidence.helper_error).toBeNull();

    const stored = await apiGet<{ evidences: { current: boolean }[] }>('/verification/evidence');
    expect(stored.evidences[0]?.current).toBe(true);
  });

  it('evidencia inconclusa: el veredicto no afirma el bloqueo', async () => {
    resetMockState('degraded');
    const result = await apiRequest<EvidenceBody>('/verification', { method: 'POST' });
    expect(result.evidence.helper_error).toContain('helper privilegiado');
    const verdict = result.evidence.verdicts.find(
      (item) => item.verdict === 'bloqueo no verificado',
    );
    expect(verdict?.verified).toBe(false);
  });
});

describe('salvaguardas del modo simulado', () => {
  it('un fallo de comunicación llega como error de red, no como dato vacío', async () => {
    resetMockState('offline');
    const error = await failureOf(apiGet('/sources'));
    expect(error.code).toBe('network_error');
  });

  it('ninguna ruta del contrato se reenvía: lo no implementado responde 501', async () => {
    const error = await failureOf(apiGet('/ruta-que-no-existe'));
    expect(error.status).toBe(501);
    expect(error.code).toBe('unsupported');
  });

  it('la sesión simulada emite el token de las mutaciones', async () => {
    const session = await apiGet<{ csrf_token: string; csrf_header: string }>('/session');
    expect(session.csrf_header).toBe('x-aigate-csrf');
    expect(session.csrf_token).not.toBe('');
  });
});

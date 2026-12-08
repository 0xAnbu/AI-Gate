import { describe, expect, it } from 'vitest';

import { ApiError, apiErrorFrom } from './errors';
import { helperStatusOf, executionStatusOf } from './system';

describe('errores del contrato', () => {
  it('conserva código, mensaje y campos del sobre `error`', () => {
    const error = apiErrorFrom(
      { error: { code: 'validation_failed', message: 'Revisa los campos', fields: { a: 'x' } } },
      422,
      'otro',
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('validation_failed');
    expect(error.message).toBe('Revisa los campos');
    expect(error.status).toBe(422);
    expect(error.fields).toEqual({ a: 'x' });
  });

  it('no inventa un código de contrato cuando el cuerpo no lo es', () => {
    const error = apiErrorFrom('<html>502</html>', 502, 'La API respondió 502.');
    expect(error.code).toBe('http_502');
    expect(error.message).toBe('La API respondió 502.');
  });
});

describe('lecturas que el contrato no tipa', () => {
  it('estrecha el contexto de ejecución y descarta estados fuera del vocabulario', () => {
    expect(executionStatusOf({ status: 'VERIFIED', reason: 'ok', supported: true })).toEqual({
      status: 'VERIFIED',
      reason: 'ok',
      supported: true,
      record: null,
      observation: null,
    });
    expect(executionStatusOf({ status: 'INVENTADO' }).status).toBe('UNAVAILABLE');
    expect(executionStatusOf(null).supported).toBe(false);
  });

  it('lee el registro del lanzamiento y la última observación del contexto de ejecución', () => {
    const view = executionStatusOf({
      status: 'VERIFIED',
      record: {
        execution_id: 'e7-1',
        agent: { name: 'lab-agent' },
        cgroup: { path: '/user.slice/aigate-e7' },
        network_namespace: { name: 'aigate-e7', identity: '4026532000' },
        process: { pid: 4242, start_time_ticks: 999 },
        verification: { status: 'VERIFIED', observed_at: '2026-01-02T03:04:05Z' },
      },
      observation: { processes: 2, observed_at: '2026-01-02T03:04:06Z' },
    });
    expect(view.record).toEqual({
      agent: 'lab-agent',
      executionId: 'e7-1',
      cgroupPath: '/user.slice/aigate-e7',
      namespaceName: 'aigate-e7',
      namespaceIdentity: '4026532000',
      pid: 4242,
      startTimeTicks: 999,
      recordedStatus: 'VERIFIED',
      recordedAt: '2026-01-02T03:04:05Z',
    });
    expect(view.observation).toEqual({ processes: 2, observedAt: '2026-01-02T03:04:06Z' });
  });

  it('estrecha el estado del helper sin asumir el mejor caso', () => {
    expect(helperStatusOf({ record: null }).record).toBeNull();
    const view = helperStatusOf({
      record: {
        at: '2026-01-02T03:04:05Z',
        reason: { code: 'helper_timeout', message: 'no responde' },
        response: null,
      },
      correlation: { state: 'unknown' },
      apply_ready: false,
    });
    expect(view).toEqual({
      record: { at: '2026-01-02T03:04:05Z', response: null, reasonCode: 'helper_timeout' },
      correlationState: 'unknown',
      applyReady: false,
    });
  });

  it('publica la revisión efectiva y el consentimiento del kernel del helper', () => {
    const view = helperStatusOf({
      record: {
        at: '2026-01-02T03:04:05Z',
        reason: null,
        response: {
          ok: true,
          scope_verified: true,
          kernel_consistent: true,
          effective: { revision: 'r0002', digest: 'abc' },
          error: null,
        },
      },
      correlation: { state: 'reconciled' },
      apply_ready: true,
    });
    expect(view.record?.response).toEqual({
      ok: true,
      scopeVerified: true,
      kernelConsistent: true,
      effectiveRevision: 'r0002',
      errorCode: null,
    });
    expect(view.applyReady).toBe(true);
  });
});

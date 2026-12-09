import { describe, expect, it } from 'vitest';

import fixture from './fixtures/enforcement-status.json';
import { fetchHelperStatus } from '../src/api/enforcement';
import { stubApi } from './support';

/**
 * Frontera del contrato: la respuesta **real** de `GET /enforcement/status`.
 *
 * El fichero `fixtures/enforcement-status.json` no está escrito a mano: es el cuerpo que publica la
 * API (ver `tests/unit/test_api_enforcement.py::test_the_published_status_shape_matches_the_frontend_fixture`,
 * que falla si el servidor cambia la forma sin regenerarlo) con una revisión efectiva y una
 * recuperación `netns_changed` declaradas. Aquí se comprueba que el analizador del cliente lee esa
 * forma y no otra: un `current.*` de más, un `namespace` tratado como objeto o una correlación
 * anidada distinta dejan el estado del helper en «—» sin que nada falle en pantalla, y eso es
 * exactamente lo que este aserto impide.
 */
describe('forma del estado del helper publicada por el contrato', () => {
  it('deserializa recuperación, revisión efectiva y ámbito de la respuesta real', async () => {
    stubApi({ '/api/v1/enforcement/status': { body: fixture } });

    const status = await fetchHelperStatus();

    expect(status.record).not.toBeNull();
    // Ámbito: `response.namespace` es el `scope_id` como cadena.
    expect(status.record?.namespace).toBe('net:[7]');
    // Revisión efectiva del helper: `response.effective`, no `response.current.effective`.
    expect(status.record?.effectiveRevision).toBe('r0001');
    expect(status.record?.effectiveDigest).toBe('aaaaaaaaaaaaaaaa');
    // Recuperación: `response.recovery` con su código y su mensaje curado.
    expect(status.record?.recoveryCode).toBe('netns_changed');
    expect(status.record?.recoveryMessage).toContain('namespace');
    // Identidad y comprobaciones del helper.
    expect(status.record?.helperVersion).toBe('0123456789abcdef');
    expect(status.record?.scopeVerified).toBe(true);
    expect(status.record?.kernelConsistent).toBe(true);
    // Correlación con el almacén: también publica `effective`, con la misma forma.
    expect(status.correlation.effectiveRevision).toBe('r0001');
    expect(status.correlation.effectiveDigest).toBe('aaaaaaaaaaaaaaaa');
    expect(status.correlation.state).toBe('mismatch');
    expect(status.checks.length).toBeGreaterThan(0);
  });

  it('sin recuperación publicada no inventa motivo ni código', async () => {
    stubApi({
      '/api/v1/enforcement/status': {
        body: {
          record: {
            at: '2026-01-01T00:00:00Z',
            identity: { ok: true, process: { pid: 1, starttime: 2 } },
            reason: null,
            response: {
              ok: true,
              helper_version: '0123456789abcdef',
              scope_verified: true,
              kernel_consistent: true,
              namespace: 'net:[7]',
              effective: null,
              recovery: null,
              error: null,
            },
          },
          checks: [],
          correlation: { state: 'none', label: 'Sin revisión', effective: null },
          apply_ready: true,
          unresolved: [],
        },
      },
    });

    const status = await fetchHelperStatus();

    expect(status.record?.recoveryCode).toBeNull();
    expect(status.record?.recoveryMessage).toBeNull();
    expect(status.correlation.effectiveRevision).toBeNull();
    expect(status.applyReady).toBe(true);
  });

  it('una respuesta con la forma equivocada no se disfraza de estado válido', async () => {
    // El error original: los campos leídos de `response.current.*` quedaban vacíos en silencio.
    stubApi({
      '/api/v1/enforcement/status': {
        body: {
          record: { at: 'x', response: { ok: true, current: { recovery: { code: 'x' } } } },
          checks: [],
          correlation: {},
          apply_ready: false,
          unresolved: [],
        },
      },
    });

    const status = await fetchHelperStatus();

    expect(status.record?.recoveryCode).toBeNull();
    expect(status.record?.effectiveRevision).toBeNull();
    expect(status.record?.namespace).toBeNull();
  });
});

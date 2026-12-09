import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fetchOperations } from '../src/api/enforcement';
import { fetchVerificationEvidence } from '../src/api/verification';
import {
  contextRows,
  currencyOf,
  operationOf,
  operationText,
  uncertaintyOf,
  verdictRows,
  verdictTone,
} from '../src/presentation/verification';
import { renderApp, stubApi } from './support';
import verificationEvidence from './fixtures/verification-evidence.json';
import verificationRun from './fixtures/verification-run.json';
import operationsList from './fixtures/operations-list.json';

/**
 * Verificación independiente (F31), contexto (F32), evidencia y vigencia (F33), correlación (F34).
 *
 * Las instantáneas `fixtures/verification-*.json` y `fixtures/operations-list.json` son los cuerpos
 * **reales** de `POST /verification`, `GET /verification/evidence` y `GET /operations`, generados
 * por `.aigate-evidence/T11/boundary_check.py` (que falla si el servidor cambia la forma). Aquí se
 * comprueba que el cliente lee esa forma: un cambio de anidamiento (`current` fuera de la entrada,
 * `expected` como lista, `helper_error` como cadena) dejaría el veredicto en blanco sin que nada
 * fallara en pantalla.
 */
describe('forma publicada de la verificación (frontera del contrato)', () => {
  it('lee la evidencia con su veredicto, su motivo y su contexto', async () => {
    stubApi({ '/api/v1/verification/evidence': { body: verificationEvidence } });

    const listed = await fetchVerificationEvidence();

    // La instantánea se genera con el estado del helper consultado (prepare lo exige), así que el
    // servidor publica su instante: es el que usa para juzgar la vigencia.
    expect(listed.statusAt).toBe('2026-01-01T00:00:00Z');
    expect(listed.evidences).toHaveLength(2);
    const entry = listed.evidences[0]!;
    // La vigencia la juzga el servidor y viene fuera de la evidencia.
    expect(entry.current).toBe(false);
    expect(entry.evidence.id).toBe('e0000aaaaaaaaaaaaaaa');
    expect(entry.evidence.agent).toBe('lab-agent');
    expect(entry.evidence.namespace).toBe('net:[7]');
    expect(entry.evidence.effective).toEqual({ revision: 'r0001', digest: 'a'.repeat(16) });
    expect(entry.evidence.correlation.state).toBe('reconciled');
    expect(entry.evidence.endpoints).toEqual({
      host: '10.203.7.1',
      allowedPort: 8443,
      blockedPort: 9443,
    });
    // Sondas por nombre (`agent_blocked` → quién y puerto), no por índice: el orden del JSON no
    // es el contrato, la clave sí.
    expect(entry.evidence.probes.map((probe) => `${probe.who}_${probe.port}`).toSorted()).toEqual([
      'agent_allowed',
      'agent_blocked',
      'child_allowed',
      'child_blocked',
      'external_allowed',
      'external_blocked',
    ]);
    expect(entry.evidence.counterDelta['drop-blocked']).toBe(2);
    // Veredictos: el texto es del backend y `missing` explica lo que falta.
    expect(entry.evidence.verdicts.map((verdict) => verdict.verdict)).toEqual([
      'conectividad verificada',
      'bloqueo verificado',
      'control externo conserva conectividad',
    ]);
    // Decisión de política y regla instalada, por puerto.
    expect(entry.evidence.expected).toEqual([
      { port: 'allowed', action: 'ALLOW', ruleId: null, installed: false },
      { port: 'blocked', action: 'BLOCK', ruleId: 'drop-blocked', installed: true },
    ]);
    // Sin causa publicada: no se inventa ninguna.
    expect(entry.evidence.helperReason).toBeNull();
  });

  it('interpreta `helper_error` como la CADENA que publica el servidor', async () => {
    stubApi({ '/api/v1/verification/evidence': { body: verificationEvidence } });

    const listed = await fetchVerificationEvidence();

    // El servidor publica `"<código>: <detalle>"`, no `{code, message}`: sin esta lectura la
    // incertidumbre declarada de F34 sería código muerto.
    const uncertain = listed.evidences.find((item) => item.evidence.helperReason !== null);
    expect(uncertain?.evidence.helperReason?.code).toBe('helper_unavailable');
    expect(uncertain?.evidence.helperReason?.message).toContain('responde a la consulta de estado');
    // Y el detalle de la cadena no se toma por código.
    expect(uncertain?.evidence.helperReason?.message).not.toContain('helper_unavailable:');
  });

  it('lee la evidencia que devuelve la ejecución y sus campos opcionales', async () => {
    stubApi();

    expect(verificationRun.evidence.id).toBe('e0000aaaaaaaaaaaaaaa');
    const body = verificationRun.evidence as Record<string, unknown>;
    expect(body.stable).toBe(true);
    expect(body.servers).toEqual({ started: false, ready: { allowed: true, blocked: true } });
    expect(body.helper_error).toBeNull();
  });

  it('el journal de operaciones publica una operación real y el cliente la interpreta', async () => {
    stubApi({ '/api/v1/operations': { body: operationsList } });

    const listed = await fetchOperations();

    expect(listed.operations.length).toBeGreaterThan(0);
    const operation = listed.operations[0]!;
    // Campos que la consola usa, leídos de la forma publicada (no del fichero).
    expect(operation.id).toBe('o0000aaaaaaaaaaaaaaa');
    expect(operation.revision).toMatch(/^r\d{4}$/);
    expect(operation.resolved).toBe(true);
    expect(operation.kind.length).toBeGreaterThan(0);
    expect(operation.requestId.length).toBeGreaterThan(0);
  });

  it('una evidencia sin event_id no se representa (nunca por índice)', async () => {
    stubApi({
      '/api/v1/verification/evidence': {
        body: { evidences: [{ evidence: { verdicts: [] }, current: true }], status_at: null },
      },
    });

    const listed = await fetchVerificationEvidence();

    expect(listed.evidences).toEqual([]);
  });
});

describe('veredicto, vigencia y contexto', () => {
  const entry = {
    evidence: {
      id: 'e1',
      createdAt: '2026-01-01T00:00:03Z',
      startedAt: '2026-01-01T00:00:00Z',
      finishedAt: '2026-01-01T00:00:02Z',
      agent: 'lab-agent',
      process: { pid: 4242, startTime: 12345 },
      namespace: 'net:[7]',
      helperVersion: '0123456789abcdef',
      helperReason: null,
      stable: true,
      kernelConsistent: true,
      effective: { revision: 'r0001', digest: 'a'.repeat(16) },
      correlation: {
        state: 'reconciled',
        label: 'reconciliada',
        agent: 'lab-agent',
        effectiveRevision: 'r0001',
        effectiveDigest: 'a'.repeat(16),
        storeDigest: 'a'.repeat(16),
        namespace: 'net:[7]',
        generation: 7,
      },
      endpoints: { host: '10.203.7.1', allowedPort: 8443, blockedPort: 9443 },
      probes: [],
      countersBefore: {},
      countersAfter: {},
      counterDelta: {},
      expected: [{ port: 'blocked', action: 'BLOCK', ruleId: 'drop-blocked', installed: true }],
      verdicts: [],
      servers: { started: false, ready: {} },
      note: '',
    },
    current: false,
  };

  it('un veredicto negativo nunca se pinta como éxito', () => {
    expect(verdictTone('block', true)).toBe('fail');
    expect(verdictTone('exception', true)).toBe('ok');
    expect(verdictTone('reachable', true)).toBe('ok');
    // No acreditado: advertencia, jamás verde, sea cual sea la clase.
    expect(verdictTone('block', false)).toBe('warn');
    expect(verdictTone('exception', false)).toBe('warn');
    expect(verdictTone('external_control', false)).toBe('warn');
  });

  it('una evidencia histórica no dice «vigente» y una vigente lo dice con su motivo', () => {
    expect(currencyOf(false).text).toContain('histórica');
    expect(currencyOf(false).tone).toBe('warn');
    expect(currencyOf(true).text).toBe('vigente (mismo token)');
    expect(currencyOf(true).tone).toBe('ok');
  });

  it('separa decisión de política, regla instalada y bloqueo verificado', () => {
    const rows = verdictRows({
      ...entry.evidence,
      verdicts: [
        {
          port: 'blocked',
          kind: 'block',
          verdict: 'bloqueo no verificado',
          verified: false,
          ruleId: 'drop-blocked',
          missing: ['el contador de drop-blocked no creció con los intentos'],
          baselineEvidence: null,
        },
      ],
    });

    expect(rows[0]).toMatchObject({
      decision: 'BLOCK',
      installedRule: 'drop-blocked · en el plan',
      verdict: 'bloqueo no verificado',
      verified: false,
      tone: 'warn',
    });
    expect(rows[0]!.missing).toContain('no creció');
  });

  it('el control externo no hereda la decisión ni la regla del puerto que repite', () => {
    const rows = verdictRows({
      ...entry.evidence,
      verdicts: [
        {
          port: 'blocked',
          kind: 'block',
          verdict: 'bloqueo verificado',
          verified: true,
          ruleId: 'drop-blocked',
          missing: [],
          baselineEvidence: null,
        },
        {
          port: 'blocked',
          kind: 'external_control',
          verdict: 'control externo conserva conectividad',
          verified: true,
          ruleId: null,
          missing: [],
          baselineEvidence: null,
        },
      ],
    });

    // El control externo repite `blocked` pero no decide nada sobre ese puerto: el baseline
    // imprimía solo la regla del propio veredicto, y aquí no hay ninguna.
    expect(rows[1]).toMatchObject({
      decision: 'sin decisión publicada',
      installedRule: 'sin regla',
    });
    // El veredicto del bloqueo sí lleva su decisión y su pertenencia al plan.
    expect(rows[0]).toMatchObject({
      decision: 'BLOCK',
      installedRule: 'drop-blocked · en el plan',
    });
  });

  it('declara la incertidumbre cuando el backend no puede acreditar el bloqueo', () => {
    const evidence = {
      ...entry.evidence,
      verdicts: [
        {
          port: 'blocked',
          kind: 'block' as const,
          verdict: 'bloqueo no verificado',
          verified: false,
          ruleId: 'drop-blocked',
          missing: ['kernel no coherente'],
          baselineEvidence: null,
        },
      ],
    };

    expect(uncertaintyOf(evidence)).toContain('Inconcluso');
    expect(uncertaintyOf(evidence)).toContain('kernel no coherente');
    // Con el helper sin responder, la causa publicada encabeza la incertidumbre.
    expect(
      uncertaintyOf({
        ...evidence,
        helperReason: { code: 'helper_unavailable', message: 'no está disponible' },
      }),
    ).toContain('helper_unavailable');
    expect(uncertaintyOf({ ...evidence, verdicts: [] })).toBeNull();
  });

  it('lleva identidad, ámbito, revisión y configuración junto al veredicto', () => {
    const labels = contextRows(entry.evidence).map((row) => row.label);

    expect(labels).toContain('Identidad del agente');
    expect(labels).toContain('Ámbito autorizado');
    expect(labels).toContain('Revisión efectiva');
    expect(labels).toContain('Configuración del laboratorio');
  });

  it('correlaciona con la operación que produjo el cambio y lo dice si no hay ninguna', () => {
    const operation = {
      id: 'op1',
      kind: 'apply',
      state: 'applied',
      label: 'Aplicar',
      createdAt: '2026-01-01T00:00:01Z',
      revision: 'r0001',
      historical: false,
      requestId: 'req1',
      attempts: 1,
      resolved: true,
    };

    expect(operationOf(entry.evidence, [operation])?.id).toBe('op1');
    expect(operationText(operation)).toContain('apply · applied');
    // Sin operación resuelta de esa revisión no se inventa una: se declara el hueco.
    expect(operationOf(entry.evidence, [{ ...operation, resolved: false }])).toBeNull();
    expect(operationText(null)).toContain('sin operación correlacionada');
  });
});

describe('panel de verificación', () => {
  it('el panel de la última operación aparece tras confirmar (anclaje apply-last-op)', async () => {
    stubApi({
      '/api/v1/enforcement/status': {
        body: {
          record: {
            at: '2026-01-02T03:04:05Z',
            reason: null,
            identity: { ok: true, process: { pid: 1, starttime: 2 } },
            response: {
              ok: true,
              helper_version: '0123456789abcdef',
              scope_verified: true,
              kernel_consistent: true,
              namespace: 'net:[7]',
              effective: { revision: 'r0002', digest: 'd61cd88c652bd1a4' },
              recovery: null,
              error: null,
            },
          },
          checks: [
            { check: 'helper', ok: true, detail: 'responde' },
            { check: 'versión', ok: true, detail: 'helper 0123456789abcdef' },
            { check: 'agente acreditado', ok: true, detail: 'proceso en vivo' },
            { check: 'namespace', ok: true, detail: 'net:[7]' },
            { check: 'recuperación', ok: true, detail: 'sin pendiente' },
            { check: 'pendiente', ok: true, detail: 'sin pendiente' },
          ],
          correlation: {
            state: 'reconciled',
            label: 'Reconciliada: r0002',
            effective: { revision: 'r0002', digest: 'd61cd88c652bd1a4' },
          },
          apply_ready: true,
          unresolved: [],
        },
      },
      '/api/v1/enforcement/prepare': {
        body: {
          confirmation: {
            id: 'a'.repeat(20),
            kind: 'apply',
            label: 'Aplicar',
            created_at: '2026-01-02T03:04:06Z',
            expires_at: '2026-01-02T03:09:06Z',
            state: 'prepared',
            revision: 'r0002',
            digest: 'd61cd88c652bd1a4',
            target: 'r0002',
            namespace: 'net:[7]',
            removes_all: false,
            invalid_reasons: [],
            expired: false,
            consumed: false,
            expires_in: 300,
          },
        },
      },
      '/api/v1/enforcement/confirm': {
        body: {
          operation: {
            id: 'b'.repeat(20),
            kind: 'apply',
            state: 'applied',
            label: 'Aplicar',
            created_at: '2026-01-02T03:04:07Z',
            revision: 'r0002',
            historical: false,
            request_id: 'req-1',
            attempts: 1,
            resolved: true,
          },
        },
      },
      '/api/v1/verification/evidence': { body: verificationEvidence },
      '/api/v1/operations': { body: operationsList },
    });

    renderApp(['/reglas?tab=Aplicaci%C3%B3n']);
    await userEvent.click(await screen.findByText('Previsualizar aplicación'));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirmar operación de red' }),
    );

    await waitFor(() =>
      expect(document.querySelector('[data-tour-id="apply-last-op"]')).not.toBeNull(),
    );
    expect(screen.getByText('Resultado de la última operación')).toBeInTheDocument();
  });

  it('pinta el veredicto del backend con su vigencia y su motivo', async () => {
    stubApi({
      '/api/v1/verification/evidence': { body: verificationEvidence },
      '/api/v1/operations': { body: operationsList },
    });

    renderApp(['/reglas?tab=Aplicaci%C3%B3n']);

    const verdicts = await screen.findByTestId('verify-verdicts');
    expect(verdicts).toHaveTextContent('bloqueo verificado');
    expect(verdicts).toHaveTextContent('conectividad verificada');
    // Vigencia: el servidor dijo `current: false`.
    expect(screen.getByTestId('verify-evidence-head')).toHaveTextContent('histórica');
    expect(screen.getByTestId('verify-evidence-head')).not.toHaveTextContent(
      'vigente (mismo token)',
    );
    // Event_id, no índice.
    expect(screen.getByTestId('verify-evidence-head')).toHaveTextContent('e0000aaaaaaaaaaaaaaa');
    // La evidencia en crudo existe cuando hay evidencia registrada (y también sin ninguna).
    expect(document.querySelector('[data-tour-id="apply-verify-evidence"]')).not.toBeNull();
  });

  it('declara la incertidumbre cuando el helper no pudo acreditar (cadena publicada)', async () => {
    stubApi({
      '/api/v1/verification/evidence': { body: verificationEvidence },
      '/api/v1/operations': { body: operationsList },
    });

    renderApp(['/reglas?tab=Aplicaci%C3%B3n']);
    // La segunda evidencia de la lista es la que trae `helper_error` como cadena.
    await screen.findByTestId('verify-verdicts');
    await userEvent.click(await screen.findByTestId('vf-select-e0001aaaaaaaaaaaaaaa'));

    const alert = await screen.findByText(/Incertidumbre declarada/);
    expect(alert).toBeInTheDocument();
    // El texto de la causa sale de la cadena interpretada, no del JSON en crudo del desplegable.
    expect(
      screen.getByText(/El helper no pudo acreditar el estado efectivo \(helper_unavailable\)/),
    ).toBeInTheDocument();
  });

  it('un 2xx sin verificación no produce VERIFIED ni evidencia vigente', async () => {
    const unverified = {
      evidence: {
        ...verificationRun.evidence,
        stable: false,
        verdicts: [
          {
            port: 'blocked',
            kind: 'block',
            verdict: 'bloqueo no verificado',
            verified: false,
            rule_id: 'drop-blocked',
            missing: ['agente o hijo no fallaron por timeout'],
          },
        ],
      },
    };
    stubApi({
      '/api/v1/verification/evidence': {
        body: { evidences: [{ evidence: unverified.evidence, current: false }], status_at: null },
      },
      '/api/v1/operations': { body: operationsList },
      '/api/v1/verification': { body: unverified },
    });

    renderApp(['/reglas?tab=Aplicaci%C3%B3n']);
    const button = await screen.findByTestId('vf-run');
    await userEvent.click(button);

    const verdicts = await screen.findByTestId('verify-verdicts');
    expect(verdicts).toHaveTextContent('bloqueo no verificado');
    // La respuesta 201 se aceptó, pero no se convierte en «verificado».
    expect(verdicts).not.toHaveTextContent('bloqueo verificado');
    // Y la incertidumbre se declara con el motivo publicado.
    expect(screen.getByText(/Inconcluso/)).toBeInTheDocument();
  });

  it('la ejecución rechazada publica el motivo del contrato, no un veredicto', async () => {
    stubApi({
      '/api/v1/verification/evidence': { body: verificationEvidence },
      '/api/v1/operations': { body: operationsList },
      '/api/v1/verification': {
        respond: () =>
          new Response(
            JSON.stringify({
              error: {
                code: 'verification_unavailable',
                message: 'No se puede verificar ahora: falta el agente del laboratorio.',
              },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          ),
      },
    });

    renderApp(['/reglas?tab=Aplicaci%C3%B3n']);
    await userEvent.click(await screen.findByTestId('vf-run'));

    await waitFor(() =>
      expect(screen.getByText(/No se puede verificar ahora/)).toBeInTheDocument(),
    );
    expect(screen.getByTestId('verify-verdicts')).toHaveTextContent('bloqueo verificado');
  });
});

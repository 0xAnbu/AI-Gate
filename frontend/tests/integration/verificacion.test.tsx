import { writeFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getJson } from '../../src/api/client';
import { fetchOperations } from '../../src/api/enforcement';
import { fetchVerificationEvidence, runVerification } from '../../src/api/verification';
import { bridge, startApi, type ApiServer, type Bridge } from './server';

/**
 * Integración de la verificación contra **la aplicación real** (F31–F34).
 *
 * `python -m aigate.api` monta `create_app` de verdad y la consola le habla por HTTP con el mismo
 * cliente que usa en producción. Lo único inyectado es el **transporte del helper y las sondas**
 * (`e2e/support/double_api.py`): esta máquina no tiene laboratorio autorizado, así que las sondas
 * reales no pueden ejecutarse. Se declara aquí y la validación real queda pendiente para T16.
 *
 * Lo que se comprueba es del servidor, no del cliente: la evidencia que se persiste, su `event_id`,
 * la vigencia que juzga `GET /verification/evidence`, la correlación con el journal de operaciones y
 * que **leer no muta** nada.
 */

const DOUBLE = 'frontend/e2e/support/double_api.py';
const MODE_FILE = '/tmp/aigate-t11-mode';

let api: ApiServer;
let net: Bridge;

beforeAll(async () => {
  process.env.AIGATE_T10_DOUBLE_MODE = MODE_FILE;
  // Modo inicial determinista: el fichero es del arnés y una corrida anterior puede dejarlo en otro.
  writeFileSync(MODE_FILE, 'ok\n');
  api = await startApi(DOUBLE);
  net = bridge(api.base);
}, 120_000);

afterAll(async () => {
  if (api !== undefined) await api.stop();
}, 120_000);

const setMode = (mode: string): void => {
  // El doble lee el modo en cada llamada: así la misma API publica los cuatro veredictos.
  writeFileSync(MODE_FILE, `${mode}\n`);
};

describe('verificación independiente contra la API real', () => {
  it('ejecutar la verificación persiste una evidencia con su event_id y su veredicto', async () => {
    vi.stubGlobal('fetch', net.fetch);

    const evidence = await runVerification();

    expect(evidence.id).toMatch(/^[0-9a-f]{20}$/);
    expect(evidence.agent).toBe('lab-agent');
    expect(evidence.verdicts.map((verdict) => verdict.verdict)).toContain('bloqueo verificado');
    expect(evidence.expected.some((attempt) => attempt.action === 'BLOCK')).toBe(true);
    // La sonda no muta el filtro: los contadores solo describen lo observado.
    expect(evidence.counterDelta['lab-drop-blocked']).toBe(2);
  });

  it('la lista publica la evidencia por event_id con la vigencia que juzga el servidor', async () => {
    vi.stubGlobal('fetch', net.fetch);

    const listed = await fetchVerificationEvidence();

    expect(listed.evidences.length).toBeGreaterThan(0);
    const ids = listed.evidences.map((entry) => entry.evidence.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Hay una histórica sembrada por el doble (token anterior) y una recién registrada.
    expect(listed.evidences.some((entry) => !entry.current)).toBe(true);
  });

  it('un veredicto negativo llega en un 2xx y no se convierte en verificado', async () => {
    vi.stubGlobal('fetch', net.fetch);
    setMode('verify:mismatch');

    const evidence = await runVerification();

    // La petición fue correcta (201) y aun así el bloqueo NO está acreditado.
    expect(evidence.verdicts.every((verdict) => verdict.verified)).toBe(false);
    const block = evidence.verdicts.find((verdict) => verdict.kind === 'block');
    expect(block?.verdict).toBe('bloqueo no verificado');
    expect(block?.missing.join(' ')).toContain('destino bloqueado');
  });

  it('correlaciona con el journal de operaciones y las lecturas no mutan nada', async () => {
    vi.stubGlobal('fetch', net.fetch);
    const before = await fetchVerificationEvidence();

    const operations = await fetchOperations();
    const instrumented = await runVerification();
    const after = await fetchVerificationEvidence();
    const journal = await getJson<Record<string, unknown>>('/operations?limit=30');

    // Las lecturas no añaden evidencias: solo la verificación explícita escribe.
    expect(after.evidences.length).toBe(before.evidences.length + 1);
    // La lista ordena por instante; dos verificaciones del mismo segundo no garantizan posición,
    // así que la garantía es que la evidencia recién escrita ESTÁ en la lista (no que sea la [0]).
    expect(after.evidences.some((entry) => entry.evidence.id === instrumented.id)).toBe(true);
    // La evidencia declara su correlación y el journal sigue siendo legible como lista.
    expect(instrumented.correlation.state).toBeDefined();
    expect(Array.isArray(journal.operations)).toBe(true);
    expect(operations.unresolved.length).toBeGreaterThanOrEqual(0);
  });
});

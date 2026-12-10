import { describe, expect, it, vi } from 'vitest';

import { rulePayload, validateRules, type Rule } from './rules';

/**
 * `POST /rules/validate` con el cuerpo que el dominio acepta (item registrado de T08).
 *
 * El editor maneja los selectores como listas —también el umbral ML, para pintarlos todos igual—
 * y `matchOf` los normaliza a listas al leer. Al validar viajaba esa forma interna tal cual, y el
 * dominio, que espera el umbral como número suelto, contestaba `missing_threshold`: la vista
 * mostraba un aviso falso sobre una regla que el almacén acepta. La validación pasa por
 * `rulePayload` y esta prueba fija el cuerpo que sale por el cable.
 */

interface Call {
  readonly path: string;
  readonly body: unknown;
}

function stubJson(body: unknown): { calls: Call[] } {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      calls.push({
        path: String(input),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      });
      return { ok: true, status: 200, json: async () => body };
    }),
  );
  return { calls };
}

/** Regla ML del editor: `match` con el umbral como lista de un elemento. */
const ML_RULE: Rule = {
  id: 'ml-endpoint',
  kind: 'ml',
  action: 'BLOCK',
  scope: 'agent:lab-demo',
  priority: 100,
  enabled: true,
  reason: 'umbral del clasificador ML',
  match: { ml_score_min: [0.7], dst_port: [443] },
};

describe('validación de reglas sin tocar el almacén', () => {
  it('envía el umbral ML como número, no como lista', async () => {
    const stub = stubJson({ ok: true, errors: [], warnings: [] });

    const result = await validateRules([ML_RULE]);

    expect(result.warnings).toEqual([]);
    // Una sola llamada al endpoint: la sesión previa va por `GET /session`.
    const posts = stub.calls.filter((call) => call.path.includes('/rules/validate'));
    expect(posts).toHaveLength(1);
    const body = posts[0]!.body as { match: Record<string, unknown> }[];
    expect(body[0]!.match).toEqual({ ml_score_min: 0.7, dst_port: [443] });
    // Los selectores de lista siguen viajando como lista.
    expect(Array.isArray(body[0]!.match.dst_port)).toBe(true);
  });

  it('una regla válida no produce avisos, y un umbral fuera de rango sí', async () => {
    const okStub = stubJson({ ok: true, errors: [], warnings: [] });
    expect((await validateRules([ML_RULE])).warnings).toEqual([]);
    expect(okStub.calls.filter((call) => call.path.includes('/rules/validate'))).toHaveLength(1);

    // El mismo umbral fuera de [0,1]: el servidor sí tiene algo que decir.
    const warning = {
      code: 'threshold_out_of_range',
      field: 'match.ml_score_min',
      message: 'el umbral debe estar entre 0 y 1',
    };
    const badStub = stubJson({ ok: false, errors: [], warnings: [warning] });
    const invalid = await validateRules([{ ...ML_RULE, match: { ml_score_min: [1.7] } }]);
    expect(invalid.ok).toBe(false);
    expect(invalid.warnings).toEqual([warning]);
    const body = badStub.calls.filter((call) => call.path.includes('/rules/validate'))[0]!.body as {
      match: Record<string, unknown>;
    }[];
    expect(body[0]!.match.ml_score_min).toBe(1.7);
  });

  it('rulePayload deja intacto el resto del cuerpo', () => {
    expect(rulePayload(ML_RULE)).toEqual({
      id: 'ml-endpoint',
      kind: 'ml',
      action: 'BLOCK',
      scope: 'agent:lab-demo',
      priority: 100,
      enabled: true,
      reason: 'umbral del clasificador ML',
      match: { ml_score_min: 0.7, dst_port: [443] },
    });
  });
});

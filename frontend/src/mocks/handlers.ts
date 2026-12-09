/**
 * Handlers del modo simulado: la **forma** del contrato `/api/v1`, sin backend detrás.
 *
 * Tres reglas que no se negocian:
 *
 * 1. **Ninguna petición escapa.** Todo `/api/v1/**` lo responde un handler de este módulo; el
 *    comodín final contesta `501 mock_unhandled` en vez de dejar pasar la petición al servidor de
 *    desarrollo (que además no tiene proxy en este modo).
 * 2. **Los datos salen de los fixtures**, no de este fichero: aquí solo se elige qué variante sirve
 *    el estado activo (`store.ts`).
 * 3. **No se acredita enforcement.** Las respuestas de verificación y de helper son datos
 *    inventados con la forma del contrato; reproducirlas no demuestra ningún bloqueo real.
 */

import { HttpResponse, http } from 'msw';

import { entry, payload, readVariant, selection } from './store';

const PREFIX = '/api/v1';

/** Respuesta con el cuerpo de un fixture (código incluido en la entrada). */
function fixture(area: Parameters<typeof entry>[0], key: string): Response {
  const found = entry(area, key);
  return HttpResponse.json(found.body as Record<string, unknown>, {
    status: Number(found.status),
  });
}

function error(status: number, code: string, message: string): Response {
  return HttpResponse.json({ error: { code, message } }, { status });
}

/** Una confirmación caducada se rechaza con el código del contrato, nunca simulando éxito. */
function expired(): Response | null {
  return selection().confirmation === 'expired'
    ? error(
        409,
        'confirmation_expired',
        'La confirmación ha caducado: prepara otra antes de confirmar.',
      )
    : null;
}

/** `MutationOut`: el borrador vigente y la regla afectada. */
function mutation(ruleId: string): Response {
  return HttpResponse.json({
    draft: payload('rules', readVariant('rules', 'draft', 'draftEmpty')),
    rule_id: ruleId,
  });
}

/** La operación confirmada, tal como el journal la publica. */
function operation(): Record<string, unknown> {
  const list = payload('enforcement', 'operationsMixed') as {
    operations: Record<string, unknown>[];
  };
  return list.operations[0] ?? {};
}

export const handlers = [
  http.get(`${PREFIX}/session`, () => fixture('system', 'session')),
  http.get(`${PREFIX}/system/health`, () => fixture('system', 'health')),
  http.get(`${PREFIX}/system/capabilities`, () =>
    fixture(
      'system',
      selection().capabilities === 'windows' ? 'capabilitiesWindows' : 'capabilitiesLinux',
    ),
  ),
  http.get(`${PREFIX}/execution/status`, () => fixture('system', 'executionRunning')),
  http.get(`${PREFIX}/enforcement/status`, () =>
    fixture('system', selection().helper === 'absent' ? 'helperAbsent' : 'helperAvailable'),
  ),
  http.post(`${PREFIX}/enforcement/status/refresh`, () =>
    fixture('system', selection().helper === 'absent' ? 'helperAbsent' : 'helperAvailable'),
  ),

  http.get(`${PREFIX}/sources`, () =>
    fixture('traffic', selection().traffic === 'none' ? 'sourcesNone' : 'sources'),
  ),
  http.post(`${PREFIX}/sources/upload`, () => {
    const sources = payload('traffic', 'sources') as unknown[];
    return HttpResponse.json(sources[0] as Record<string, unknown>, { status: 201 });
  }),
  http.post(`${PREFIX}/traffic/monitor`, () =>
    fixture('traffic', selection().traffic === 'none' ? 'monitorEmpty' : 'monitor'),
  ),
  http.get(`${PREFIX}/traffic/replay`, () => fixture('traffic', 'replay')),
  http.get(`${PREFIX}/traffic/evidence`, () => fixture('traffic', 'evidence')),

  http.get(`${PREFIX}/rules/schema`, () => fixture('rules', 'schema')),
  http.get(`${PREFIX}/rules/draft`, () =>
    fixture('rules', readVariant('rules', 'draft', 'draftEmpty')),
  ),
  http.get(`${PREFIX}/revisions`, () =>
    fixture('rules', selection().rules === 'empty' ? 'revisionsEmpty' : 'revisions'),
  ),
  http.get(`${PREFIX}/revisions/diff`, () => fixture('rules', 'diff')),
  http.post(`${PREFIX}/rules/validate`, () =>
    fixture('rules', selection().rules === 'empty' ? 'validationCleanEmpty' : 'validationClean'),
  ),
  http.post(`${PREFIX}/revisions`, () =>
    fixture('rules', selection().revision === 'conflict' ? 'revisionConflict' : 'saveOk'),
  ),
  http.post(`${PREFIX}/revisions/:revision_id/restore`, () =>
    HttpResponse.json({
      revision: (payload('rules', 'revisions') as Record<string, unknown>[])[0] ?? {},
    }),
  ),
  http.post(`${PREFIX}/rules`, () => mutation('r-nueva')),
  http.put(`${PREFIX}/rules/:rule_id`, ({ params }) => mutation(String(params.rule_id))),
  http.delete(`${PREFIX}/rules/:rule_id`, ({ params }) => mutation(String(params.rule_id))),
  http.post(`${PREFIX}/rules/:rule_id/enabled`, ({ params }) => mutation(String(params.rule_id))),

  http.get(`${PREFIX}/operations`, () =>
    fixture(
      'enforcement',
      selection().operations === 'none' ? 'operationsNone' : 'operationsMixed',
    ),
  ),
  http.get(`${PREFIX}/operations/recoveries`, () =>
    fixture('enforcement', selection().operations === 'none' ? 'recoveriesEmpty' : 'recoveries'),
  ),
  http.get(`${PREFIX}/confirmations/:confirmation_id`, () =>
    selection().confirmation === 'expired'
      ? fixture('enforcement', 'confirmationExpiredConflict')
      : fixture('enforcement', 'confirmationOpen'),
  ),
  http.post(
    `${PREFIX}/enforcement/prepare`,
    () => expired() ?? fixture('enforcement', 'prepareConfirmation'),
  ),
  http.post(
    `${PREFIX}/enforcement/confirm`,
    () => expired() ?? HttpResponse.json({ operation: operation() }),
  ),
  http.post(`${PREFIX}/operations/:op_id/resolve`, () =>
    HttpResponse.json({ operation: { ...operation(), state: 'success', resolved: true } }),
  ),

  http.post(`${PREFIX}/simulation`, () => fixture('simulation', 'current')),

  http.get(`${PREFIX}/verification/evidence`, () =>
    fixture(
      'verification',
      selection().verification === 'inconclusive' ? 'evidenceInconclusive' : 'evidenceVerified',
    ),
  ),
  http.post(`${PREFIX}/verification`, () =>
    fixture(
      'verification',
      selection().verification === 'inconclusive' ? 'verifiedInconclusive' : 'verifiedVerified',
    ),
  ),

  /**
   * Red de seguridad: una ruta del contrato sin handler falla **aquí**, de forma visible, en vez
   * de reenviarse al backend real. El proxy del servidor de desarrollo no existe en modo simulado,
   * así que un escape tampoco tendría a quién llegar.
   */
  http.all(`${PREFIX}/*`, ({ request }) =>
    error(
      501,
      'mock_unhandled',
      `El modo simulado no sirve ${new URL(request.url).pathname}: añade su fixture antes de usarlo.`,
    ),
  ),
];

/** Fallo de comunicación: no hay cuerpo, la petición no llega a ninguna parte. */
export const offlineHandler = http.all(`${PREFIX}/*`, () => HttpResponse.error());

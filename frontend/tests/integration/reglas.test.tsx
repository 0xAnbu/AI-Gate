import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ensureSession } from '../../src/api/client';
import {
  createRule,
  deleteRule,
  fetchDiff,
  fetchDraft,
  fetchRevisions,
  fetchRulesSchema,
  restoreRevision,
  saveRevision,
  setRuleEnabled,
  updateRule,
  validateRules,
  type RuleInput,
} from '../../src/api/rules';
import { renderApp } from '../support';
import { bridge, startApi, type ApiServer, type Bridge } from './server';

/**
 * Integración de Reglas y revisiones contra **la aplicación real** (F11–F19).
 *
 * `python -m aigate.api` monta `create_app` sobre una copia del almacén demo y se sirve en un
 * puerto local; la consola habla con él por HTTP con el mismo cliente que usa en producción
 * (`src/api/*`) y el navegador de pruebas (jsdom) pinta la vista real. No hay dobles del servicio
 * bajo prueba: la validación de dominio, el reconocimiento obligatorio de una regla sin
 * selectores, la versión esperada del borrador, el `expected_head` y los conflictos los decide el
 * backend. Las pruebas comprueban lo que el servidor hace, no lo que el cliente cree.
 */

let api: ApiServer;
let net: Bridge;

beforeAll(async () => {
  api = await startApi();
  net = bridge(api.base);
}, 120_000);

afterAll(async () => {
  await api?.stop();
}, 60_000);

beforeEach(() => {
  // `tests/setup.ts` retira los dobles después de cada prueba: el puente se vuelve a montar.
  vi.stubGlobal('fetch', net.fetch);
});

/** Una blacklist mínima y válida, con los selectores que declare la prueba. */
function blacklist(
  id: string,
  match: RuleInput['match'],
  overrides: Partial<RuleInput> = {},
): RuleInput {
  return {
    id,
    kind: 'blacklist',
    action: 'BLOCK',
    scope: 'agent:lab-demo',
    priority: 100,
    enabled: true,
    reason: `regla de integración ${id}`,
    match,
    ...overrides,
  };
}

describe('alta y edición contra la API real', () => {
  it('el alta entra en el borrador, sube la versión y la regla se puede deshabilitar y borrar', async () => {
    const before = await fetchDraft();
    const created = await createRule(blacklist('it-blk-alta', { dst_net: ['203.0.113.7'] }), {
      expectedVersion: before.version,
    });
    expect(created.rule_id).toBe('it-blk-alta');
    expect(created.draft.version).toBe(before.version + 1);
    expect((created.draft.rules ?? []).map((rule) => rule.id)).toContain('it-blk-alta');
    // Nada de efecto de red: el HEAD guardado no se movió.
    expect(created.draft.head).toBe(before.head);

    const toggled = await setRuleEnabled('it-blk-alta', false, created.draft.version);
    expect((toggled.draft.rules ?? []).find((rule) => rule.id === 'it-blk-alta')?.enabled).toBe(
      false,
    );

    const removed = await deleteRule('it-blk-alta', toggled.draft.version);
    expect((removed.draft.rules ?? []).map((rule) => rule.id)).not.toContain('it-blk-alta');
    expect(removed.draft.version).toBe(toggled.draft.version + 1);
  }, 60_000);

  it('la edición actualiza en su sitio y el identificador no se puede cambiar por la puerta de atrás', async () => {
    const draft = await fetchDraft();
    const created = await createRule(blacklist('it-blk-edit', { dst_port: [18080] }), {
      expectedVersion: draft.version,
    });
    const draftBefore = created.draft.version;
    const result = await updateRule(
      'it-blk-edit',
      blacklist('it-blk-edit', { dst_port: [18081] }, { reason: 'puerto corregido' }),
      { expectedVersion: draftBefore },
    );
    const rule = (result.draft.rules ?? []).find((candidate) => candidate.id === 'it-blk-edit');
    expect(rule?.reason).toBe('puerto corregido');
    expect(rule?.match).toEqual({ dst_port: [18081] });
    // Una sola regla con ese identificador: editar no duplica.
    expect(
      (result.draft.rules ?? []).filter((candidate) => candidate.id === 'it-blk-edit'),
    ).toHaveLength(1);

    await expect(
      updateRule('it-blk-edit', blacklist('it-otro-id', { dst_port: [18081] }), {
        expectedVersion: result.draft.version,
      }),
    ).rejects.toMatchObject({ code: 'rule_invalid' });
  }, 60_000);

  it('una regla sin selectores exige el reconocimiento explícito del servidor', async () => {
    const draft = await fetchDraft();
    // Sin reconocimiento: el servidor rechaza el alta y lo explica con el código del dominio.
    await expect(
      createRule(blacklist('it-blk-vacia', {}), { expectedVersion: draft.version }),
    ).rejects.toMatchObject({ code: 'rule_invalid' });

    // El esquema publicado declara que el reconocimiento es obligatorio y con qué código.
    const schema = await fetchRulesSchema();
    expect(schema.kinds).toContain('blacklist');

    // Con reconocimiento explícito, la misma regla entra: cubre todo su ámbito.
    const created = await createRule(blacklist('it-blk-vacia', {}), {
      expectedVersion: draft.version,
      acknowledgeEmptySelector: true,
    });
    expect((created.draft.rules ?? []).find((rule) => rule.id === 'it-blk-vacia')?.match).toEqual(
      {},
    );
  }, 60_000);

  it('una versión obsoleta del borrador es un 409 y el borrador no se toca', async () => {
    const draft = await fetchDraft();
    const stale = draft.version - 1;
    const before = draft.rules.length;
    await expect(
      createRule(blacklist('it-blk-tarde', { dst_net: ['198.51.100.9'] }), {
        expectedVersion: stale,
      }),
    ).rejects.toMatchObject({ code: 'revision_conflict', status: 409 });
    const after = await fetchDraft();
    expect(after.rules).toHaveLength(before);
    expect(after.rules.map((rule) => rule.id)).not.toContain('it-blk-tarde');
  }, 60_000);
});

describe('borrador, revisiones y restauración contra la API real', () => {
  it('guarda una revisión, la compara con el borrador y restaura la anterior', async () => {
    const start = await fetchDraft();
    const created = await createRule(blacklist('it-blk-rev', { dst_net: ['192.0.2.44'] }), {
      expectedVersion: start.version,
    });
    const compared = await fetchDiff('head', 'draft');
    expect(compared.added.map((rule) => rule.id)).toContain('it-blk-rev');

    const saved = await saveRevision(
      'alta de integración',
      created.draft.head ?? null,
      created.draft.version,
    );
    expect(saved.created).toBe(true);
    expect(saved.revision.id).toMatch(/^r\d{4}$/);
    const afterSave = await fetchDraft();
    expect(afterSave.head).toBe(saved.revision.id);
    expect(afterSave.base).toBe(saved.revision.id);

    const history = await fetchRevisions();
    expect(history[0]?.id).toBe(saved.revision.id);
    expect(history[0]?.isHead).toBe(true);

    // Restaurar `start.head` publica una revisión NUEVA con las reglas de aquella.
    const startHead = start.head;
    if (startHead === null) throw new Error('el almacén demo parte de una revisión publicada');
    const restored = await restoreRevision(startHead, afterSave.head, afterSave.version);
    expect(restored.revision.restored_from).toBe(start.head);
    const afterRestore = await fetchDraft();
    expect(afterRestore.head).toBe(restored.revision.id);
    expect(afterRestore.rules.map((rule) => rule.id)).not.toContain('it-blk-rev');
  }, 120_000);

  it('un expected_head que ya no es el vigente es un 409 y la revisión no se publica', async () => {
    const draft = await fetchDraft();
    const head = draft.head;
    // Se publica una revisión para mover el HEAD...
    const created = await createRule(blacklist('it-blk-head', { dst_net: ['192.0.2.60'] }), {
      expectedVersion: draft.version,
    });
    const saved = await saveRevision(
      'mueve el HEAD',
      created.draft.head ?? null,
      created.draft.version,
    );
    expect(saved.created).toBe(true);

    // ...y guardar declarando el HEAD anterior falla en vez de escribir sobre lo publicado.
    const current = await fetchDraft();
    await expect(
      saveRevision('intento tardío', head ?? null, current.version),
    ).rejects.toMatchObject({
      code: 'revision_conflict',
    });
    const unchanged = await fetchDraft();
    expect(unchanged.head).toBe(saved.revision.id);
  }, 120_000);

  it('el contrato exige declarar expected_head: omitirlo no es un guardado a ciegas', async () => {
    const draft = await fetchDraft();
    const credentials = await ensureSession();
    const response = await net.fetch('/api/v1/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [credentials.header]: credentials.token,
      },
      body: JSON.stringify({ message: 'sin declarar el HEAD', expected_version: draft.version }),
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error?: { code?: string; fields?: object } };
    expect(body.error?.code).toBe('validation_failed');
    expect(body.error?.fields).toHaveProperty('expected_head');
    const after = await fetchDraft();
    expect(after.head).toBe(draft.head);
  }, 60_000);

  it('la validación del borrador es del dominio y no escribe nada', async () => {
    const draft = await fetchDraft();
    const report = await validateRules(draft.rules);
    expect(report.ok).toBe(true);
    const after = await fetchDraft();
    expect(after.version).toBe(draft.version);
    expect(after.rules).toHaveLength(draft.rules.length);
  }, 60_000);
});

describe('la consola contra la API real', () => {
  it('crea una regla desde el formulario y la vista la publica tras releer el borrador', async () => {
    const user = userEvent.setup();
    const before = await fetchDraft();
    const { router } = renderApp(['/reglas']);
    await screen.findByText('Reglas y revisiones');

    await user.click(screen.getByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    const idField = within(dialog).getByTestId('ed-id');
    fireEvent.change(idField, { target: { value: 'it-ui-blk-dest' } });
    expect(idField).toHaveValue('it-ui-blk-dest');
    fireEvent.change(within(dialog).getByTestId('ed-dst-net'), { target: { value: '192.0.2.77' } });
    fireEvent.change(within(dialog).getByTestId('ed-reason'), {
      target: { value: 'alta desde la consola' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    expect(
      await screen.findByText('Regla guardada en el borrador: sin efecto de red.'),
    ).toBeInTheDocument();
    // El estado que se pinta es el que el servidor guardó, no uno calculado en cliente.
    await waitFor(() =>
      expect(screen.getByText(`BORRADOR v${before.version + 1}`)).toBeInTheDocument(),
    );
    expect((await screen.findAllByText('it-ui-blk-dest')).length).toBeGreaterThan(0);
    const draft = await fetchDraft();
    const rule = draft.rules.find((candidate) => candidate.id === 'it-ui-blk-dest');
    expect(rule?.match).toEqual({ dst_net: ['192.0.2.77/32'] });
    expect(draft.version).toBe(before.version + 1);
    expect(router.state.location.pathname).toBe('/reglas');
  }, 120_000);

  it('el rechazo por selectores vacíos se lee en el editor y no se pierde nada', async () => {
    const user = userEvent.setup();
    renderApp(['/reglas']);
    await screen.findByText('Reglas y revisiones');

    await user.click(screen.getByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    const idField = within(dialog).getByTestId('ed-id');
    fireEvent.change(idField, { target: { value: 'it-ui-sin-selectores' } });
    expect(idField).toHaveValue('it-ui-sin-selectores');
    fireEvent.change(within(dialog).getByTestId('ed-reason'), {
      target: { value: 'sin selectores a propósito' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    // El mensaje es el del servidor (`no_selectors`), no una copia del cliente.
    expect(await within(dialog).findByText(/no_selectors/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Regla del borrador' })).toBeInTheDocument();
    const draft = await fetchDraft();
    expect(draft.rules.map((rule) => rule.id)).not.toContain('it-ui-sin-selectores');

    // Con el reconocimiento marcado, la misma regla entra.
    await user.click(
      within(dialog).getByLabelText(/Confirmo que, si dejo todos los selectores vacíos/),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));
    await waitFor(
      async () => {
        const rules = (await fetchDraft()).rules.map((rule) => rule.id);
        expect(rules).toContain('it-ui-sin-selectores');
      },
      { timeout: 15_000 },
    );
  }, 120_000);

  it('un conflicto real (409) se resuelve reaplicando con confirmación explícita', async () => {
    const user = userEvent.setup();
    const draft = await fetchDraft();
    const { router } = renderApp(['/reglas']);
    // Se espera al borrador cargado (la tabla de reglas), no solo al hero: la versión que la
    // vista tiene delante es la que se quedará obsoleta.
    await screen.findByRole('table', { name: 'Reglas del borrador' });

    // Otra sesión (el propio test, por la API) mueve el borrador: la vista queda en una versión
    // obsoleta y el alta contesta 409.
    await createRule(blacklist('it-blk-otra-sesion', { dst_net: ['192.0.2.90'] }), {
      expectedVersion: draft.version,
    });

    await user.click(screen.getByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    const idField = within(dialog).getByTestId('ed-id');
    fireEvent.change(idField, { target: { value: 'it-ui-conflicto' } });
    expect(idField).toHaveValue('it-ui-conflicto');
    fireEvent.change(within(dialog).getByTestId('ed-dst-net'), { target: { value: '192.0.2.91' } });
    fireEvent.change(within(dialog).getByTestId('ed-reason'), {
      target: { value: 'cambio que debe sobrevivir' },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    const conflict = await screen.findByRole('dialog', { name: 'Conflicto de edición' });
    expect(conflict).toHaveTextContent('it-ui-conflicto');
    // Nada se aplicó todavía: el borrador no tiene la regla del operador.
    expect((await fetchDraft()).rules.map((rule) => rule.id)).not.toContain('it-ui-conflicto');

    await user.click(within(conflict).getByTestId('conflict-apply'));
    await waitFor(
      async () => {
        const rules = (await fetchDraft()).rules.map((rule) => rule.id);
        expect(rules).toContain('it-ui-conflicto');
      },
      { timeout: 15_000 },
    );
    expect(router.state.location.pathname).toBe('/reglas');
  }, 120_000);

  it('la vista sobrevive a una recarga: el estado se relee del almacén', async () => {
    const draft = await fetchDraft();
    const created = await createRule(blacklist('it-blk-recarga', { dst_net: ['192.0.2.99'] }), {
      expectedVersion: draft.version,
    });
    expect((created.draft.rules ?? []).map((rule) => rule.id)).toContain('it-blk-recarga');

    // Recarga: montaje nuevo del árbol contra el mismo servidor.
    renderApp(['/reglas']);
    expect((await screen.findAllByText('it-blk-recarga')).length).toBeGreaterThan(0);
    expect(screen.getByText(`BORRADOR v${created.draft.version}`)).toBeInTheDocument();
  }, 120_000);
});

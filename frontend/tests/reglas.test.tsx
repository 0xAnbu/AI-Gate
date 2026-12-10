import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { pickOption } from './select';
import { DRAFT, jsonResponse, renderApp, requestedPaths, stubApi } from './support';

describe('vista Reglas · cabecera', () => {
  it('publica los tres chips del baseline con la versión y las revisiones reales', async () => {
    stubApi();
    renderApp(['/reglas']);

    expect(await screen.findByText('BORRADOR v4')).toBeInTheDocument();
    expect(screen.getByText('HEAD r0002')).toBeInTheDocument();
    expect(screen.getByText('EFECTIVA —')).toBeInTheDocument();
    expect(await screen.findByText('Reglas y revisiones')).toBeInTheDocument();
  });

  it('resume las reglas del borrador y sus tipos', async () => {
    stubApi();
    renderApp(['/reglas']);

    const card = (await screen.findByText('REGLAS EN EL BORRADOR')).closest('article');
    await waitFor(() => expect(card).toHaveTextContent('2/2'));
    expect(card).toHaveTextContent('1 whitelist · 1 blacklist');
    expect(card).toHaveTextContent('versión 4 · sin cambios pendientes');

    const head = screen.getByText('REVISIÓN GUARDADA').closest('article');
    expect(head).toHaveTextContent('r0002');
    expect(head).toHaveTextContent('digest d61cd88c');
  });

  it('no ofrece guardar cuando el borrador no tiene cambios pendientes', async () => {
    stubApi();
    renderApp(['/reglas']);

    expect(await screen.findByRole('button', { name: 'Guardar revisión' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Nueva regla' })).toBeEnabled();
  });
});

describe('vista Reglas · pestañas en la URL', () => {
  it('abre la pestaña que nombra la URL', async () => {
    stubApi();
    renderApp(['/reglas?tab=simulacion']);

    expect(await screen.findByRole('tab', { name: 'Simulación' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByRole('tab', { name: 'Borrador y reglas' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await waitFor(() =>
      expect(screen.getByRole('tabpanel')).toHaveTextContent('Simulación del borrador'),
    );
  });

  it('escribe la pestaña elegida en la URL y la primera no deja parámetro', async () => {
    stubApi();
    const { router } = renderApp(['/reglas']);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: 'Historial' }));
    expect(router.state.location.search).toBe('?tab=historial');

    await user.click(screen.getByRole('tab', { name: 'Borrador y reglas' }));
    expect(router.state.location.search).toBe('');
  });

  it('una pestaña desconocida cae en la primera', async () => {
    stubApi();
    renderApp(['/reglas?tab=Inventada']);

    expect(await screen.findByRole('tab', { name: 'Borrador y reglas' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-label', 'Borrador y reglas');
  });

  it('se mueve entre pestañas con el teclado', async () => {
    stubApi();
    const { router } = renderApp(['/reglas']);
    const user = userEvent.setup();

    const first = await screen.findByRole('tab', { name: 'Borrador y reglas' });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(router.state.location.search).toBe('?tab=simulacion');
  });
});

describe('pestaña Borrador y reglas', () => {
  it('lista las reglas del borrador con tipo, acción, ámbito y estado', async () => {
    stubApi();
    renderApp(['/reglas']);

    const table = await screen.findByRole('table', { name: 'Reglas del borrador' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Regla y motivo',
      'Tipo · acción',
      'Ámbito',
      'Selectores (Y entre filas)',
      'Estado',
    ]);
    expect(within(table).getByText('blk-demo-blocked')).toBeInTheDocument();
    expect(within(table).getByText('wl-demo-api')).toBeInTheDocument();
    expect(within(table).getByText('demo-blocked.lab.invalid')).toBeInTheDocument();
  });

  it('declara que no hay errores de validación en vez de callar', async () => {
    stubApi();
    renderApp(['/reglas']);

    expect(
      await screen.findByText('Sin errores ni advertencias de solapamiento.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sin cambios pendientes')).toBeInTheDocument();
  });

  it('busca por texto sobre la tabla de reglas sin pedir nada al servidor', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas']);

    const search = await screen.findByLabelText('Buscar regla, destino o motivo');
    const before = requestedPaths().length;
    await user.type(search, 'demo-api');

    const table = screen.getByRole('table', { name: 'Reglas del borrador' });
    expect(within(table).getByText('wl-demo-api')).toBeInTheDocument();
    expect(within(table).queryByText('blk-demo-blocked')).toBeNull();
    expect(requestedPaths().length).toBe(before);
  });
});

describe('editor de regla', () => {
  it('abre el formulario con los campos del baseline y sin área de YAML', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });

    expect(within(dialog).getByLabelText('Tipo (nivel de precedencia)')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Identificador estable')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Puertos de destino')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Categoría' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: /YAML/i })).toBeNull();
    expect(within(dialog).getByRole('checkbox')).not.toBeChecked();
  });

  it('respeta el orden de campos del baseline y no añade controles que no existen', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });

    // Orden del DOM de `rules.rule_editor`: tipo suelto, y en el formulario identificador y acción,
    // ámbito + otro agente / prioridad / habilitada, motivo, los siete selectores, el
    // reconocimiento de selectores vacíos y el alta.
    const order = [
      'ed-kind',
      'ed-id',
      'ed-action',
      'ed-scope-other',
      'ed-priority',
      'ed-enabled',
      'ed-reason',
      'ed-dst-net',
      'ed-dst-port',
      'ed-protocol',
      'ed-direction',
      'ed-domain',
      'ed-category',
      'ed-ack',
      'ed-submit',
    ];
    order.slice(1).forEach((id, index) => {
      const before = within(dialog).getByTestId(order[index] ?? id);
      const after = within(dialog).getByTestId(id);
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // El ámbito es un grupo de opciones excluyentes y va en la primera columna de su fila, antes
    // de «Otro agente (si «otro»)»: el baseline las apila en la misma columna.
    const action = within(dialog).getByTestId('ed-action');
    const scopeLegend = within(dialog).getByText('Ámbito');
    const scopeOther = within(dialog).getByTestId('ed-scope-other');
    expect(
      action.compareDocumentPosition(scopeLegend) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      scopeLegend.compareDocumentPosition(scopeOther) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Nada de lo que el baseline no tiene en este diálogo: no hay acción de cancelar (se cierra
    // con la ✕), ni textos de ayuda inventados, ni el chip de selectores vacíos, ni la versión.
    expect(within(dialog).queryByRole('button', { name: 'Cancelar' })).toBeNull();
    expect(within(dialog).queryByText(/^versión \d+ del borrador$/)).toBeNull();
    expect(within(dialog).queryByText('sin selectores')).toBeNull();
    expect(within(dialog).queryByText('obligatorio')).toBeNull();
    expect(dialog.querySelector('footer')).toBeNull();
    // La acción es el valor fijo del tipo (una sola acción posible), no un desplegable de uno.
    expect(within(dialog).getByTestId('ed-action')).toHaveValue('BLOCK');
    expect(within(dialog).getByTestId('ed-action')).toBeDisabled();
  });

  it('pinta el error del contrato en su campo y no cierra el diálogo', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules': {
        respond: () =>
          jsonResponse(
            {
              error: {
                code: 'rule_invalid',
                message: 'la regla no cumple el esquema',
                fields: {
                  'mal id.match.protocol': 'empty_selector: selector vacío; omítelo',
                  'mal id.reason': 'missing_reason: toda regla necesita un motivo',
                },
              },
            },
            422,
          ),
      },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await user.type(within(dialog).getByLabelText('Identificador estable'), 'mal id');
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    await waitFor(() =>
      expect(
        within(dialog).getByText('empty_selector: selector vacío; omítelo'),
      ).toBeInTheDocument(),
    );
    expect(
      within(dialog).getByText('missing_reason: toda regla necesita un motivo'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Regla del borrador' })).toBeInTheDocument();
  });
});

describe('iconos y controles del baseline', () => {
  it('el hero usa los iconos del baseline y agrupa sus acciones', async () => {
    stubApi();
    renderApp(['/reglas']);

    const actions = await screen.findByTestId('hero-actions');
    // `rules.py:1772,1780`: `:material/add:` y `:material/save:`, no chevrones ni bitácoras.
    expect(screen.getByTestId('new-rule').querySelector('[data-icon="add"]')).not.toBeNull();
    expect(screen.getByTestId('save-rev').querySelector('[data-icon="save"]')).not.toBeNull();
    expect(actions.querySelectorAll('button')).toHaveLength(2);
  });

  it('las acciones de la tabla y de cada pestaña llevan el icono del baseline', async () => {
    stubApi();
    renderApp(['/reglas']);

    // `rules.py:797,815` en la tabla del borrador.
    expect(await screen.findByTestId('r-edit')).toHaveTextContent('Editar');
    expect(screen.getByTestId('r-edit').querySelector('[data-icon="edit"]')).not.toBeNull();
    expect(screen.getByTestId('r-delete').querySelector('[data-icon="delete"]')).not.toBeNull();
  });

  it('la ayuda del ámbito es el `?` compartido, no un `title` del legend', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });

    const help = within(dialog).getByRole('button', { name: 'Ayuda: Ámbito' });
    expect(help).toHaveAttribute('aria-describedby');
    // El grupo se nombra por la etiqueta, sin depender del atributo `title`.
    const group = within(dialog).getByRole('radiogroup', { name: 'Ámbito' });
    expect(group).toBeInTheDocument();
    expect(within(dialog).getByText('Ámbito')).not.toHaveAttribute('title');
  });

  it('simulación, aplicación e historial conservan los iconos de sus acciones', async () => {
    stubApi();
    renderApp(['/reglas?tab=simulacion']);
    expect(
      (await screen.findByTestId('sim-run')).querySelector('[data-icon="science"]'),
    ).not.toBeNull();
  });

  it('aplicación: previsualizar, revertir, retirar, consultar y verificar con sus iconos', async () => {
    stubApi();
    renderApp(['/reglas?tab=aplicacion']);

    expect(
      (await screen.findByTestId('ap-preview')).querySelector('[data-icon="eye"]'),
    ).not.toBeNull();
    expect(screen.getByTestId('ap-rollback').querySelector('[data-icon="undo"]')).not.toBeNull();
    expect(screen.getByTestId('ap-cleanup').querySelector('[data-icon="delete"]')).not.toBeNull();
    expect(screen.getByTestId('ap-status').querySelector('[data-icon="sync"]')).not.toBeNull();
    expect(screen.getByTestId('vf-run').querySelector('[data-icon="networkCheck"]')).not.toBeNull();
  });

  it('historial: restaurar como revisión nueva lleva el icono del baseline', async () => {
    stubApi();
    renderApp(['/reglas?tab=historial']);

    expect(
      (await screen.findByTestId('rs-open')).querySelector('[data-icon="history"]'),
    ).not.toBeNull();
  });
});

describe('pestaña Simulación', () => {
  it('ejecuta la simulación y publica impacto, plan y vigencia', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas?tab=simulacion']);

    expect(
      await screen.findByText(
        'Pulsa «Simular borrador» para comparar el borrador con la revisión base.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Simular borrador' }));

    const summary = await screen.findByTestId('sim-summary');
    expect(summary).toHaveTextContent('41224daff84051db');
    expect(summary).toHaveTextContent('r0002 · d61cd88c');
    expect(screen.getByText('Impacto observado sobre los datos')).toBeInTheDocument();
    expect(screen.getByText('Sin cambios')).toBeInTheDocument();
    expect(screen.getByText('Ninguna regla instalable')).toBeInTheDocument();
    expect(screen.getByText(/revisión traducible al filtro de red/)).toBeInTheDocument();
  });

  it('declara obsoleto el resultado cuando cambia la base elegida', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas?tab=simulacion']);

    await user.click(await screen.findByRole('button', { name: 'Simular borrador' }));
    await screen.findByTestId('sim-summary');
    await pickOption(user, screen.getByLabelText('Revisión base'), 'r0001');

    expect(
      await screen.findByText('Resultado OBSOLETO: cambió la revisión base. Vuelve a simular.'),
    ).toBeInTheDocument();
  });
});

describe('pestaña Aplicación', () => {
  it('no ofrece aplicar sin helper y dice por qué', async () => {
    stubApi();
    renderApp(['/reglas?tab=aplicacion']);

    expect(
      await screen.findByText(/APPLY no disponible: consulta el estado del helper/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previsualizar aplicación' })).toBeDisabled();
    expect(
      screen.getByText('Sin consultas todavía: MONITOR y SIMULATE no lo necesitan; APPLY sí.'),
    ).toBeInTheDocument();
  });

  it('publica las comprobaciones previas cuando ya se consultó al helper', async () => {
    stubApi({
      '/api/v1/enforcement/status': {
        body: {
          record: {
            at: '2026-01-02T03:04:05Z',
            response: {
              ok: true,
              scope_verified: false,
              kernel_consistent: true,
              effective: { revision: 'r0002', digest: 'd61cd88c652bd1a4' },
              namespace: { scope_id: 'netns:aigate' },
            },
          },
          checks: [
            { check: 'helper', ok: true, detail: 'responde' },
            { check: 'namespace', ok: false, detail: 'sin ámbito fijado' },
          ],
          correlation: { state: 'reconciled', label: 'Reconciliada: r0002', effective: null },
          apply_ready: false,
          unresolved: [],
        },
      },
    });
    renderApp(['/reglas?tab=aplicacion']);

    expect(await screen.findByText('Comprobaciones previas (G.1)')).toBeInTheDocument();
    expect(screen.getByText('sin ámbito fijado')).toBeInTheDocument();
    expect(screen.getByText('Reconciliada: r0002')).toBeInTheDocument();
  });
});

describe('pestaña Historial', () => {
  it('lista las revisiones y su diferencia con el borrador', async () => {
    stubApi();
    renderApp(['/reglas?tab=historial']);

    const table = await screen.findByRole('table', { name: 'Revisiones' });
    expect(within(table).getByText('r0002')).toBeInTheDocument();
    expect(
      within(table).getByText('demo de extremo a extremo: bloqueo del endpoint de prueba'),
    ).toBeInTheDocument();
    expect(within(table).getByText('d61cd88c652bd1a4')).toBeInTheDocument();
    expect(await screen.findByText('Sin diferencias')).toBeInTheDocument();
    expect(screen.getByText('Ninguna operación de red registrada.')).toBeInTheDocument();
    expect(screen.getByText('Sin evidencias.')).toBeInTheDocument();
  });

  it('pide la diferencia de las referencias elegidas y la pinta', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/revisions/diff': {
        body: {
          from: 'empty',
          to: 'r0002',
          added: [
            {
              id: 'blk-demo-blocked',
              kind: 'blacklist',
              action: 'BLOCK',
              scope: 'agent:lab-demo',
              priority: 100,
              enabled: true,
              reason: 'endpoint de prueba',
              match: { domain: ['demo-blocked.lab.invalid'] },
            },
          ],
          removed: [],
          changed: [],
        },
      },
    });
    renderApp(['/reglas?tab=historial']);

    await pickOption(user, await screen.findByLabelText('hasta'), 'r0002');
    expect(await screen.findByText('blk-demo-blocked')).toBeInTheDocument();
    expect(requestedPaths().some((path) => path.includes('/revisions/diff'))).toBe(true);
  });
});

/** Mutaciones pedidas (método ≠ GET), con su cuerpo: lo que la vista escribe y con qué versión. */
function mutations(): { url: string; method: string; body: unknown }[] {
  return (
    vi
      .mocked(fetch)
      .mock.calls.map(([input, init]) => ({
        url: String(input),
        method: (init?.method ?? 'GET').toUpperCase(),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      }))
      // `POST /rules/validate` y `POST /traffic/monitor` son lecturas por contrato: no son
      // escrituras del operador y no cuentan como mutación.
      .filter(
        (call) =>
          call.method !== 'GET' &&
          !call.url.includes('/api/v1/rules/validate') &&
          !call.url.includes('/api/v1/traffic/monitor'),
      )
  );
}

describe('alta y edición de reglas (F11/F12)', () => {
  it('el alta escribe en el borrador con la versión vista y el reconocimiento explícito', async () => {
    const user = userEvent.setup();
    stubApi({ '/api/v1/rules': { body: { draft: DRAFT, rule_id: 'blk-nueva' } } });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await user.type(within(dialog).getByLabelText('Identificador estable'), 'blk-nueva');
    await user.type(within(dialog).getByLabelText(/^Motivo/), 'endpoint de prueba');
    // Regla sin selectores: el reconocimiento se marca y viaja como precondición del servidor.
    await user.click(within(dialog).getByLabelText(/Confirmo que, si dejo todos los selectores/));
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    await waitFor(() => expect(mutations()).toHaveLength(1));
    const [call] = mutations();
    expect(call?.method).toBe('POST');
    expect(call?.url).toContain('/api/v1/rules?');
    expect(call?.url).toContain('expected_version=4');
    expect(call?.url).toContain('acknowledge_empty_selector=true');
    expect(call?.body).toMatchObject({
      id: 'blk-nueva',
      kind: 'blacklist',
      action: 'BLOCK',
      scope: 'agent:lab-agent',
      priority: 100,
      enabled: true,
      reason: 'endpoint de prueba',
      match: {},
    });
    expect(
      await screen.findByText('Regla guardada en el borrador: sin efecto de red.'),
    ).toBeInTheDocument();
  }, 20_000);

  it('sin el reconocimiento, el mensaje del servidor se lee arriba y no se cierra el editor', async () => {
    const user = userEvent.setup();
    const message =
      'no_selectors: sin selectores la regla cubre todo el ámbito agent:lab-agent; márcalo explícitamente si es lo que quieres';
    stubApi({
      '/api/v1/rules': {
        respond: () =>
          jsonResponse(
            {
              error: {
                code: 'rule_invalid',
                message: 'la regla no cumple el esquema',
                fields: { 'blk-sin.match': message },
              },
            },
            422,
          ),
      },
    });
    renderApp(['/reglas']);
    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await user.type(within(dialog).getByLabelText('Identificador estable'), 'blk-sin');
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Regla del borrador' })).toBeInTheDocument();
    // Sin reconocimiento no se declara: el cliente no lo inventa por su cuenta.
    expect(mutations()[0]?.url).not.toContain('acknowledge_empty_selector');
  }, 20_000);

  it('cada código del dominio se pinta bajo su campo, no en un aviso general', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules': {
        respond: () =>
          jsonResponse(
            {
              error: {
                code: 'rule_invalid',
                message: 'la regla no cumple el esquema',
                fields: {
                  'blk-x.match.dst_port': 'port_out_of_range: el puerto 70000 no existe',
                  'blk-x.match.dst_net': 'invalid_cidr: 10.0.0.0/33 no es una red',
                  'blk-x.action': 'ml_action_forbidden: una regla ML solo produce ALERT o REVIEW',
                },
              },
            },
            422,
          ),
      },
    });
    renderApp(['/reglas']);
    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await user.type(within(dialog).getByLabelText('Identificador estable'), 'blk-x');
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    await waitFor(() =>
      expect(within(dialog).getByTestId('ed-dst-port')).toHaveAccessibleDescription(
        'port_out_of_range: el puerto 70000 no existe',
      ),
    );
    expect(within(dialog).getByTestId('ed-dst-net')).toHaveAccessibleDescription(
      'invalid_cidr: 10.0.0.0/33 no es una red',
    );
    expect(within(dialog).getByTestId('ed-action')).toHaveAccessibleDescription(
      'ml_action_forbidden: una regla ML solo produce ALERT o REVIEW',
    );
  }, 20_000);

  it('la edición precarga la regla y la actualiza en su sitio, sin duplicarla', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules/blk-demo-blocked': { body: { draft: DRAFT, rule_id: 'blk-demo-blocked' } },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    expect(within(dialog).getByLabelText('Identificador estable')).toHaveValue('blk-demo-blocked');
    // El identificador es estable: editar no lo reescribe.
    expect(within(dialog).getByLabelText('Identificador estable')).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Motivo/)).toHaveValue(
      'endpoint de prueba bloqueado por nombre exacto',
    );

    await user.clear(within(dialog).getByLabelText(/^Motivo/));
    await user.type(within(dialog).getByLabelText(/^Motivo/), 'motivo corregido');
    await user.click(
      within(dialog).getByRole('button', { name: 'Guardar cambios en el borrador' }),
    );

    await waitFor(() => expect(mutations()).toHaveLength(1));
    const [call] = mutations();
    expect(call?.method).toBe('PUT');
    expect(call?.url).toContain('/api/v1/rules/blk-demo-blocked?');
    expect(call?.body).toMatchObject({ id: 'blk-demo-blocked', reason: 'motivo corregido' });
    // El borrador se relee: la tabla sigue teniendo dos reglas, no tres.
    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(3); // cabecera + dos reglas
  });
});

describe('borrado y habilitación (F12/F13)', () => {
  it('el borrado exige confirmación explícita y cancelar no muta nada', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules/blk-demo-blocked': { body: { draft: DRAFT, rule_id: 'blk-demo-blocked' } },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar regla' });
    expect(
      within(dialog).getByText((content) =>
        content.includes('Se quitará blk-demo-blocked del borrador'),
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(mutations()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    const again = await screen.findByRole('dialog', { name: 'Eliminar regla' });
    await user.click(within(again).getByRole('button', { name: 'Eliminar del borrador' }));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]?.method).toBe('DELETE');
    expect(mutations()[0]?.url).toContain('expected_version=4');
  }, 20_000);

  it('habilitar con una versión obsoleta abre el conflicto y no cambia la regla', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules/blk-demo-blocked/enabled': {
        respond: () =>
          jsonResponse(
            {
              error: { code: 'revision_conflict', message: 'borrador en versión 7, se esperaba 4' },
            },
            409,
          ),
      },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Deshabilitar' }));
    const conflict = await screen.findByRole('dialog', { name: 'Conflicto de edición' });
    expect(within(conflict).getByText(/Viste la versión 4 del borrador/)).toBeInTheDocument();
    // Nada se aplicó: la regla sigue habilitada en la tabla y no hubo segunda escritura.
    expect(within(conflict).getByTestId('conflict-apply')).toHaveTextContent(
      'Reintentar sobre la versión 4',
    );
    expect(screen.getAllByText('habilitada').length).toBeGreaterThan(0);
    expect(mutations()).toHaveLength(1);
    // Reaplicar es una decisión explícita: solo entonces se repite la operación.
    await user.click(within(conflict).getByTestId('conflict-apply'));
    await waitFor(() => expect(mutations()).toHaveLength(2));
  }, 20_000);

  it('el conflicto conserva el cambio del operador y no lo reaplica solo', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules': {
        respond: () =>
          jsonResponse(
            {
              error: { code: 'revision_conflict', message: 'borrador en versión 9, se esperaba 4' },
            },
            409,
          ),
      },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const editor = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await user.type(within(editor).getByLabelText('Identificador estable'), 'blk-reintento');
    await user.type(within(editor).getByLabelText(/^Motivo/), 'cambio que sobrevive al conflicto');
    await user.click(within(editor).getByRole('button', { name: 'Añadir al borrador' }));

    const conflict = await screen.findByRole('dialog', { name: 'Conflicto de edición' });
    // El cambio se conserva tal cual y la versión vigente se nombra.
    expect(within(conflict).getByText('Tu cambio (no aplicado)')).toBeInTheDocument();
    expect(conflict).toHaveTextContent('blk-reintento');
    expect(within(conflict).getByText('Versión actual en el borrador')).toBeInTheDocument();
    expect(conflict).toHaveTextContent('la regla no existe en el borrador actual');
    expect(mutations()).toHaveLength(1);

    // Descartar no escribe nada más.
    await user.click(within(conflict).getByTestId('conflict-drop'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Conflicto de edición' })).toBeNull(),
    );
    expect(mutations()).toHaveLength(1);
  });
});

describe('borrador y revisiones (F16/F17)', () => {
  it('guardar revisión declara el HEAD que vio el operador y la versión del borrador', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/revisions': {
        body: { revision: { id: 'r0003', parent: 'r0002' }, created: true },
      },
      '/api/v1/revisions/diff': {
        body: { from: 'head', to: 'draft', added: [DRAFT.rules[0]], removed: [], changed: [] },
      },
    });
    renderApp(['/reglas']);

    // El botón se habilita cuando la vista tiene el borrador y su diferencia con HEAD; además, un
    // botón deshabilitado con motivo va envuelto en una burbuja, así que se vuelve a consultar.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Guardar revisión' })).toBeEnabled(),
    );
    await user.click(screen.getByRole('button', { name: 'Guardar revisión' }));
    const dialog = await screen.findByRole('dialog', { name: 'Guardar revisión' });
    expect(within(dialog).getByText('r0002')).toBeInTheDocument();
    expect(within(dialog).getByText('+1 · −0 · ~0')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Mensaje de la revisión'), 'bloqueo nuevo');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar revisión' }));

    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]?.url).toContain('/api/v1/revisions');
    expect(mutations()[0]?.body).toEqual({
      message: 'bloqueo nuevo',
      expected_head: 'r0002',
      expected_version: 4,
    });
  }, 20_000);

  it('un HEAD que se movió entre pintar y guardar se resuelve con el diálogo de conflicto', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/revisions': {
        respond: () =>
          jsonResponse(
            { error: { code: 'revision_conflict', message: 'la revisión vigente es r0009' } },
            409,
          ),
      },
      '/api/v1/revisions/diff': {
        body: { from: 'head', to: 'draft', added: [DRAFT.rules[0]], removed: [], changed: [] },
      },
    });
    renderApp(['/reglas']);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Guardar revisión' })).toBeEnabled(),
    );
    await user.click(screen.getByRole('button', { name: 'Guardar revisión' }));
    const dialog = await screen.findByRole('dialog', { name: 'Guardar revisión' });
    await user.type(within(dialog).getByLabelText('Mensaje de la revisión'), 'mensaje conservado');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar revisión' }));

    const conflict = await screen.findByRole('dialog', { name: 'Conflicto de edición' });
    expect(within(conflict).getByTestId('conflict-apply')).toHaveTextContent(
      'Reintentar sobre la versión 4',
    );
    await user.click(within(conflict).getByTestId('conflict-apply'));
    await waitFor(() => expect(mutations()).toHaveLength(2));
    // El mensaje del operador no se pierde en el camino.
    expect(mutations()[1]?.body).toMatchObject({ message: 'mensaje conservado' });
  }, 20_000);

  it('compara dos revisiones y restaura la elegida con el HEAD visto', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/revisions/r0002/restore': { body: { revision: { id: 'r0003', parent: 'r0002' } } },
    });
    renderApp(['/reglas?tab=historial']);

    await screen.findByRole('table', { name: 'Revisiones' });
    await pickOption(user, screen.getByLabelText('Comparar desde'), 'r0001');
    await waitFor(() =>
      expect(requestedPaths().some((path) => path.includes('/revisions/diff?old=r0001'))).toBe(
        true,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Restaurar como revisión nueva' }));
    const dialog = await screen.findByRole('dialog', { name: 'Restaurar revisión' });
    expect(within(dialog).getByText('r0002')).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('rs-confirm'));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    // La restauración es de la revisión de esa fila (la primera, HEAD), no de la comparada.
    expect(mutations()[0]?.url).toContain('/api/v1/revisions/r0002/restore');
    expect(mutations()[0]?.body).toMatchObject({ expected_head: 'r0002', expected_version: 4 });
  });
});

describe('errores y recarga', () => {
  it('tras recargar, la vista muestra el estado que el almacén ya guardó', async () => {
    stubApi({
      '/api/v1/rules/draft': {
        body: {
          ...DRAFT,
          version: 5,
          rules: [
            ...DRAFT.rules,
            {
              id: 'blk-recien-creada',
              kind: 'blacklist',
              action: 'BLOCK',
              scope: 'agent:lab-agent',
              priority: 100,
              enabled: true,
              reason: 'regla que sobrevive a la recarga',
              match: { dst_port: [9000] },
            },
          ],
        },
      },
    });
    renderApp(['/reglas']);

    expect((await screen.findAllByText('blk-recien-creada')).length).toBeGreaterThan(0);
    expect(screen.getByText('BORRADOR v5')).toBeInTheDocument();
    expect(screen.getByText('regla que sobrevive a la recarga')).toBeInTheDocument();
  }, 20_000);

  it('un borrador ilegible se declara, no se pinta vacío', async () => {
    stubApi({
      '/api/v1/rules/draft': {
        respond: () =>
          jsonResponse({ error: { code: 'store_error', message: 'almacén ilegible' } }, 409),
      },
    });
    renderApp(['/reglas']);
    expect(
      await screen.findByText('No se pudo leer el borrador del almacén de políticas.'),
    ).toBeInTheDocument();
  }, 20_000);

  it('un esquema ilegible declara que el editor no puede ofrecer tipos ni acciones', async () => {
    stubApi({
      '/api/v1/rules/schema': {
        respond: () => jsonResponse({ error: { code: 'internal_error', message: 'boom' } }, 500),
      },
    });
    renderApp(['/reglas']);
    expect(
      await screen.findByText(/No se pudo leer el esquema de reglas del dominio/),
    ).toBeInTheDocument();
  });
});

describe('umbral ML y un solo diálogo (H-1, L-1)', () => {
  it('el umbral ML viaja como número y se precarga al editar', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules': { body: { draft: DRAFT, rule_id: 'ml-x' } },
      '/api/v1/rules/ml-existente': { body: { draft: DRAFT, rule_id: 'ml-existente' } },
      '/api/v1/rules/draft': {
        body: {
          ...DRAFT,
          rules: [
            ...DRAFT.rules,
            {
              id: 'ml-existente',
              kind: 'ml',
              action: 'ALERT',
              scope: 'agent:lab-demo',
              priority: 100,
              enabled: true,
              reason: 'umbral escalar en el almacén',
              // El dominio guarda el umbral como número suelto, no como lista.
              match: { ml_score_min: 0.65 },
            },
          ],
        },
      },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Nueva regla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Regla del borrador' });
    await pickOption(user, within(dialog).getByLabelText('Tipo (nivel de precedencia)'), 'ml');
    fireEvent.change(within(dialog).getByTestId('ed-id'), { target: { value: 'ml-x' } });
    fireEvent.change(within(dialog).getByTestId('ed-reason'), { target: { value: 'umbral' } });
    fireEvent.change(within(dialog).getByTestId('ed-ml'), { target: { value: '0.7' } });
    await user.click(within(dialog).getByRole('button', { name: 'Añadir al borrador' }));

    await waitFor(() => expect(mutations()).toHaveLength(1));
    // Escalar: `[0.7]` es `invalid_threshold` + `missing_threshold` para el dominio.
    expect(mutations()[0]?.body).toMatchObject({ kind: 'ml', match: { ml_score_min: 0.7 } });

    // Y se precarga al editar una regla existente que lo tiene escalar.
    await pickOption(user, screen.getByTestId('r-selected'), 'ml-existente');
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    const editor = await screen.findByTestId('rule-editor');
    const threshold = within(editor).getByTestId('ed-ml');
    await waitFor(() => expect(threshold).toHaveValue(0.65));
    expect(within(editor).getByTestId('ed-id')).toHaveValue('ml-existente');
  }, 20_000);

  it('un 409 al borrar cierra la confirmación y deja un solo diálogo', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/rules/blk-demo-blocked': {
        respond: () =>
          jsonResponse(
            { error: { code: 'revision_conflict', message: 'borrador en versión 9' } },
            409,
          ),
      },
    });
    renderApp(['/reglas']);

    await user.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Eliminar regla' });
    await user.click(within(confirm).getByTestId('del-confirm'));

    const conflict = await screen.findByRole('dialog', { name: 'Conflicto de edición' });
    expect(within(conflict).getByTestId('conflict-apply')).toHaveTextContent(
      'Reintentar sobre la versión 4',
    );
    expect(screen.queryByRole('dialog', { name: 'Eliminar regla' })).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  }, 20_000);
});

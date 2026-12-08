import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { jsonResponse, renderApp, requestedPaths, stubApi } from './support';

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
    renderApp(['/reglas?tab=Simulación']);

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
    expect(router.state.location.search).toBe('?tab=Historial');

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
    expect(router.state.location.search).toBe('?tab=Simulaci%C3%B3n');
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
    renderApp(['/reglas?tab=Simulación']);
    expect(
      (await screen.findByTestId('sim-run')).querySelector('[data-icon="science"]'),
    ).not.toBeNull();
  });

  it('aplicación: previsualizar, revertir, retirar, consultar y verificar con sus iconos', async () => {
    stubApi();
    renderApp(['/reglas?tab=Aplicación']);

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
    renderApp(['/reglas?tab=Historial']);

    expect(
      (await screen.findByTestId('rs-open')).querySelector('[data-icon="history"]'),
    ).not.toBeNull();
  });
});

describe('pestaña Simulación', () => {
  it('ejecuta la simulación y publica impacto, plan y vigencia', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/reglas?tab=Simulación']);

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
    renderApp(['/reglas?tab=Simulación']);

    await user.click(await screen.findByRole('button', { name: 'Simular borrador' }));
    await screen.findByTestId('sim-summary');
    await user.selectOptions(screen.getByLabelText('Revisión base'), 'r0001');

    expect(
      await screen.findByText('Resultado OBSOLETO: cambió la revisión base. Vuelve a simular.'),
    ).toBeInTheDocument();
  });
});

describe('pestaña Aplicación', () => {
  it('no ofrece aplicar sin helper y dice por qué', async () => {
    stubApi();
    renderApp(['/reglas?tab=Aplicación']);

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
    renderApp(['/reglas?tab=Aplicación']);

    expect(await screen.findByText('Comprobaciones previas (G.1)')).toBeInTheDocument();
    expect(screen.getByText('sin ámbito fijado')).toBeInTheDocument();
    expect(screen.getByText('Reconciliada: r0002')).toBeInTheDocument();
  });
});

describe('pestaña Historial', () => {
  it('lista las revisiones y su diferencia con el borrador', async () => {
    stubApi();
    renderApp(['/reglas?tab=Historial']);

    const table = await screen.findByRole('table', { name: 'Revisiones' });
    expect(within(table).getByText('r0002')).toBeInTheDocument();
    expect(within(table).getByText('E9: bloqueo del endpoint de prueba')).toBeInTheDocument();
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
    renderApp(['/reglas?tab=Historial']);

    await user.selectOptions(await screen.findByLabelText('hasta'), 'r0002');
    expect(await screen.findByText('blk-demo-blocked')).toBeInTheDocument();
    expect(requestedPaths().some((path) => path.includes('/revisions/diff'))).toBe(true);
  });
});

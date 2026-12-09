import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  CSRF_HEADER,
  CSRF_TOKEN,
  DECISIONS,
  EVENT_EVIDENCE,
  MONITOR,
  MONITOR_NO_MODEL,
  REPLAY_DONE,
  jsonResponse,
  pendingResponse,
  renderApp,
  requestedPaths,
  stubApi,
} from './support';
import { forgetSession } from '../src/api/client';

describe('marco de la consola', () => {
  it('rinde en el menú lateral las dos vistas del baseline y marca la activa', async () => {
    stubApi();
    renderApp(['/']);

    const nav = screen.getByRole('navigation', { name: 'Operaciones' });
    expect(within(nav).getByRole('link', { name: 'Tráfico' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Reglas' })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('AIGATE · E8 · LABORATORIO LOCAL')).toBeInTheDocument();
    expect(await screen.findByText('Tráfico observado')).toBeInTheDocument();
  });

  it('marca Reglas cuando la ruta es la de Reglas', async () => {
    stubApi();
    renderApp(['/reglas']);

    const nav = screen.getByRole('navigation', { name: 'Operaciones' });
    expect(within(nav).getByRole('link', { name: 'Reglas' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByText('Reglas y revisiones')).toBeInTheDocument();
  });

  it('la ruta /trafico del baseline lleva a la vista de Tráfico', async () => {
    stubApi();
    const { router } = renderApp(['/trafico']);

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByText('Tráfico observado')).toBeInTheDocument();
  });

  it('una ruta inexistente declara que no existe y ofrece la vista real', async () => {
    stubApi();
    renderApp(['/no-existe']);

    expect(await screen.findByText('Esta vista no existe en la consola')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Tráfico' })).toHaveAttribute('href', '/');
  });
});

describe('vista Tráfico · cabecera y tabla', () => {
  it('publica los chips del baseline y las cifras reales del motor', async () => {
    stubApi();
    renderApp(['/']);

    expect(await screen.findByText('MODO MONITOR')).toBeInTheDocument();
    expect(await screen.findByText('FIXTURE SINTÉTICO')).toBeInTheDocument();
    expect(await screen.findByText('CONTEXTO NOT_RUNNING')).toBeInTheDocument();
    expect(screen.getByText('LOOPBACK · SIN PRIVILEGIOS')).toBeInTheDocument();

    const observed = (await screen.findByText('FLUJOS OBSERVADOS')).closest('article');
    expect(observed).toHaveTextContent('6');
    expect(observed).toHaveTextContent('6 filtrados');
    expect(observed).toHaveTextContent('flujos completados · 5 s de capturas');

    const blocked = screen.getByText('DECISIONES BLOCK').closest('article');
    expect(blocked).toHaveTextContent('6 ALLOW');
    expect(blocked).toHaveTextContent('decisión de política, no bloqueo efectivo');

    const review = screen.getByText('REVIEW / ALERT').closest('article');
    expect(review).toHaveTextContent('0 / 0');
    expect(review).toHaveTextContent('revisión r0002');
  });

  it('pinta la tabla con las doce columnas del baseline y una fila por evento', async () => {
    stubApi();
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Momento (UTC)',
      'Origen',
      'Destino',
      'Proto',
      'Decisión',
      'Regla',
      'Agente / ámbito',
      'Nombre observado',
      'Categoría',
      'Score ML',
      'Dirección',
      'Revisión',
    ]);
    expect(within(table).getAllByRole('row')).toHaveLength(DECISIONS.length + 1);
    expect(screen.getByText('6 de 6 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument();
  });

  it('filtra por faceta y actualiza el pie con el total filtrado', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    await user.click(screen.getByRole('combobox', { name: 'Protocolo' }));
    await user.click(screen.getByRole('option', { name: 'udp' }));

    expect(screen.getByText('3 de 6 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('3 filtrados')).toBeInTheDocument();
    // El filtro es del cliente sobre el resultado del motor: no se vuelve a pedir MONITOR.
    const monitors = requestedPaths().filter((path) => path.includes('/traffic/monitor'));
    expect(monitors).toHaveLength(1);
  });

  it('sin agente ni dominio escribe «sin dato», como el baseline, y no un guion', async () => {
    const [base] = DECISIONS;
    if (base === undefined) throw new Error('falta la decisión de referencia');
    stubApi({
      '/api/v1/traffic/monitor': {
        body: {
          ...MONITOR,
          decisions: [
            {
              ...base,
              scope: { ...base.scope, agent: null, provenance: 'external' },
              observed: { ...base.observed, domain: null, domain_conflict: false },
            },
            ...DECISIONS.slice(1),
          ],
        },
      },
    });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const cells = await within(table)
      .findAllByRole('row')
      .then((rows) => within(rows[1] as HTMLElement).getAllByRole('cell'));
    // `theme.cell` del baseline: el hueco se escribe, no se sustituye por un guion.
    const scopeCell = cells[6];
    const nameCell = cells[7];
    if (scopeCell === undefined || nameCell === undefined) {
      throw new Error('la fila no tiene las doce celdas del baseline');
    }
    expect(scopeCell).toHaveTextContent('sin dato');
    expect(nameCell).toHaveTextContent('sin dato');
    expect(scopeCell).not.toHaveTextContent('—');
  });

  it('no pinta paginador cuando todo cabe en una página', async () => {
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(screen.queryByRole('group', { name: 'Paginación' })).toBeNull();
  });

  it('pagina de 25 en 25 cuando hay más eventos', async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      ...DECISIONS[0],
      event_id: `evt-${index}`,
      ts: 1767225600 + index,
    }));
    stubApi({
      '/api/v1/traffic/monitor': { body: { ...MONITOR, decisions: many, events: 30 } },
    });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Página siguiente'));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(6);
  });

  it('abre el detalle del evento elegido y su traza', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const inspector = screen.getByLabelText('Inspeccionar evento');
    await user.selectOptions(inspector, 'lab-agent-18080-1');

    expect(await screen.findByText('Detalle del evento')).toBeInTheDocument();
    expect(screen.getByText('Evidencia determinista')).toBeInTheDocument();
    expect(
      screen.getByText('sin regla coincidente: política por defecto ALLOW con registro'),
    ).toBeInTheDocument();

    await user.click(
      screen.getByText('Traza de evaluación (resultado por regla hasta la ganadora)'),
    );
    expect(screen.getByText(/wl-demo-api/)).toBeInTheDocument();
  });

  it('el fotograma del replay lo publica el servidor y no se envía ninguna escritura', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/']);

    // El panel existe con el estado del primer acceso: en pausa, sin reproducir.
    expect(await screen.findByText('Replay histórico')).toBeInTheDocument();
    const summary = await screen.findByTestId('replay-summary');
    expect(summary).toHaveTextContent('en pausa');
    expect(summary).toHaveTextContent('histórico · Fixture sintético · events-lab-e7.json');
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeDisabled();

    // El fotograma se pide a `GET /traffic/replay`: la página no lo recalcula por su cuenta.
    await waitFor(() =>
      expect(requestedPaths().some((url) => url.includes('/api/v1/traffic/replay'))).toBe(true),
    );
    // Y lo que se pinta es lo que responde el servidor: duración 8 s y cero revelados al inicio.
    expect(summary).toHaveTextContent('0.0 s de 8.0 s (velocidad 5×)');
    expect(summary).toHaveTextContent('0 de 6');

    await user.click(screen.getByRole('button', { name: 'Iniciar' }));
    expect(screen.getByRole('button', { name: 'Iniciar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeEnabled();
    // Cambiar la velocidad cambia el fotograma que se pide: la consulta va atada a la selección.
    await user.selectOptions(screen.getByLabelText('Velocidad'), '20×');
    await waitFor(() =>
      expect(
        requestedPaths().filter(
          (url) => url.includes('/api/v1/traffic/replay') && url.includes('speed=20'),
        ),
      ).not.toHaveLength(0),
    );
    // Ninguna petición es una escritura: solo lecturas, ninguna mutación del replay.
    const reads = [
      '/api/v1/system/capabilities',
      '/api/v1/system/health',
      '/api/v1/enforcement/status',
      '/api/v1/session',
      '/api/v1/sources',
      '/api/v1/revisions',
      '/api/v1/execution/status',
      '/api/v1/traffic/monitor',
      '/api/v1/traffic/replay',
    ];
    for (const url of requestedPaths()) {
      const pathname = new URL(url, 'http://127.0.0.1').pathname;
      expect(reads).toContain(pathname);
    }
  });

  it('pinta el fotograma revelado tal como lo publica el servidor', async () => {
    stubApi({ '/api/v1/traffic/replay': { body: REPLAY_DONE } });
    renderApp(['/']);

    const summary = await screen.findByTestId('replay-summary');
    // El servidor dice que la fuente dura 8 s, que ha terminado y que los seis eventos están
    // revelados; el reloj de reproducción sigue en el instante 0 porque nadie lo ha movido.
    await waitFor(() => expect(summary).toHaveTextContent('terminado'));
    expect(summary).toHaveTextContent('0.0 s de 8.0 s (velocidad 5×)');
    expect(summary).toHaveTextContent('6 de 6');
    const table = await screen.findByRole('table', { name: 'Últimos flujos reproducidos' });
    expect(within(table).getAllByRole('row')).toHaveLength(7);
  });

  it('la carga de eventos es la zona de arrastre del baseline, con el input real detrás', async () => {
    stubApi();
    renderApp(['/']);

    const zone = await screen.findByTestId('upload-dropzone');
    expect(zone.className).toMatch(/dropzone/);
    // La etiqueta del `st.file_uploader` y la acción, en castellano y visibles.
    expect(zone).toHaveTextContent('Cargar eventos E6 (JSON, JSONL o YAML, máx. 5 MiB)');
    expect(zone).toHaveTextContent('Examinar');
    expect(
      within(zone).getByText('Arrastra el fichero aquí o pulsa «Examinar»'),
    ).toBeInTheDocument();

    // El control sigue siendo el `input` de fichero: tipo, extensiones aceptadas y nombre accesible
    // por la etiqueta visible, sin `display: none` (sigue en el teclado y en el árbol accesible).
    const input = within(zone).getByTestId('upload-events');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', '.json,.jsonl,.yaml,.yml');
    expect(input).toBeEnabled();
    const labelledBy = input.getAttribute('aria-labelledby');
    expect(document.getElementById(labelledBy ?? '')).toHaveTextContent(
      'Cargar eventos E6 (JSON, JSONL o YAML, máx. 5 MiB)',
    );

    // Y la zona responde al arrastre: soltar un fichero lo valida por el mismo camino de la API.
    const file = new File(['{"events":[]}'], 'events.json', { type: 'application/json' });
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    await waitFor(() =>
      expect(requestedPaths().some((url) => url.includes('/api/v1/sources/upload'))).toBe(true),
    );
  });

  it('no ofrece controles de aplicación desde Tráfico: eso vive en Reglas', async () => {
    stubApi();
    renderApp(['/']);

    await screen.findByText('Replay histórico');
    expect(screen.queryByRole('button', { name: /Previsualizar aplicación/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Retirar filtro/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Recargar fuente' })).toBeInTheDocument();
  });
});

describe('vista Tráfico · estados', () => {
  it('muestra la carga mientras no llega la lista de fuentes', async () => {
    stubApi({ '/api/v1/sources': { respond: pendingResponse } });
    renderApp(['/']);

    expect(await screen.findByText('Evaluando la fuente elegida…')).toBeInTheDocument();
    expect(screen.queryByText('FLUJOS OBSERVADOS')).not.toBeInTheDocument();
  });

  it('muestra el error del contrato con su código estable', async () => {
    stubApi({
      '/api/v1/sources': {
        respond: () =>
          jsonResponse(
            { error: { code: 'service_unavailable', message: 'El almacén no está listo' } },
            503,
          ),
      },
    });
    renderApp(['/']);

    const alerts = await screen.findAllByRole('alert');
    const text = alerts.map((alert) => alert.textContent).join(' ');
    expect(text).toContain('No se pudo leer la lista de fuentes');
    expect(text).toContain('El almacén no está listo');
    expect(text).toContain('service_unavailable');
  });

  it('sin fuente publicada no pide MONITOR y lo dice', async () => {
    stubApi({ '/api/v1/sources': { body: [] } });
    renderApp(['/']);

    expect(await screen.findByText('Elige una fuente de tráfico.')).toBeInTheDocument();
    expect(screen.getByText('SIN FUENTE')).toBeInTheDocument();
    expect(requestedPaths().some((path) => path.includes('/traffic/monitor'))).toBe(false);
  });

  it('muestra el vacío cuando la fuente no tiene ningún evento', async () => {
    stubApi({
      '/api/v1/traffic/monitor': { body: { decisions: [], events: 0, revision: 'r0001' } },
    });
    renderApp(['/']);

    expect(await screen.findByText('La fuente no contiene eventos.')).toBeInTheDocument();
    // La tira de métricas publica ceros: hay cálculo real, con cero eventos.
    const observed = (await screen.findByText('FLUJOS OBSERVADOS')).closest('article');
    expect(observed).toHaveTextContent('0');
    expect(screen.queryByRole('table', { name: 'Eventos y decisiones' })).toBeNull();
  });

  it('declara los eventos ilegibles en vez de pintarlos a medias', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        body: { decisions: [{ event_id: 'x' }, { ...DECISIONS[0] }], events: 2 },
      },
    });
    renderApp(['/']);

    expect(
      await screen.findByText(
        '1 evento(s) de la fuente no traían la identidad mínima (event_id y action) y no se representan.',
      ),
    ).toBeInTheDocument();
  });
});

/**
 * Detalle del evento: evidencia determinista, evidencia ML y explicaciones.
 *
 * El reparto de responsabilidades es la garantía que se comprueba aquí: el motor publica las
 * distinciones del evento (`GET /traffic/evidence`) y la consola las pinta; cuando el modelo falta,
 * el estado se declara y no se rellena con ceros.
 */
describe('detalle del evento · evidencia y explicaciones', () => {
  async function openFirstEvent(): Promise<HTMLElement> {
    const user = userEvent.setup();
    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    await user.selectOptions(screen.getByLabelText('Inspeccionar evento'), 'lab-agent-18080-1');
    return screen.findByText('Detalle del evento');
  }

  it('pide las distinciones al servidor y las pinta junto a la evidencia determinista', async () => {
    stubApi();
    renderApp(['/']);
    await openFirstEvent();

    expect(screen.getByText('Evidencia determinista')).toBeInTheDocument();
    expect(screen.getByText('Evidencia ML')).toBeInTheDocument();

    const evidence = await screen.findByTestId('detail-evidence');
    for (const item of EVENT_EVIDENCE.classes) {
      expect(evidence).toHaveTextContent(item.class);
      expect(evidence).toHaveTextContent(item.basis);
    }

    // La clasificación no se deduce en el navegador: se pide para el evento y la selección.
    const url = requestedPaths().find((path) => path.includes('/traffic/evidence'));
    expect(url).toContain('event_id=lab-agent-18080-1');
    expect(url).toContain('source_id=fixture%3Aevents-lab-e7.json');
    expect(url).toContain('ref=head');
  });

  it('sin modelo declara el estado del motor y no inventa ceros', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_NO_MODEL } });
    renderApp(['/']);
    await openFirstEvent();

    const reason = MONITOR_NO_MODEL.ml.reasons[0] ?? '';
    const ml = screen.getByTestId('detail-ml');
    expect(ml).toHaveTextContent('absent');
    expect(ml).toHaveTextContent(reason);
    // «Score» y «Clase / umbral» se declaran sin dato; un `0 / 0.000` sería una medición falsa.
    expect(ml).not.toHaveTextContent('0 / 0.000');
    expect(ml).not.toHaveTextContent('0.0000');
    expect(within(ml).getAllByText('sin dato')).toHaveLength(3);

    // La tabla repite el estado del motor en «Score ML», no una puntuación.
    const table = screen.getByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByText('absent')).toHaveLength(6);

    // El resumen publica el estado ML del cálculo y su motivo, como el baseline.
    const summary = await screen.findByTestId('policy-summary');
    expect(summary).toHaveTextContent('absent: 6');
    // El motivo lo publica el motor y se repite donde el baseline lo repite: panel de fuente y
    // resumen, además del detalle del evento.
    expect(screen.getAllByText(reason).length).toBeGreaterThanOrEqual(2);
  });

  it('los recuentos por categoría y las facetas son los que publica el motor', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/v1/traffic/monitor': {
        body: {
          ...MONITOR,
          counts: { PROVIDER_AUX: 5, TOOL_LOCAL: 1 },
          facets: { ...MONITOR.facets, protocol: ['icmp'] },
        },
      },
    });
    renderApp(['/']);

    const categories = await screen.findByRole('table', { name: 'Categorías' });
    // El orden y las cifras son los del motor: no se re-cuentan las decisiones.
    expect(
      within(categories)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['PROVIDER_AUX5', 'TOOL_LOCAL1']);

    await user.click(screen.getByTestId('filter-protocol'));
    expect(screen.getByRole('option', { name: 'icmp' })).toBeInTheDocument();
  });

  it('con el modelo presente pinta clase, score y umbral tal como los publica el motor', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        body: {
          ...MONITOR,
          ml: { states: { ok: 6 }, reasons: [], model_versions: ['e5-2026-01-01'] },
          decisions: DECISIONS.map((decision) => ({
            ...decision,
            ml: {
              status: 'ok',
              reason: 'clasificación ML disponible',
              score: 0.812,
              predicted_class: 1,
              model_threshold: 0.5,
              model_version: 'e5-2026-01-01',
              contract_id: 'e5',
            },
          })),
        },
      },
    });
    renderApp(['/']);
    await openFirstEvent();

    const ml = screen.getByTestId('detail-ml');
    expect(within(ml).getByText('ok')).toBeInTheDocument();
    expect(ml).toHaveTextContent('0.8120');
    expect(ml).toHaveTextContent('1 / 0.500');
    expect(ml).toHaveTextContent('e5-2026-01-01');
    // La identidad del cálculo publica la versión del bundle que entró en el cálculo.
    const identity = await screen.findByTestId('source-identity');
    expect(identity).toHaveTextContent('e5-2026-01-01');
  });

  it('la evidencia que el contrato rechaza se declara con su código', async () => {
    stubApi({
      '/api/v1/traffic/evidence': {
        respond: () =>
          jsonResponse(
            { error: { code: 'stale', message: 'El cálculo previo no corresponde.' } },
            409,
          ),
      },
    });
    renderApp(['/']);
    await openFirstEvent();

    expect(await screen.findByText('No se pudo leer la evidencia del evento')).toBeInTheDocument();
    expect(screen.getByText('stale')).toBeInTheDocument();
    // Sin distinciones servidas no se pinta ninguna tabla de clasificación.
    expect(screen.queryByTestId('detail-evidence')).toBeNull();
  });
});

describe('sesión local y testigo CSRF', () => {
  it('manda el testigo de la sesión en la mutación de MONITOR', async () => {
    forgetSession();
    stubApi();
    renderApp(['/']);
    await screen.findByText('FLUJOS OBSERVADOS');

    const monitor = vi
      .mocked(fetch)
      .mock.calls.find(([input]) => String(input).includes('/traffic/monitor'));
    expect(monitor?.[1]?.method).toBe('POST');
    expect(monitor?.[1]?.headers).toMatchObject({ [CSRF_HEADER]: CSRF_TOKEN });
    expect(requestedPaths().some((path) => path.endsWith('/session'))).toBe(true);
  });

  it('publica el rechazo del contrato como error, sin reintentar la mutación', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        respond: () =>
          jsonResponse(
            {
              error: {
                code: 'csrf_invalid',
                message: 'Falta la sesión local o su testigo de seguridad.',
              },
            },
            403,
          ),
      },
    });
    renderApp(['/']);

    const alerts = await screen.findAllByRole('alert');
    const text = alerts.map((alert) => alert.textContent).join(' ');
    expect(text).toContain('csrf_invalid');
    expect(text).toContain('Falta la sesión local');
    const attempts = requestedPaths().filter((path) => path.includes('/traffic/monitor'));
    expect(attempts).toHaveLength(1);
  });
});

describe('garantías de pintado', () => {
  it('pinta los datos del backend como texto y nunca como HTML', async () => {
    const injected = '<img src=x onerror="alert(1)">';
    stubApi({
      '/api/v1/sources': {
        body: [{ id: 'fixture:events-lab-e7.json', kind: 'fixture', label: injected, detail: '' }],
      },
    });
    renderApp(['/']);

    expect(await screen.findByText(`Fuente ${injected}`)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.innerHTML).toContain('&lt;img');
  });

  it('no monta la tabla de eventos cuando solo hay estado vacío', async () => {
    stubApi({ '/api/v1/sources': { body: [] } });
    renderApp(['/']);

    await screen.findByText('Elige una fuente de tráfico.');
    expect(screen.queryByRole('table', { name: 'Eventos y decisiones' })).toBeNull();
  });
});

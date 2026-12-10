import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  CSRF_HEADER,
  CSRF_TOKEN,
  DECISIONS,
  EVENT_EVIDENCE,
  MONITOR,
  MONITOR_MANY,
  MONITOR_NO_MODEL,
  MONITOR_VARIED,
  REPLAY_DONE,
  REVISIONS,
  SOURCES,
  VARIED_DECISIONS,
  jsonResponse,
  pendingResponse,
  renderApp,
  requestedPaths,
  stubApi,
} from './support';
import { forgetSession } from '../src/api/client';
import { pickOption } from './select';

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
    expect(screen.getByText('AIGATE · CONSOLA · LABORATORIO LOCAL')).toBeInTheDocument();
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
      'Prob. IA (ML)',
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

  it('la categoría ausente también se declara «sin dato», como la celda del baseline', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        body: {
          ...MONITOR_VARIED,
          decisions: VARIED_DECISIONS.map((item) => ({
            ...item,
            observed: { ...item.observed, category: null },
          })),
        },
      },
    });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const firstRow = within(table).getAllByRole('row')[1] as HTMLElement;
    const cells = within(firstRow).getAllByRole('cell');
    expect(cells[8]).toHaveTextContent('sin dato');
    expect(cells[8]).not.toHaveTextContent('sin evidencia');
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
    await pickOption(user, inspector, 'lab-agent-18080-1');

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
    await pickOption(user, screen.getByLabelText('Velocidad'), '20×');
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
    expect(zone).toHaveTextContent('Cargar eventos (JSON, JSONL o YAML, máx. 5 MiB)');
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
      'Cargar eventos (JSON, JSONL o YAML, máx. 5 MiB)',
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
    await pickOption(user, screen.getByLabelText('Inspeccionar evento'), 'lab-agent-18080-1');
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

    // La columna «Prob. IA (ML)» declara `N/D` con el motivo del motor, nunca un cero.
    const table = screen.getByRole('table', { name: 'Eventos y decisiones' });
    const withoutScore = within(table).getAllByText('N/D');
    expect(withoutScore).toHaveLength(6);
    expect(withoutScore[0]?.closest('[title]')?.getAttribute('title')).toBe(
      `Sin puntuación: ${reason}`,
    );

    // El resumen publica el estado ML del cálculo y su motivo, como el baseline.
    const summary = await screen.findByTestId('policy-summary');
    expect(summary).toHaveTextContent('absent: 6');
    // El motivo lo publica el motor y se repite en el resumen y en el detalle del evento.
    expect(screen.getAllByText(reason).length).toBeGreaterThanOrEqual(2);
  });

  it('la columna «Prob. IA (ML)» pinta la probabilidad y su significado como tooltip', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR } });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const firstRow = within(table).getAllByRole('row')[1] as HTMLElement;
    const cell = within(firstRow).getAllByRole('cell')[9] as HTMLElement;
    // El número son los dos decimales de la probabilidad que publicó el motor.
    expect(cell).toHaveTextContent('0.87');
    expect(cell.querySelector('[title]')?.getAttribute('title')).toBe(
      'Estimación estadística no calibrada de que el flujo presenta características propias de un agente de IA. Random Forest',
    );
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
          ml_probability: {
            ...MONITOR.ml_probability,
            model_versions: ['e5-2026-01-01'],
          },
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

/**
 * T07 — filtros semánticos, facetas, paginación, detalle y replay.
 *
 * La autoridad de cada regla es el baseline inmutable (`dashboard.services.filter_decisions`,
 * `facet_options`, `traffic.PAGE_SIZE` y `traffic._detail`): se comprueba lo que la vista pinta
 * frente al valor que el baseline produciría para la misma selección.
 */
describe('filtros semánticos y facetas (F06/F07)', () => {
  /**
   * Abre una faceta, elige un valor y vuelve a cerrarla. El clic se dirige al nodo del
   * `combobox` (no al centro de su caja) para que una etiqueta ya elegida no se lleve el clic.
   */
  function choose(label: string, option: string): void {
    const box = (): HTMLElement => screen.getByRole('combobox', { name: label });
    fireEvent.click(box());
    fireEvent.click(screen.getByRole('option', { name: option }));
    fireEvent.click(box());
  }

  /** Retira un valor ya elegido por el botón de su etiqueta. */
  function clear(value: string): void {
    fireEvent.click(screen.getByRole('button', { name: `Quitar ${value}` }));
  }

  const FOOT = (shown: number, total: number): string =>
    `${shown} de ${total} eventos (filtrados / total)`;

  it('cada una de las seis dimensiones filtra por su valor exacto', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    choose('Agente / ámbito', 'lab-child (historical)');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
    clear('lab-child (historical)');

    choose('Categoría', 'PROVIDER_API');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
    clear('PROVIDER_API');

    choose('Decisión', 'BLOCK');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
    clear('BLOCK');

    choose('Regla', 'wl-demo');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
    clear('wl-demo');

    choose('Protocolo', 'udp');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
    clear('udp');

    choose('Dirección', 'external');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
  });

  it('dos valores de la misma dimensión se suman (O) y dimensiones distintas se cruzan (Y)', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    choose('Decisión', 'BLOCK');
    choose('Decisión', 'REVIEW');
    expect(screen.getByText(FOOT(2, 4))).toBeInTheDocument();

    choose('Protocolo', 'tcp');
    // De las dos acciones elegidas, solo la REVIEW viaja por tcp.
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();
  });

  it('las facetas son las que publica el motor: ni se deducen de las filas ni se recalculan', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    fireEvent.click(await screen.findByRole('combobox', { name: 'Protocolo' }));
    const offered = screen.getAllByRole('option').map((option) => option.textContent);
    // `icmp` lo publica el motor aunque ningún evento lo use; `udp` también. La lista se presenta
    // tal cual en vez de derivarse de las decisiones.
    expect(offered.some((text) => text?.includes('icmp'))).toBe(true);
    fireEvent.click(screen.getByRole('option', { name: 'icmp' }));
    expect(screen.getByText('Ningún evento coincide con los filtros.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Protocolo' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'Dirección' }));
    const directions = screen.getAllByRole('option').map((option) => option.textContent ?? '');
    // El motor no publicó `outbound` para esta fuente: no se ofrece, aunque una fila lo tenga.
    expect(directions.some((text) => text.includes('outbound'))).toBe(false);
  });

  it('el filtro de tiempo recorta por segundos desde el primer flujo y deja fuera lo sin instante', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);

    const controller = await screen.findByLabelText(
      'Intervalo (segundos desde el primer flujo): inicio',
    );
    expect(screen.getByText(FOOT(4, 4))).toBeInTheDocument();

    // El cuarto evento no tiene `ts`: con intervalo queda fuera sin inventarle un momento.
    fireEvent.change(controller, { target: { value: '0' } });
    fireEvent.change(controller, { target: { value: '2' } });
    expect(screen.getByText(FOOT(2, 4))).toBeInTheDocument();
  });

  it('la ventana temporal vive bajo la huella de la fuente y se restituye al volver', async () => {
    const SECOND_SOURCE = {
      id: 'fixture:events-port.json',
      kind: 'fixture',
      label: 'Fixture sintético · events-port.json',
      detail: 'FIXTURE público, no captura',
    };
    let monitor: unknown = MONITOR_VARIED;
    stubApi({
      '/api/v1/sources': { body: [...SOURCES, SECOND_SOURCE] },
      '/api/v1/traffic/monitor': { respond: () => jsonResponse(monitor) },
    });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    const start_ = await screen.findByLabelText(
      'Intervalo (segundos desde el primer flujo): inicio',
    );
    fireEvent.change(start_, { target: { value: '2' } });
    expect(screen.getByText(FOOT(2, 4))).toBeInTheDocument();

    // Otra fuente: otro cálculo, otra huella y, por tanto, su propia ventana (sin filtro).
    monitor = {
      ...MONITOR_VARIED,
      key: { source: 'ffffffffffffffff', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
      decisions: VARIED_DECISIONS.map((item) => ({
        ...item,
        ts: item.ts === null ? null : item.ts + 100,
      })),
    };
    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Fuente de tráfico'), SECOND_SOURCE.id);
    await waitFor(() => expect(screen.getByText(FOOT(4, 4))).toBeInTheDocument());
    expect(screen.getByLabelText('Intervalo (segundos desde el primer flujo): inicio')).toHaveValue(
      '0',
    );

    // Volver a la fuente anterior restituye **su** ventana: la clave del baseline es por huella.
    monitor = MONITOR_VARIED;
    await pickOption(user, screen.getByLabelText('Fuente de tráfico'), SOURCES[0]?.id ?? '');
    await waitFor(() => expect(screen.getByText(FOOT(2, 4))).toBeInTheDocument());
  });

  it('un origen de menos de un segundo se puede recortar: el control no cuantiza a segundos', async () => {
    // Intervalo observado de 0.5 s: con paso entero los dos extremos colapsarían en 0.
    const subSecond = VARIED_DECISIONS.slice(0, 3).map((item, index) => ({
      ...item,
      event_id: `sub-${index}`,
      ts: 1767225600 + index * 0.2,
    }));
    stubApi({
      '/api/v1/traffic/monitor': {
        body: { ...MONITOR_VARIED, decisions: subSecond, events: 3, actions: { ALLOW: 3 } },
      },
    });
    renderApp(['/']);

    const start_ = await screen.findByLabelText(
      'Intervalo (segundos desde el primer flujo): inicio',
    );
    // El máximo es la duración real (con la precisión del `ts` del motor), no un entero.
    expect(Number(start_.getAttribute('max'))).toBeCloseTo(0.4, 3);
    expect(start_).toHaveAttribute('step', '0.01');
    expect(screen.getByText(FOOT(3, 3))).toBeInTheDocument();

    // Recortar por 0.2 s deja fuera el primer evento: el motor tiene tres instantes distintos.
    fireEvent.change(start_, { target: { value: '0.2' } });
    expect(screen.getByText(FOOT(2, 3))).toBeInTheDocument();
  });

  it('sin ningún instante observado no se ofrece el control y la métrica lo declara', async () => {
    const untimed = VARIED_DECISIONS.map((item) => ({ ...item, ts: null }));
    stubApi({
      '/api/v1/traffic/monitor': { body: { ...MONITOR_VARIED, decisions: untimed } },
    });
    renderApp(['/']);

    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(
      screen.queryByLabelText('Intervalo (segundos desde el primer flujo): inicio'),
    ).toBeNull();
    expect(screen.getByText('flujos completados · sin timestamps')).toBeInTheDocument();
  });

  it('un valor que la fuente nueva no ofrece se descarta en vez de vaciar la tabla', async () => {
    const SECOND_SOURCE = {
      id: 'fixture:events-port.json',
      kind: 'fixture',
      label: 'Fixture sintético · events-port.json',
      detail: 'FIXTURE público, no captura',
    };
    let monitor: unknown = MONITOR_VARIED;
    stubApi({
      '/api/v1/sources': { body: [...SOURCES, SECOND_SOURCE] },
      '/api/v1/traffic/monitor': { respond: () => jsonResponse(monitor) },
    });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    choose('Protocolo', 'udp');
    expect(screen.getByText(FOOT(1, 4))).toBeInTheDocument();

    // La fuente nueva no publica `udp`: el valor se va y la tabla vuelve a estar completa.
    monitor = {
      ...MONITOR_VARIED,
      key: { source: 'ffffffffffffffff', ref: { ref: 'r0002', digest: 'd61cd88c652bd1a4' } },
      facets: { ...MONITOR_VARIED.facets, protocol: ['tcp'] },
    };
    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Fuente de tráfico'), SECOND_SOURCE.id);

    await waitFor(() => expect(screen.getByText(FOOT(4, 4))).toBeInTheDocument());
    expect(screen.queryByText('Ningún evento coincide con los filtros.')).toBeNull();
  });
});

describe('paginación y orden (F08)', () => {
  it('30 eventos se paginan de 25 en 25, con el pie y el control del baseline', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_MANY } });
    renderApp(['/']);

    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('30 de 30 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();

    const user = userEvent.setup();
    const firstPage = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]?.textContent ?? '');

    await user.click(screen.getByLabelText('Página siguiente'));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(6);
    const secondPage = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]?.textContent ?? '');
    // Las dos páginas no repiten ni pierden ningún evento: 25 + 5 = 30.
    expect(firstPage.filter((moment) => secondPage.includes(moment))).toEqual([]);

    await user.click(screen.getByLabelText('Página anterior'));
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(26);
  });

  it('filtrar vuelve a la primera página y no deja una página vacía', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_MANY } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Página siguiente'));
    expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Protocolo' }));
    await user.click(screen.getByRole('option', { name: 'tcp' }));
    expect(screen.getByText('15 de 30 eventos (filtrados / total)')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument();
  });

  it('no ofrece ordenación: el baseline no la tiene y el orden es el del motor', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_MANY } });
    renderApp(['/']);
    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });

    expect(table.querySelectorAll('th[aria-sort]')).toHaveLength(0);
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    const ids = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]?.textContent ?? '');
    expect(ids).toHaveLength(25);
    expect(ids[0]).toBe(ids.toSorted()[0]);
  });
});

describe('detalle y procedencia (F09)', () => {
  it('pinta las seis secciones del baseline y el evento seleccionado, no otro', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });

    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Inspeccionar evento'), 'varied-b');

    expect(await screen.findByText('Detalle del evento')).toBeInTheDocument();
    // Las secciones del baseline, en su orden (incluida la tabla de impedimentos, que no lleva
    // rótulo de sección porque el baseline tampoco lo lleva).
    const panel = document.querySelector('[data-panel="panel-events-detail"]') as HTMLElement;
    const sections = Array.from(panel.querySelectorAll('[data-role="section-title"]')).map(
      (node) => node.textContent,
    );
    expect(sections).toEqual([
      'Evidencia determinista',
      'Evidencia ML',
      'Clasificación de la evidencia',
      'Decisión',
      'Traducibilidad y aplicación',
    ]);
    expect(within(panel).getByText('Impedimentos y limitaciones')).toBeInTheDocument();
    // El evento del motor, con su flujo y su decisión, no el primero de la tabla.
    expect(screen.getByText('varied-b')).toBeInTheDocument();
    expect(screen.getByText('10.203.7.1:18080')).toBeInTheDocument();
    // La evidencia del evento se pide por su id.
    const evidence = requestedPaths().filter((path) => path.includes('/traffic/evidence'));
    expect(evidence.every((path) => path.includes('event_id=varied-b'))).toBe(true);
    expect(evidence.length).toBeGreaterThan(0);
  });

  it('declara que un evento histórico no se correlaciona con un filtro instalado después', async () => {
    stubApi({ '/api/v1/traffic/monitor': { body: MONITOR_VARIED } });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Inspeccionar evento'), 'varied-a');

    expect(
      await screen.findByText(
        'no correlacionable: evento histórico observado antes de cualquier filtro; la aplicación solo afecta a conexiones nuevas posteriores',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('not_applied (sin efecto de red)')).toBeInTheDocument();
  });

  it('la evidencia del evento se puede reintentar explícitamente, sin repetir nada más', async () => {
    let calls = 0;
    stubApi({
      '/api/v1/traffic/monitor': { body: MONITOR_VARIED },
      '/api/v1/traffic/evidence': {
        respond: () => {
          calls += 1;
          return calls === 1
            ? jsonResponse({ error: { code: 'engine_unavailable', message: 'sin respuesta' } }, 503)
            : jsonResponse(EVENT_EVIDENCE);
        },
      },
    });
    renderApp(['/']);
    await screen.findByRole('table', { name: 'Eventos y decisiones' });
    const user = userEvent.setup();
    await pickOption(user, screen.getByLabelText('Inspeccionar evento'), 'varied-a');

    expect(await screen.findByText('No se pudo leer la evidencia del evento')).toBeInTheDocument();
    expect(screen.getByText('engine_unavailable')).toBeInTheDocument();
    const monitorsBefore = requestedPaths().filter((path) => path.includes('/traffic/monitor'));

    await user.click(screen.getByTestId('evidence-retry'));

    expect(await screen.findByText('Contexto de agente (histórico)')).toBeInTheDocument();
    expect(calls).toBe(2);
    expect(requestedPaths().filter((path) => path.includes('/traffic/monitor'))).toEqual(
      monitorsBefore,
    );
  });
});

describe('replay e invariantes (F10)', () => {
  it('iniciar, pausar, reiniciar y cambiar de velocidad mueven el fotograma servido', async () => {
    stubApi();
    renderApp(['/']);
    const summary = await screen.findByTestId('replay-summary');
    expect(within(summary).getByText('en pausa')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('rp-start'));
    expect(within(summary).getByText('reproduciendo')).toBeInTheDocument();
    expect(screen.getByTestId('rp-start')).toBeDisabled();

    await user.click(screen.getByTestId('rp-pause'));
    expect(within(summary).getByText('en pausa')).toBeInTheDocument();

    await pickOption(user, screen.getByLabelText('Velocidad'), '20×');
    expect(within(summary).getByText(/\(velocidad 20×\)/)).toBeInTheDocument();

    await user.click(screen.getByTestId('rp-reset'));
    expect(within(summary).getByText('0.0 s de 8.0 s (velocidad 20×)')).toBeInTheDocument();
  });

  it('el replay solo lee: ni una escritura al iniciar ni al reiniciar', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('replay-summary');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('rp-start'));
    await user.click(screen.getByTestId('rp-reset'));

    const writes = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== 'GET');
    // `POST /traffic/monitor` es una lectura por contrato; ninguna otra escritura sale de aquí.
    expect(
      writes
        .map(([url]) => new URL(String(url), 'http://127.0.0.1').pathname)
        .filter((path) => path !== '/api/v1/traffic/monitor'),
    ).toEqual([]);
    expect(requestedPaths().some((path) => path.includes('/traffic/replay'))).toBe(true);
  });
});

/**
 * Obsolescencia del fotograma: el panel no puede quedarse clavado en el aviso.
 *
 * El `stale` del servidor significa que el cálculo del que salió el fotograma ya no es el vigente;
 * la vista relee entonces la identidad, MONITOR se rehace y el fotograma se vuelve a pedir con el
 * digest nuevo. Sin esa cadena, el aviso se queda para siempre aunque el cálculo sea rehacible
 * (era el defecto HIGH de la re-revisión de T07).
 */
describe('replay · recuperación del aviso `stale`', () => {
  const OLD = 'bbbb1111bbbb1111';
  const NEW = 'aaaa0000aaaa0000';

  /**
   * Fotograma que solo sirve si el cálculo que lo pide es el vigente.
   *
   * `save()` models a revision guardada **fuera** de la consola: a partir de ahí el listado publica
   * el digest nuevo (`revisionAdvances`) y el motor, al volver a calcular, lo hace contra ella
   * (`serverRecalculates`). Con el cálculo viejo el servidor contesta `stale` al fotograma.
   */
  function staleScenario(state: { revisionAdvances: boolean; serverRecalculates: boolean }) {
    const counter = { revisions: 0, monitors: 0, replays: 0 };
    let saved = false;
    let monitorsAfterSave = 0;
    const headDigest = (): string => (state.revisionAdvances && saved ? NEW : OLD);
    const calculatedDigest = (): string =>
      state.serverRecalculates && saved && monitorsAfterSave >= 1 ? NEW : OLD;
    stubApi({
      '/api/v1/revisions': {
        respond: () => {
          counter.revisions += 1;
          return jsonResponse(
            REVISIONS.map((revision) =>
              revision.is_head ? { ...revision, digest: headDigest() } : revision,
            ),
          );
        },
      },
      '/api/v1/traffic/monitor': {
        respond: () => {
          counter.monitors += 1;
          if (saved) monitorsAfterSave += 1;
          return jsonResponse({
            ...MONITOR,
            key: {
              source: MONITOR.key.source,
              ref: { ref: 'r0002', digest: calculatedDigest() },
            },
          });
        },
      },
      '/api/v1/traffic/replay': {
        respond: () => {
          counter.replays += 1;
          // El fotograma del cálculo vigente trae los flujos revelados que el servidor decidió.
          return calculatedDigest() === NEW
            ? jsonResponse({ ...REPLAY_DONE, key: MONITOR.key })
            : jsonResponse({ error: { code: 'stale', message: 'cálculo anterior' } }, 409);
        },
      },
    });
    return { counter, save: () => (saved = true) };
  }

  /** El panel del replay (`Panel` publica su nombre en `data-panel`). */
  const replayPanel = (): HTMLElement =>
    document.querySelector('[data-panel="panel-events-replay"]') as HTMLElement;

  it('relee la identidad una vez, se recalcula y el aviso desaparece', async () => {
    const scenario = staleScenario({ revisionAdvances: true, serverRecalculates: true });
    const user = userEvent.setup();
    renderApp(['/']);
    await screen.findByTestId('replay-summary');
    await waitFor(() => expect(scenario.counter.monitors).toBe(1));
    const mountRevisions = scenario.counter.revisions;

    // Se guarda una revisión fuera de la consola y el operador reproduce el histórico.
    scenario.save();
    await user.click(screen.getByTestId('rp-start'));
    expect(await within(replayPanel()).findByRole('alert')).toHaveTextContent('stale');

    // El aviso dispara **una** relectura de la identidad; de ahí sale el digest nuevo, MONITOR se
    // rehace contra él y el fotograma se vuelve a pedir con ese cálculo: el aviso se retira y el
    // panel pinta el fotograma recalculado.
    await waitFor(() => expect(within(replayPanel()).queryByRole('alert')).toBeNull(), {
      timeout: 10000,
    });
    // Una relectura por el aviso, más la que la vista hace tras cada cálculo (T06): ni una más.
    expect(scenario.counter.revisions - mountRevisions).toBeLessThanOrEqual(2);
    // Y los fotogramas se vuelven a pedir: el panel sale del error y sigue reproduciendo con el
    // cálculo vigente (el fotograma recalculado se comprueba en el arnés de navegador, con el
    // motor real).
    expect(scenario.counter.replays).toBeGreaterThan(1);
  }, 40000);

  it('un `stale` que no cambia la identidad no vuelve a releerla: sin bucle', async () => {
    // Ni el listado ni el cálculo cambian: el `stale` no tiene nada que recuperar.
    const scenario = staleScenario({ revisionAdvances: false, serverRecalculates: false });
    const user = userEvent.setup();
    renderApp(['/']);
    await screen.findByTestId('replay-summary');
    await waitFor(() => expect(scenario.counter.monitors).toBe(1));
    const mountRevisions = scenario.counter.revisions;
    const mountMonitors = scenario.counter.monitors;

    scenario.save();
    await user.click(screen.getByTestId('rp-start'));
    await within(replayPanel()).findByRole('alert');
    await waitFor(() => expect(scenario.counter.monitors).toBe(mountMonitors), {
      timeout: 10000,
    });

    // La cadena se asienta: una sola relectura de la identidad, ni una por fotograma ni por
    // segundo de reproducción.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(scenario.counter.revisions - mountRevisions).toBeLessThanOrEqual(1);
    expect(scenario.counter.monitors).toBe(mountMonitors);
    expect(within(replayPanel()).getByRole('alert')).toHaveTextContent('stale');
  }, 40000);
});

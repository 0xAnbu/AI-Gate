import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { UPLOAD_CODES } from '../src/api/upload';
import { closeOptions, openOptions, pickOption, selectedValue } from './select';
import {
  DECISIONS,
  MONITOR,
  REPLAY,
  REVISIONS,
  SOURCES,
  jsonResponse,
  pendingResponse,
  renderApp,
  stubApi,
} from './support';

/**
 * Fuentes: descubrimiento, selección validada, carga con sus límites y deduplicación, identidad
 * del cálculo y vigencia de la caché (F02, F03, F04 sin modelo, F38).
 *
 * Las peticiones se leen del `fetch` sustituido: se comprueba **qué se pidió** y **con qué
 * selección**, no solo lo que quedó pintado.
 */

const SECOND_SOURCE = {
  id: 'fixture:events-port.json',
  kind: 'fixture',
  label: 'Fixture sintético · events-port.json',
  detail: 'FIXTURE público, no captura',
};

const TWO_SOURCES = [...SOURCES, SECOND_SOURCE];

/** Cuerpos JSON de las escrituras observadas, por ruta. */
function bodiesOf(pathname: string): unknown[] {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => new URL(String(url), 'http://127.0.0.1').pathname === pathname)
    .map(([, init]) => {
      const body = init?.body;
      return typeof body === 'string' ? JSON.parse(body) : body;
    });
}

function monitorSelection(): { source_id: string; ref: string; use_model: boolean }[] {
  return bodiesOf('/api/v1/traffic/monitor') as {
    source_id: string;
    ref: string;
    use_model: boolean;
  }[];
}

/** Cuántas veces se pidió el listado de revisiones (la lectura contra la que se comprueba). */
function revisionReads(): number {
  return vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url]) => new URL(String(url), 'http://127.0.0.1').pathname === '/api/v1/revisions',
    ).length;
}

/** El fichero que viajó en el multipart, si hubo carga. */
function uploadedFile(): File | null {
  const call = vi
    .mocked(fetch)
    .mock.calls.find(
      ([url]) => new URL(String(url), 'http://127.0.0.1').pathname === '/api/v1/sources/upload',
    );
  const body = call?.[1]?.body;
  if (!(body instanceof FormData)) return null;
  const file = body.get('file');
  return file instanceof File ? file : null;
}

describe('selección de fuente', () => {
  it('fija la fuente elegida en la URL y evalúa MONITOR con esa fuente', async () => {
    const user = userEvent.setup();
    stubApi({ '/api/v1/sources': { body: TWO_SOURCES } });
    const { router } = renderApp(['/']);

    const select = await screen.findByLabelText('Fuente de tráfico');
    await waitFor(async () => expect(await selectedValue(user, select)).toBe(SOURCES[0]?.id));

    await pickOption(user, select, SECOND_SOURCE.id);

    // La selección se refleja en la URL: recargar mantiene la misma fuente.
    await waitFor(() =>
      expect(router.state.location.search).toBe(`?fuente=${encodeURIComponent(SECOND_SOURCE.id)}`),
    );
    // Y la petición de MONITOR viaja con la fuente publicada, no con un índice ni una ruta.
    await waitFor(() =>
      expect(monitorSelection().map((body) => body.source_id)).toContain(SECOND_SOURCE.id),
    );
  });

  it('una fuente pedida en la URL se usa tal cual (y se valida contra la lista)', async () => {
    const user = userEvent.setup();
    stubApi({ '/api/v1/sources': { body: TWO_SOURCES } });
    renderApp([`/?fuente=${encodeURIComponent(SECOND_SOURCE.id)}`]);

    await waitFor(async () =>
      expect(await selectedValue(user, screen.getByLabelText('Fuente de tráfico'))).toBe(
        SECOND_SOURCE.id,
      ),
    );
    await waitFor(() =>
      expect(monitorSelection().map((body) => body.source_id)).toEqual([SECOND_SOURCE.id]),
    );
  });

  it('declara la selección que el servidor ya no publica y no la usa', async () => {
    const user = userEvent.setup();
    stubApi();
    renderApp(['/?fuente=fixture:desaparecida.json']);

    const panel = document.querySelector('[data-panel="panel-side-source"]');
    await waitFor(() =>
      expect(panel).toHaveTextContent('La fuente «fixture:desaparecida.json» ya no está'),
    );
    expect(panel).toHaveTextContent('source_unavailable');
    // Se evalúa la fuente por defecto: el id inválido no llega a MONITOR.
    await waitFor(() => expect(monitorSelection().length).toBeGreaterThan(0));
    expect(monitorSelection().map((body) => body.source_id)).not.toContain(
      'fixture:desaparecida.json',
    );
    expect(await selectedValue(user, screen.getByLabelText('Fuente de tráfico'))).toBe(
      SOURCES[0]?.id,
    );
  });
});

describe('carga de eventos', () => {
  async function dropFile(name: string, bytes: number): Promise<void> {
    const input = await screen.findByTestId('upload-events');
    const file = new File([new Uint8Array(bytes)], name, { type: 'application/json' });
    await userEvent.upload(input, file, { applyAccept: false });
  }

  it('rechaza un fichero que supera el límite sin enviarlo', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('upload-dropzone');

    await dropFile('enorme.json', 5 * 1024 * 1024 + 1);

    const notice = await screen.findByTestId('upload-notice');
    expect(notice).toHaveAttribute('data-code', UPLOAD_CODES.tooLarge);
    expect(notice).toHaveTextContent('supera 5 MiB');
    expect(uploadedFile()).toBeNull();
  });

  it('rechaza un tipo que no es de eventos, con su código', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('upload-dropzone');

    await dropFile('eventos.exe', 1024);

    const notice = await screen.findByTestId('upload-notice');
    expect(notice).toHaveAttribute('data-code', UPLOAD_CODES.unsupportedType);
    expect(notice).toHaveTextContent('.json, .jsonl, .yaml, .yml');
    expect(uploadedFile()).toBeNull();
  });

  it('carga con un nombre hostil: saneado al enviar, etiqueta del servidor al mostrar', async () => {
    const user = userEvent.setup();
    const created = {
      id: 'upload:0123456789abcdef.json',
      kind: 'upload',
      label: 'Fichero cargado · 0123456789abcdef.json',
      detail: 'eventos subidos',
    };
    // Antes de la carga la lista no contiene la fuente; después sí: así la consola distingue
    // «creada» de «reutilizada» por identidad y no por un cálculo propio.
    let uploads = 0;
    stubApi({
      '/api/v1/sources/upload': {
        respond: () => {
          uploads += 1;
          return jsonResponse(created);
        },
      },
      '/api/v1/sources': {
        respond: () => jsonResponse(uploads === 0 ? SOURCES : [...SOURCES, created]),
      },
    });
    renderApp(['/']);
    await screen.findByTestId('upload-dropzone');
    // La lista publicada se aplica antes de cargar: así «creada» frente a «reutilizada» no
    // depende de en qué orden lleguen la primera lectura y la carga.
    await waitFor(async () =>
      expect(await selectedValue(user, screen.getByLabelText('Fuente de tráfico'))).toBe(
        SOURCES[0]?.id,
      ),
    );

    await dropFile('../../etc/passwd.json', 2048);

    // Lo que viaja es el último segmento: ni rutas ni caracteres de control.
    await waitFor(() => expect(uploadedFile()).not.toBeNull());
    expect(uploadedFile()?.name).toBe('passwd.json');

    const notice = await screen.findByTestId('upload-notice');
    expect(notice).toHaveAttribute('data-code', 'source_created');
    expect(notice).toHaveTextContent(created.id);
    // La consola muestra la etiqueta del servidor, nunca el nombre que eligió el operador.
    expect(document.body.textContent).not.toContain('passwd.json');
    // La selección salta a la fuente creada cuando la lista publicada la incluye: se espera la
    // lectura, no el primer render con la lista anterior.
    await waitFor(async () =>
      expect(await selectedValue(user, screen.getByLabelText('Fuente de tráfico'))).toBe(
        created.id,
      ),
    );
  });

  it('subir dos veces el mismo contenido no crea una segunda fuente y lo dice', async () => {
    const user = userEvent.setup();
    const created = {
      id: 'upload:0123456789abcdef.json',
      kind: 'upload',
      label: 'Fichero cargado · 0123456789abcdef.json',
      detail: 'eventos subidos',
    };
    // La lista ya contiene la fuente: el servidor nombra por sha256, así que devuelve la misma.
    stubApi({
      '/api/v1/sources': { body: [...SOURCES, created] },
      '/api/v1/sources/upload': { body: created },
    });
    renderApp(['/']);
    await screen.findByTestId('upload-dropzone');

    await dropFile('eventos.json', 2048);

    const notice = await screen.findByTestId('upload-notice');
    expect(notice).toHaveAttribute('data-code', 'source_duplicate');
    expect(notice).toHaveTextContent('misma huella sha256');
    expect(notice).toHaveTextContent('se reutiliza');
    // Una sola opción por fuente publicada: la carga repetida no añade ninguna. La marca ✓ de la
    // opción vigente es `aria-hidden`, así que no forma parte del rótulo publicado.
    const trigger = await screen.findByLabelText('Fuente de tráfico');
    const options = await openOptions(user, trigger);
    expect(options.map((option) => (option.textContent ?? '').replace('✓', ''))).toEqual(
      [...SOURCES, created].map((source) => source.label),
    );
    await closeOptions(user, trigger);
  });

  it('publica el rechazo del servidor con su código estable', async () => {
    stubApi({
      '/api/v1/sources/upload': {
        respond: () =>
          jsonResponse(
            {
              error: { code: 'validation_failed', message: 'contenido no válido como eventos' },
            },
            422,
          ),
      },
    });
    renderApp(['/']);
    await screen.findByTestId('upload-dropzone');

    await dropFile('eventos.json', 1024);

    const notice = await screen.findByTestId('upload-notice');
    expect(notice).toHaveAttribute('data-code', 'validation_failed');
    expect(notice).toHaveTextContent('contenido no válido como eventos');
    // Sin reintento: una única petición de carga, con el fichero dentro.
    expect(uploadedFile()).not.toBeNull();
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/v1/sources/upload')),
    ).toHaveLength(1);
  });
});

describe('identidad del cálculo y vigencia de la caché', () => {
  it('publica huella, revisión, digest, modelo y la clave de caché', async () => {
    stubApi();
    renderApp(['/']);

    const identity = await screen.findByTestId('source-identity');
    await waitFor(() => expect(identity).toHaveTextContent(MONITOR.key.source));
    expect(identity).toHaveTextContent(MONITOR.key.ref.ref);
    expect(identity).toHaveTextContent(MONITOR.key.ref.digest);
    // El modelo se lee del resumen que publica el motor, no de una suposición del cliente.
    expect(identity).toHaveTextContent('ok: 6 · bundle flow-classifier-5');
    // El manifiesto no lo publica el contrato: se declara el hueco, no se rellena.
    expect(identity).toHaveTextContent('sin dato');
    const panel = document.querySelector('[data-panel="panel-side-source"]');
    expect(panel).toHaveTextContent('El contrato no publica ni la identidad del manifiesto v2');
    // El instante de carga tampoco se publica: el hueco se declara en el mismo aviso.
    expect(panel).toHaveTextContent('ni el instante de carga de la fuente');
    // La clave de caché lleva las identidades y el conmutador del manifiesto.
    const key = await screen.findByTestId('source-cache-key');
    expect(key).toHaveTextContent(`fuente=${MONITOR.key.source}`);
    expect(key).toHaveTextContent(`revisión=head:${MONITOR.key.ref.digest.slice(0, 8)}`);
    expect(key).toHaveTextContent('manifiesto=lab-agent');
  });

  it('la probabilidad la publica el servidor: no hay conmutador que la pida', async () => {
    stubApi({
      '/api/v1/traffic/monitor': {
        body: {
          ...MONITOR,
          ml_probability: {
            model: null,
            states: { absent: 6 },
            reasons: ['sin clasificación ML: model not found en models/flow-classifier'],
            model_versions: [],
          },
          decisions: DECISIONS.map((item) => ({
            ...item,
            ml_probability: {
              probability: null,
              state: 'absent',
              reason: 'sin clasificación ML: model not found en models/flow-classifier',
            },
          })),
        },
      },
    });
    renderApp(['/']);

    // Ningún control pide el modelo: MONITOR viaja sin `use_model`.
    await screen.findByTestId('source-identity');
    expect(screen.queryByTestId('use-model')).toBeNull();
    expect(monitorSelection().some((body) => 'use_model' in body)).toBe(false);
    // El estado cuenta lo que el motor publicó en el resumen de la probabilidad.
    const identity = await screen.findByTestId('source-identity');
    await waitFor(() => expect(identity).toHaveTextContent('absent: 6'));
    expect(document.querySelector('[data-panel="panel-side-source"]')).not.toHaveTextContent(
      'model not found',
    );
    // El motivo se explica donde hay algo que explicar: en la celda de la fila.
    const table = await screen.findByRole('table', { name: 'Eventos y decisiones' });
    expect(within(table).getAllByText('N/D')).toHaveLength(DECISIONS.length);
  });

  it('un cálculo de la selección anterior se marca como anterior, nunca como vigente', async () => {
    const user = userEvent.setup();
    let calls = 0;
    stubApi({
      '/api/v1/sources': { body: TWO_SOURCES },
      '/api/v1/traffic/monitor': {
        respond: () => {
          calls += 1;
          // El primer cálculo responde; el segundo (otra fuente) se queda en vuelo.
          return calls === 1 ? jsonResponse(MONITOR) : pendingResponse();
        },
      },
    });
    renderApp(['/']);

    const select = await screen.findByLabelText('Fuente de tráfico');
    await waitFor(() => expect(screen.getByText('MODO MONITOR')).toBeInTheDocument());
    await waitFor(() => expect(calls).toBe(1));

    await pickOption(user, select, SECOND_SOURCE.id);
    await waitFor(() => expect(calls).toBe(2));

    // Se sigue viendo el resultado anterior, pero declarado: chip y aviso con su código.
    // El chip de la cabecera dice lo mismo; se comprueba con `waitFor` porque la vista se está
    // repintando mientras relee la identidad (el nodo del chip se sustituye en cada pasada).
    await waitFor(() => expect(screen.getByText('CÁLCULO ANTERIOR')).toBeInTheDocument());
    const stale = await screen.findByTestId('monitor-stale');
    expect(stale).toHaveAttribute('data-code', 'stale_result');
    expect(stale).toHaveTextContent('corresponde a la selección anterior');
  });

  it('una revisión cuyo digest cambió invalida el cálculo y lo declara obsoleto', async () => {
    // La revisión publicada por `/revisions` ya no es la que evaluó MONITOR.
    const moved = REVISIONS.map((revision) =>
      revision.is_head ? { ...revision, digest: 'ffff0000ffff0000' } : revision,
    );
    stubApi({
      '/api/v1/revisions': { body: moved },
      '/api/v1/traffic/replay': { body: REPLAY },
    });
    renderApp(['/']);

    const stale = await screen.findByTestId('monitor-stale');
    expect(stale).toHaveTextContent('ahora tiene el digest ffff0000ffff0000');
    expect(stale).toHaveTextContent(MONITOR.key.ref.digest);
    expect(stale).toHaveTextContent('Vuelve a ejecutar MONITOR');
    // Y el cálculo cacheado se invalida: MONITOR se vuelve a pedir.
    await waitFor(() => expect(monitorSelection().length).toBeGreaterThan(1));
  });

  it('relee el listado tras el cálculo y con la revisión intacta no declara obsolescencia', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('source-identity');

    // Una lectura antes del cálculo (montaje) y otra después: la comparación de identidad se hace
    // siempre contra una lectura posterior al resultado que se está pintando.
    await waitFor(() => expect(revisionReads()).toBeGreaterThanOrEqual(2));
    expect(screen.queryByTestId('monitor-stale')).toBeNull();
    expect(screen.queryByText('CÁLCULO ANTERIOR')).toBeNull();
    // Y no se recalcula nada: MONITOR se pidió una vez.
    expect(monitorSelection()).toHaveLength(1);
  });

  it('no concluye nada con un listado anterior al cálculo: lo relee y no inventa obsolescencia', async () => {
    // La primera lectura del listado miente (digest que no es el evaluado); la segunda, ya
    // posterior al cálculo, dice la verdad. Con un listado más antiguo que MONITOR no se puede
    // afirmar que el cálculo esté obsoleto, así que el aviso no puede aparecer.
    let reads = 0;
    const moved = REVISIONS.map((revision) =>
      revision.is_head ? { ...revision, digest: 'ffff0000ffff0000' } : revision,
    );
    stubApi({
      '/api/v1/revisions': {
        respond: () => {
          reads += 1;
          return jsonResponse(reads === 1 ? moved : REVISIONS);
        },
      },
    });
    renderApp(['/']);
    await screen.findByTestId('source-identity');

    await waitFor(() => expect(revisionReads()).toBeGreaterThanOrEqual(2));
    expect(screen.queryByTestId('monitor-stale')).toBeNull();
    expect(screen.queryByText('CÁLCULO ANTERIOR')).toBeNull();
    expect(monitorSelection()).toHaveLength(1);
  });

  it('un cambio de revisión fuera de la consola se declara, y el aviso desaparece al recalcular', async () => {
    const user = userEvent.setup();
    let digest: string = MONITOR.key.ref.digest; // vigente = la que evaluó MONITOR
    let monitorBody = MONITOR;
    stubApi({
      '/api/v1/revisions': {
        respond: () =>
          jsonResponse(
            REVISIONS.map((revision) => (revision.is_head ? { ...revision, digest } : revision)),
          ),
      },
      '/api/v1/traffic/monitor': { respond: () => jsonResponse(monitorBody) },
    });
    renderApp(['/']);
    await screen.findByTestId('source-identity');
    expect(screen.queryByTestId('monitor-stale')).toBeNull();

    // Alguien guarda una revisión fuera de la consola; recargar la fuente relee el listado.
    digest = 'ffff0000ffff0000';
    await user.click(screen.getByTestId('reload'));

    const stale = await screen.findByTestId('monitor-stale');
    expect(stale).toHaveTextContent('ffff0000ffff0000');
    expect(stale).toHaveTextContent(MONITOR.key.ref.digest);
    // El chip de la cabecera dice lo mismo; se comprueba con `waitFor` porque la vista se está
    // repintando mientras relee la identidad (el nodo del chip se sustituye en cada pasada).
    await waitFor(() => expect(screen.getByText('CÁLCULO ANTERIOR')).toBeInTheDocument());

    // El motor vuelve a calcular contra la revisión nueva: el aviso deja de tener sentido y se va
    // (no queda un cartel permanente con un cálculo fresco).
    monitorBody = {
      ...MONITOR,
      key: { source: MONITOR.key.source, ref: { ref: 'r0002', digest: 'ffff0000ffff0000' } },
    };
    await user.click(screen.getByTestId('reload'));

    await waitFor(() => expect(screen.queryByTestId('monitor-stale')).toBeNull());
    expect(screen.queryByText('CÁLCULO ANTERIOR')).toBeNull();
    // La identidad publicada es la nueva: el cálculo es el vigente.
    const identity = await screen.findByTestId('source-identity');
    await waitFor(() => expect(identity).toHaveTextContent('ffff0000ffff0000'));
  });

  it('con la identidad vigente no hay ningún aviso de obsolescencia', async () => {
    stubApi();
    renderApp(['/']);
    await screen.findByTestId('source-identity');

    expect(screen.queryByTestId('monitor-stale')).toBeNull();
    expect(screen.queryByText('CÁLCULO ANTERIOR')).toBeNull();
    expect(monitorSelection()).toHaveLength(1);
    // El listado y el cálculo comparten digest: no hay nada que invalidar.
    expect(DECISIONS.length).toBeGreaterThan(0);
  });
});

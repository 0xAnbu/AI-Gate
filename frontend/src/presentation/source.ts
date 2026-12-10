import type { MonitorResult, SourceOut } from '../api/traffic';

/**
 * Fuente elegida por defecto, con la misma regla que el baseline
 * (`src/aigate/dashboard/state.py:34-41`): el fixture del laboratorio si existe; si no, la
 * primera fuente publicada. Sin fuentes no se inventa ninguna.
 */
export const DEFAULT_SOURCE_ID = 'fixture:events-lab-e7.json';

/**
 * Fixture de demostración con más eventos que una página (`PAGE_SIZE = 25`).
 *
 * Existe para que la paginación de «Conexiones analizadas» sea alcanzable con los datos que el
 * repositorio publica: son cinco rondas de las mismas sondas del laboratorio, con instante y
 * puerto de origen distintos. El tutorial de Tráfico la selecciona —estado de vista, sin escribir
 * nada— antes de señalar el paginador.
 */
export const WIDE_SOURCE_ID = 'fixture:events-lab-wide.json';

/**
 * Parámetro de la URL que fija la fuente activa.
 *
 * El baseline guardaba la selección en `st.session_state["src_id"]`; aquí vive en la URL, que es
 * el estado de navegación de la consola: recargar o compartir el enlace mantiene la misma fuente,
 * y el id siempre se valida contra `GET /sources` antes de usarlo. Un id que el servidor ya no
 * publica no se usa «por si acaso»: se declara.
 */
export const SOURCE_PARAM = 'fuente';

/** Etiqueta de la cabecera para cada tipo de fuente (`traffic.KIND_CHIP`). */
export const SOURCE_CHIPS: Readonly<Record<string, string>> = {
  fixture: 'FIXTURE SINTÉTICO',
  upload: 'FICHERO CARGADO',
  replay: 'REPLAY HISTÓRICO',
};

export function pickSource(sources: readonly SourceOut[]): SourceOut | null {
  return sources.find((source) => source.id === DEFAULT_SOURCE_ID) ?? sources[0] ?? null;
}

/** Etiqueta del chip de fuente; sin fuente se declara explícitamente. */
export function sourceChipLabel(source: SourceOut | null): string {
  if (source === null) return 'SIN FUENTE';
  return SOURCE_CHIPS[source.kind] ?? 'SIN FUENTE';
}

/** Una fila de identidad; `null` = el contrato no lo publica para esta selección. */
export interface IdentityRow {
  readonly label: string;
  readonly value: string | null;
}

/**
 * Huecos declarados: datos que el baseline pintaba y el contrato **no** publica.
 *
 * El baseline sabía qué manifiesto v2 había cargado y cuándo se había cargado la fuente porque lo
 * resolvía en el proceso; `POST /traffic/monitor` publica la huella de la fuente, la revisión
 * resuelta con su digest y el estado del modelo, pero no esas dos cosas. Se declaran en vez de
 * deducirlas (del nombre de la fuente, del reloj del navegador) y sin gastar dos filas del panel:
 * un panel que no cabe en el viewport deja de encuadrarse en el tutorial.
 */
export const IDENTITY_GAP =
  'El contrato no publica ni la identidad del manifiesto v2 ni el instante de carga de la fuente: solo la huella de los eventos, la revisión y el estado del modelo.';

/** Estados ML que el motor publica por evento (`policy.events.MLEvidence`), sin reinterpretar. */
function modelStateLabel(monitor: MonitorResult, requested: boolean): string | null {
  const states = Object.entries(monitor.ml.states)
    .map(([state, amount]) => `${state}: ${amount}`)
    .join(', ');
  const versions = monitor.ml.modelVersions;
  if (versions.length > 0) {
    const state = states === '' ? 'ok' : states;
    return `${state} · bundle ${versions.join(', ')}`;
  }
  if (!requested) {
    return states === '' ? 'no solicitado' : `no solicitado (estado ML: ${states})`;
  }
  // Solicitado sin bundle: el motor declara el estado (`absent`, `incompatible`, …) y su motivo.
  return states === ''
    ? 'solicitado, sin identidad publicada'
    : `solicitado · estado ML: ${states}`;
}

/**
 * Identidad del cálculo que se está viendo: las tres cosas que entran en la clave de caché.
 *
 * - la **fuente**, por la huella de sus eventos;
 * - la **revisión** de política, con el `digest` que el servidor resolvió para ella;
 * - el **modelo de clasificación**, por su estado y versión de bundle;
 *
 * más los dos conmutadores que cambian el cálculo (manifiesto y modelo). Un campo que el
 * resultado no publica queda en `null` y la vista escribe «sin dato».
 */
export function identityRows(
  sourceId: string | null,
  monitor: MonitorResult | null,
  modelRequested: boolean,
): readonly IdentityRow[] {
  return [
    { label: 'Fuente publicada', value: sourceId },
    { label: 'Huella de la fuente', value: monitor?.sourceFingerprint ?? null },
    { label: 'Revisión evaluada', value: monitor?.ref?.ref ?? null },
    { label: 'Versión de política (digest)', value: monitor?.ref?.digest ?? null },
    {
      label: 'Modelo de clasificación',
      value: monitor === null ? null : modelStateLabel(monitor, modelRequested),
    },
    { label: 'Manifiesto v2', value: null },
  ];
}

/**
 * Procedencia declarada por el documento de la fuente, con la forma del baseline
 * (`traffic._source_panel`: `kind · session_id` o «sin sesión»). Sin procedencia publicada,
 * `null`: la vista lo declara en vez de suponer un origen.
 */
export function provenanceRow(monitor: MonitorResult | null): string | null {
  const provenance = monitor?.provenance ?? null;
  if (provenance === null) return null;
  return `${provenance.kind} · ${provenance.session ?? 'sin sesión'}`;
}

/**
 * La clave de caché de este cálculo, escrita para que se pueda comparar con la del servidor.
 *
 * Es la misma tupla que usa `trafficKeys.monitor` (fuente, revisión, manifiesto, modelo) más la
 * identidad resuelta que publica el resultado. Mostrarla es lo que permite ver que un cálculo
 * obsoleto lo es: si cambia la fuente o el digest, esta línea deja de coincidir con la vigente.
 */
export function cacheKeyOf(
  selection: { readonly sourceId: string; readonly ref: string } | null,
  monitor: MonitorResult | null,
  switches: { readonly manifestAgent: boolean; readonly useModel: boolean },
): string | null {
  if (selection === null) return null;
  const fingerprint = monitor?.sourceFingerprint ?? 'sin calcular';
  // Ocho caracteres del digest bastan para distinguir revisiones en pantalla; el digest completo
  // sigue publicado en la fila «Versión de política».
  const digest = monitor?.ref?.digest == null ? 'sin digest' : monitor.ref.digest.slice(0, 8);
  return [
    `fuente=${fingerprint}`,
    `revisión=${selection.ref}:${digest}`,
    `manifiesto=${switches.manifestAgent ? 'lab-agent' : 'netns'}`,
    `modelo=${switches.useModel ? 'solicitado' : 'no solicitado'}`,
  ].join(' · ');
}

/**
 * Por qué el cálculo que se está viendo no corresponde a la revisión vigente, o `null` si
 * corresponde.
 *
 * La comparación es de identidades publicadas —el `digest` que devolvió MONITOR frente al que
 * publica el listado de revisiones—, no un recálculo: la consola no decide nada, comprueba si lo
 * que muestra sigue siendo lo que el servidor tiene.
 */
export function staleReason(
  monitor: MonitorResult | null,
  ref: string,
  currentDigest: string | null,
): string | null {
  if (monitor === null) return null;
  if (monitor.ref === null) {
    return 'El cálculo no publica la revisión resuelta: su vigencia no se puede acreditar.';
  }
  if (currentDigest === null || monitor.ref.digest === currentDigest) return null;
  return `La revisión ${ref} ahora tiene el digest ${currentDigest}; este cálculo se hizo con ${monitor.ref.digest}. Vuelve a ejecutar MONITOR antes de leer estas decisiones.`;
}

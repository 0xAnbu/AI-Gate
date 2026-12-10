import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { Chip } from '../../components/ui/Chip/Chip';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/States/States';
import { MetricsStrip, type MetricCard } from '../../components/shell/MetricsStrip/MetricsStrip';
import { PageFooter } from '../../components/shell/PageFooter/PageFooter';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';
import { PageHero } from '../../components/shell/PageHero/PageHero';
import { useExecutionContext } from '../../hooks/useSystem';
import { rulesKeys, useRevisions } from '../../hooks/useRules';
import { useSourceUpload } from '../../hooks/useSourceUpload';
import { trafficKeys, useMonitor, useSources } from '../../hooks/useTraffic';
import { executionTone, revisionLabel } from '../../presentation/execution';
import {
  pickSource,
  SOURCE_PARAM,
  sourceChipLabel,
  staleReason,
  WIDE_SOURCE_ID,
} from '../../presentation/source';
import { TOUR_ACTION_EVENT, type TourActionDetail } from '../../features/tours/targets';
import {
  clampPage,
  facetOptions,
  filterDecisions,
  observedInterval,
  pageCount,
  pageSlice,
  pruneSelection,
  type FacetSelection,
  type FilterKey,
  NO_FILTERS,
  when,
} from '../../presentation/traffic';
import type { SeenIdentity } from '../../api/traffic';
import { codeOf, messageOf } from '../../presentation/errorText';
import { DetailPanel } from './DetailPanel';
import { EventsPanel } from './EventsPanel';
import { ExecutionPanel } from './ExecutionPanel';
import { ReplayPanel } from './ReplayPanel';
import { SourcePanel, type SelectionIssue } from './SourcePanel';
import { SummaryPanel } from './SummaryPanel';
import { SystemPanel } from './SystemPanel';
import styles from './TraficoPage.module.css';

/**
 * Vista **Tráfico** (`traffic.render`).
 *
 * La superficie del baseline con datos reales del motor: chips de cabecera, hero, tira de
 * métricas, panel de eventos con sus filtros por faceta, tabla de 12 columnas con paginación de
 * 25 en 25, inspector y detalle del evento, replay histórico, contexto de ejecución y el estado
 * del sistema. MONITOR no instala nada: cada decisión es una decisión de política, no un bloqueo
 * efectivo, y la vista lo repite donde el baseline lo repite.
 *
 * Tres garantías del estado:
 *
 * - la fuente activa vive en `?fuente=<id>` y se valida contra `GET /sources`; un id que el
 *   servidor ya no publica se declara y no se usa;
 * - el cálculo que se pinta lleva su identidad (huella de la fuente, digest de la revisión,
 *   estado del modelo) y, si esa identidad ya no es la vigente, se marca como obsoleto y se
 *   invalida: nunca se presenta un cálculo viejo como actual;
 * - ninguna decisión se recalcula aquí: acciones, ML y evidencia vienen del motor.
 */
export function TraficoPage() {
  const queryClient = useQueryClient();
  const sources = useSources();
  const revisions = useRevisions();
  const execution = useExecutionContext();

  const [searchParams, setSearchParams] = useSearchParams();
  const [ref, setRef] = useState('head');
  const [manifestAgent, setManifestAgent] = useState(true);
  const [useModel, setUseModel] = useState(false);
  const [filters, setFilters] = useState<FacetSelection>(NO_FILTERS);
  // Ventana temporal por huella de fuente: el baseline la indexa así (`f_time_<fingerprint>` en la
  // clave del widget), de modo que cada fuente conserva **su** ventana y volver a una fuente
  // anterior la restituye, en vez de perderla o aplicarla a otra.
  const [timeWindows, setTimeWindows] = useState<
    Readonly<Record<string, readonly [number, number]>>
  >({});
  const [page, setPage] = useState(1);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const published = useMemo(() => sources.data ?? [], [sources.data]);
  const requestedId = searchParams.get(SOURCE_PARAM);
  const requested = published.find((item) => item.id === requestedId) ?? null;
  const source = requested ?? pickSource(published);

  // La selección vive en `?fuente=<id>`: la escribe la acción del operador (o una carga) y se
  // valida contra `GET /sources` en cada lectura. Sin parámetro rige la fuente por defecto del
  // baseline; un id que el servidor ya no publica **no** se sustituye en silencio —se declara—
  // para que el operador sepa que su enlace apuntaba a otra cosa.
  const selectionIssue: SelectionIssue | null =
    requestedId === null || requested !== null || sources.data === undefined
      ? null
      : {
          sourceId: requestedId,
          code: 'source_unavailable',
          message: `La fuente «${requestedId}» ya no está en la lista del servidor. Se muestra la fuente por defecto; elige otra para cambiar la selección.`,
        };

  const upload = useSourceUpload(
    published.map((item) => item.id),
    (created) => selectSource(created.id),
  );

  function selectSource(id: string): void {
    const next = new URLSearchParams(searchParams);
    next.set(SOURCE_PARAM, id);
    setSearchParams(next, { replace: true });
  }

  const selection = source === null ? null : { sourceId: source.id, ref, manifestAgent, useModel };
  const monitor = useMonitor(selection);
  const decisions = useMemo(() => monitor.data?.decisions ?? [], [monitor.data]);
  // Las opciones de faceta las publica el motor para el conjunto completo: no se derivan aquí.
  const facets = useMemo(() => facetOptions(monitor.data?.facets ?? {}), [monitor.data]);
  const sourceFingerprint = monitor.data?.sourceFingerprint ?? null;
  const timeRange = sourceFingerprint === null ? null : (timeWindows[sourceFingerprint] ?? null);
  const shown = useMemo(
    () => filterDecisions(decisions, filters, timeRange),
    [decisions, filters, timeRange],
  );
  const interval = useMemo(() => observedInterval(decisions), [decisions]);

  // Los filtros son estado del operador y sobreviven al cambio de fuente; el baseline descarta en
  // cada pintado los valores que la fuente ya no ofrece (`traffic._filters`) para que una tabla
  // vacía no se explique por un valor que ya no existe. Se descarta solo lo ausente: el resto de la
  // selección sigue valiendo.
  useEffect(() => {
    setFilters((current) => pruneSelection(current, facets));
  }, [facets]);

  // Otro cálculo es otra página: el conjunto filtrado cambia de tamaño y la página que estaba
  // viendo puede no existir. La ventana temporal **no** se toca: vive bajo su huella.
  useEffect(() => {
    setPage(1);
  }, [sourceFingerprint]);

  const pages = pageCount(shown.length);
  const currentPage = clampPage(page, pages);
  const selected = decisions.find((decision) => decision.eventId === selectedEventId) ?? null;

  /**
   * El tutorial pide la fuente de demostración con más de una página antes de señalar el
   * paginador, y elige el primer evento de la página antes de señalar el detalle. Es estado de
   * vista (`?fuente=` y el evento inspeccionado), no una escritura, y la fuente solo se activa si
   * el servidor la publica. Sin ella, la orden no cambia nada y el paso lo declara.
   */
  useEffect(() => {
    function onTourAction(event: Event): void {
      const detail = (event as CustomEvent<TourActionDetail>).detail;
      if (detail.action === 'select-wide-source') {
        if (!published.some((item) => item.id === WIDE_SOURCE_ID)) return;
        const next = new URLSearchParams(searchParams);
        next.set(SOURCE_PARAM, WIDE_SOURCE_ID);
        setSearchParams(next, { replace: true });
        return;
      }
      if (detail.action === 'select-first-event') {
        const first = pageSlice(shown, currentPage)[0];
        if (first !== undefined) setSelectedEventId(first.eventId);
      }
    }
    window.addEventListener(TOUR_ACTION_EVENT, onTourAction);
    return () => window.removeEventListener(TOUR_ACTION_EVENT, onTourAction);
  }, [published, searchParams, setSearchParams, shown, currentPage]);
  const span = interval === null ? null : Math.round(interval[1] - interval[0]);

  const revisionIds = (revisions.data ?? []).map((revision) => revision.id);

  /**
   * Digest vigente de la revisión evaluada, tal como lo publica `GET /revisions`. `head` se
   * resuelve a la revisión marcada como cabeza; una revisión que ya no existe no tiene digest.
   */
  const currentDigest = useMemo(() => {
    const list = revisions.data ?? [];
    const current =
      ref === 'head' ? list.find((item) => item.isHead) : list.find((r) => r.id === ref);
    return current?.digest ?? null;
  }, [ref, revisions.data]);

  /**
   * Vigencia del cálculo que se está pintando.
   *
   * Dos motivos, y los dos se dicen: el resultado llega de otra selección (`isPlaceholderData`) o
   * su digest ya no es el de la revisión. La comparación de digests exige que el listado de
   * revisiones se haya leído **después** del cálculo: con una lectura anterior no se puede afirmar
   * nada —ni que el cálculo es vigente ni que no lo es—, y concluir con ella producía un aviso
   * invertido y permanente cuando la revisión había cambiado entre las dos lecturas.
   */
  const monitorAt = monitor.dataUpdatedAt;
  const revisionsAt = revisions.dataUpdatedAt;
  const revisionsFresh = monitor.data !== undefined && revisionsAt >= monitorAt;
  const placeholderStale =
    monitor.isPlaceholderData && monitor.data !== undefined && monitor.data !== null;
  const revisionStale = revisionsFresh
    ? staleReason(monitor.data ?? null, ref, currentDigest)
    : null;
  const stale = placeholderStale || revisionStale !== null;

  // El listado de revisiones se relee en la misma cadencia que el cálculo: cada vez que MONITOR
  // publica un resultado, la comparación de identidad se hace contra una lectura posterior. Sin
  // esto, un cambio de revisión fuera de la consola se quedaba invisible para siempre.
  const refetchRevisions = revisions.refetch;
  useEffect(() => {
    if (monitorAt === 0) return;
    if (revisionsAt >= monitorAt) return;
    if (revisions.isFetching || revisions.isError) return;
    void refetchRevisions();
  }, [monitorAt, revisionsAt, revisions.isFetching, revisions.isError, refetchRevisions]);

  // Identidad cambiada: el cálculo cacheado deja de valer y se pide de nuevo. La invalidación es
  // explícita (una vez por digest observado) para no entrar en un bucle si el servidor repite el
  // mismo digest. Las dependencias son las identidades de la selección, no el objeto que las
  // transporta: comparar el objeto por referencia dispararía una invalidación por render.
  const staleDigest = revisionStale === null ? null : (monitor.data?.ref?.digest ?? null);
  useEffect(() => {
    if (staleDigest === null) return;
    void queryClient.invalidateQueries({ queryKey: trafficKeys.monitorRoot });
  }, [queryClient, staleDigest]);

  /**
   * Un `stale` del fotograma significa que el cálculo del que salió ya no es el vigente: se relee el
   * listado de revisiones, de ahí sale el digest nuevo, MONITOR se invalida y el `seen` del panel
   * cambia —con él la clave del fotograma—, así que el panel se recalcula contra la revisión nueva
   * en vez de quedarse con el aviso. Lo pide el panel **una vez por error**, no en cada fotograma.
   */
  const recoverFromStale = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: rulesKeys.revisions });
  }, [queryClient]);

  const chips = (
    <>
      <Chip dot="ok">MODO MONITOR</Chip>
      <Chip>{sourceChipLabel(source)}</Chip>
      {monitor.data?.provenance?.kind === 'LAB_DEMO' ? (
        <Chip dot="warn">LAB_DEMO · LABORATORIO</Chip>
      ) : null}
      <Chip dot={execution.data === undefined ? null : executionTone(execution.data.status)}>
        {`CONTEXTO ${execution.data?.status ?? 'SIN CONSULTAR'}`}
      </Chip>
      {stale ? <Chip dot="warn">CÁLCULO ANTERIOR</Chip> : null}
      <Chip>LOOPBACK · SIN PRIVILEGIOS</Chip>
    </>
  );

  function metricCards(): MetricCard[] {
    const result = monitor.data;
    const block = result?.actions.BLOCK ?? 0;
    const allow = result?.actions.ALLOW ?? 0;
    const review = result?.actions.REVIEW ?? 0;
    const alert = result?.actions.ALERT ?? 0;
    return [
      {
        label: 'FLUJOS OBSERVADOS',
        icon: 'activity',
        value: `${result?.revisions.events ?? 0}`,
        trend: `${shown.length} filtrados`,
        note:
          span === null
            ? 'flujos completados · sin timestamps'
            : `flujos completados · ${span} s de capturas`,
      },
      {
        label: 'DECISIONES BLOCK',
        icon: 'ban',
        value: `${block}`,
        trend: `${allow} ALLOW`,
        note: 'decisión de política, no bloqueo efectivo',
      },
      {
        label: 'REVIEW / ALERT',
        icon: 'alert',
        value: `${review} / ${alert}`,
        trend: `revisión ${revisionLabel(result?.revisions.revision ?? null)}`,
        note: 'requieren atención del operador',
      },
    ];
  }

  /**
   * Qué se dice cuando todavía no hay resultado: nada de tablas vacías sin motivo, y con el código
   * estable del contrato a la vista para que el fallo se pueda citar tal cual.
   */
  function eventsError(): { message: string; code?: string } | null {
    if (sources.isError) {
      return { message: messageOf(sources.error), code: codeOf(sources.error) };
    }
    if (monitor.isError) return { message: messageOf(monitor.error), code: codeOf(monitor.error) };
    return null;
  }

  /** Identidad del cálculo que el operador está viendo, para las lecturas derivadas. */
  const seen: SeenIdentity | null =
    monitor.data === null || monitor.data === undefined
      ? null
      : {
          sourceFingerprint: monitor.data.sourceFingerprint,
          refDigest: monitor.data.ref?.digest ?? null,
        };

  const loading = sources.isPending || (source !== null && monitor.isPending);

  return (
    <PageFrame view="Tráfico" chips={chips} chipsTourId="topbar-chips">
      <PageHero
        eyebrow="Observación del perímetro"
        title="Tráfico observado"
        subtitle="Flujos completados de la fuente elegida, evaluados por el motor de políticas sobre una revisión guardada. Decisión ≠ regla instalada ≠ conexión bloqueada."
        actions={
          <Button
            icon="refresh"
            testId="reload"
            onClick={() => {
              // Recargar la fuente relee todo lo que identifica el cálculo, incluido el listado de
              // revisiones contra el que se comprueba su vigencia.
              void queryClient.invalidateQueries({ queryKey: trafficKeys.sources });
              void queryClient.invalidateQueries({ queryKey: trafficKeys.monitorRoot });
              void queryClient.invalidateQueries({ queryKey: rulesKeys.revisions });
              void execution.refetch();
            }}
          >
            Recargar fuente
          </Button>
        }
      />
      {monitor.data === null || monitor.data === undefined ? null : (
        <MetricsStrip cards={metricCards()} />
      )}
      {stale ? (
        <Callout tone="warn" role="status" title="Cálculo anterior, no vigente">
          <span data-testid="monitor-stale" data-code="stale_result">
            {placeholderStale
              ? 'El resultado que se ve corresponde a la selección anterior mientras llega el de la selección actual. No se presenta como vigente.'
              : revisionStale}
          </span>
        </Callout>
      ) : null}
      {sources.isError ? (
        <ErrorState
          title="No se pudo leer la lista de fuentes"
          detail={messageOf(sources.error)}
          code={codeOf(sources.error)}
        />
      ) : null}
      {monitor.isError ? (
        <ErrorState
          title="No se pudo evaluar la fuente"
          detail={messageOf(monitor.error)}
          code={codeOf(monitor.error)}
        />
      ) : null}
      <div className={styles.grid}>
        <div className={styles.column}>
          <EventsPanel
            total={decisions.length}
            shown={shown}
            facets={facets}
            filters={filters}
            onFilter={(key: FilterKey, values) => {
              setFilters({ ...filters, [key]: values });
              setPage(1);
            }}
            interval={interval}
            timeRange={timeRange}
            onTimeRange={(range) => {
              if (sourceFingerprint !== null) {
                setTimeWindows((current) => {
                  const next = { ...current };
                  if (range === null) delete next[sourceFingerprint];
                  else next[sourceFingerprint] = range;
                  return next;
                });
              }
              setPage(1);
            }}
            page={currentPage}
            pages={pages}
            onPage={(next) => {
              setPage(next);
              setSelectedEventId(null);
            }}
            selectedEventId={selectedEventId}
            onSelectEvent={setSelectedEventId}
            loading={loading}
            noSource={source === null}
            failure={eventsError()}
          />
        </div>
        <div className={styles.column}>
          <SourcePanel
            sources={published}
            selected={source}
            onSelectSource={selectSource}
            selectionIssue={selectionIssue}
            revisions={revisionIds}
            ref={ref}
            onSelectRef={setRef}
            manifestAgent={manifestAgent}
            onManifestAgent={setManifestAgent}
            useModel={useModel}
            onUseModel={setUseModel}
            interval={interval === null ? null : `${when(interval[0])} → ${when(interval[1])}`}
            monitor={monitor.data ?? null}
            failure={eventsError()}
            onUpload={upload.upload}
            uploading={upload.uploading}
            uploadNotice={upload.notice}
          />
          {monitor.data === undefined ? (
            sources.isPending ? null : (
              <EmptyState
                title="Sin resultado de MONITOR"
                detail="Elige una fuente de tráfico y una revisión guardada para evaluar."
              />
            )
          ) : (
            <SummaryPanel monitor={monitor.data} shown={shown.length} />
          )}
        </div>
      </div>
      {/* Igual que el baseline: el detalle, el replay y el contexto ocupan la vista completa,
          no la columna de eventos. */}
      {selected === null ? null : (
        <DetailPanel decision={selected} selection={selection} seen={seen} />
      )}
      {source === null || decisions.length === 0 ? null : (
        <ReplayPanel
          sourceLabel={source.label}
          selection={selection}
          total={decisions.length}
          seen={seen}
          onStale={recoverFromStale}
        />
      )}
      {execution.data === undefined ? (
        <LoadingState label="Consultando el contexto de ejecución…" />
      ) : (
        <ExecutionPanel execution={execution.data} />
      )}
      <SystemPanel />
      <PageFooter
        left="AIGate · AI-aware Network Security Gateway"
        right={`Fuente ${source?.label ?? '—'}`}
      />
    </PageFrame>
  );
}

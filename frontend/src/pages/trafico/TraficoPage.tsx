import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { ApiError } from '../../api/errors';
import { categoryCounts, uploadSource } from '../../api/traffic';
import { Button } from '../../components/ui/Button/Button';
import { Chip } from '../../components/ui/Chip/Chip';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnsupportedState,
} from '../../components/ui/States/States';
import { MetricsStrip, type MetricCard } from '../../components/shell/MetricsStrip/MetricsStrip';
import { PageFooter } from '../../components/shell/PageFooter/PageFooter';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';
import { PageHero } from '../../components/shell/PageHero/PageHero';
import { useExecutionContext } from '../../hooks/useSystem';
import { useRevisions } from '../../hooks/useRules';
import { trafficKeys, useMonitor, useSources } from '../../hooks/useTraffic';
import { executionTone, revisionLabel } from '../../presentation/execution';
import { pickSource, sourceChipLabel } from '../../presentation/source';
import {
  facetOptions,
  filterDecisions,
  observedInterval,
  type FacetSelection,
  type FilterKey,
  NO_FILTERS,
  PAGE_SIZE,
  when,
} from '../../presentation/traffic';
import { codeOf, messageOf } from '../../presentation/errorText';
import { DetailPanel } from './DetailPanel';
import { EventsPanel } from './EventsPanel';
import { ExecutionPanel } from './ExecutionPanel';
import { ReplayPanel } from './ReplayPanel';
import { SourcePanel } from './SourcePanel';
import { SummaryPanel } from './SummaryPanel';
import styles from './TraficoPage.module.css';

/**
 * Vista **Tráfico** (`traffic.render`).
 *
 * La superficie del baseline con datos reales del motor: chips de cabecera, hero, tira de
 * métricas, panel de eventos con sus filtros por faceta, tabla de 12 columnas con paginación de
 * 25 en 25, inspector y detalle del evento, replay histórico y contexto de ejecución. MONITOR no
 * instala nada: cada decisión es una decisión de política, no un bloqueo efectivo, y la vista lo
 * repite donde el baseline lo repite.
 */
export function TraficoPage() {
  const queryClient = useQueryClient();
  const sources = useSources();
  const revisions = useRevisions();
  const execution = useExecutionContext();

  const [sourceId, setSourceId] = useState<string | null>(null);
  const [ref, setRef] = useState('head');
  const [manifestAgent, setManifestAgent] = useState(true);
  const [filters, setFilters] = useState<FacetSelection>(NO_FILTERS);
  const [timeRange, setTimeRange] = useState<readonly [number, number] | null>(null);
  const [page, setPage] = useState(1);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const source = useMemo(() => {
    const published = sources.data ?? [];
    return published.find((item) => item.id === sourceId) ?? pickSource(published);
  }, [sources.data, sourceId]);

  // La fuente elegida por defecto se fija una vez publicada la lista; cambiar de fuente no
  // reinicia el resto del estado del operador.
  useEffect(() => {
    if (source !== null && sourceId === null) setSourceId(source.id);
  }, [source, sourceId]);

  const selection =
    source === null ? null : { sourceId: source.id, ref, manifestAgent, useModel: false };
  const monitor = useMonitor(selection);
  const decisions = useMemo(() => monitor.data?.decisions ?? [], [monitor.data]);
  const facets = useMemo(() => facetOptions(decisions), [decisions]);
  const shown = useMemo(
    () => filterDecisions(decisions, filters, timeRange),
    [decisions, filters, timeRange],
  );
  const interval = useMemo(() => observedInterval(decisions), [decisions]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(page, 1), pages);
  const selected = decisions.find((decision) => decision.eventId === selectedEventId) ?? null;
  const categories = useMemo(() => categoryCounts(decisions), [decisions]);
  const span = interval === null ? null : Math.round(interval[1] - interval[0]);

  const upload = useMutation({
    mutationFn: uploadSource,
    onSuccess: (created) => {
      setSourceId(created.id);
      void queryClient.invalidateQueries({ queryKey: trafficKeys.sources });
    },
  });

  const revisionIds = (revisions.data ?? []).map((revision) => revision.id);

  const chips = (
    <>
      <Chip dot="ok">MODO MONITOR</Chip>
      <Chip>{sourceChipLabel(source)}</Chip>
      {monitor.data?.provenanceKind === 'LAB_DEMO' ? (
        <Chip dot="warn">LAB_DEMO · LABORATORIO</Chip>
      ) : null}
      <Chip dot={execution.data === undefined ? null : executionTone(execution.data.status)}>
        {`CONTEXTO ${execution.data?.status ?? 'SIN CONSULTAR'}`}
      </Chip>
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
        note: span === null ? 'flujos completados' : `flujos completados · ${span} s de capturas`,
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

  /** Qué se dice cuando todavía no hay resultado: nada de tablas vacías sin motivo. */
  function eventsError(): string | null {
    if (sources.isError) return messageOf(sources.error);
    if (monitor.isError) return messageOf(monitor.error);
    return null;
  }

  const loading = sources.isPending || (source !== null && monitor.isPending);

  return (
    <PageFrame view="Tráfico" chips={chips}>
      <PageHero
        eyebrow="Observación del perímetro"
        title="Tráfico observado"
        subtitle="Flujos completados de la fuente elegida, evaluados por el motor E6 sobre una revisión guardada. Decisión ≠ regla instalada ≠ conexión bloqueada."
        actions={
          <Button
            icon="refresh"
            testId="reload"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: trafficKeys.sources });
              void queryClient.invalidateQueries({
                queryKey: trafficKeys.monitor(selection),
              });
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
              setTimeRange(range);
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
            error={eventsError()}
          />
          {selected === null ? null : (
            <DetailPanel
              decision={selected}
              session={
                monitor.data?.sessionLabel === null || monitor.data === undefined
                  ? null
                  : { label: monitor.data.sessionLabel }
              }
            />
          )}
          {source === null || decisions.length === 0 ? null : (
            <ReplayPanel
              sourceLabel={source.label}
              sourceFingerprint={monitor.data?.sourceFingerprint ?? null}
              decisions={decisions}
            />
          )}
          {execution.data === undefined ? (
            <LoadingState label="Consultando el contexto de ejecución…" />
          ) : (
            <ExecutionPanel execution={execution.data} />
          )}
          {monitor.data?.revisions.effectiveState === 'not_applied' ? (
            <UnsupportedState
              title="Aplicación al namespace"
              detail="MONITOR no cambia el firewall: la revisión efectiva se consulta y se aplica desde Reglas → Aplicación."
            />
          ) : null}
        </div>
        <div className={styles.column}>
          <SourcePanel
            sources={sources.data ?? []}
            selected={source}
            onSelectSource={setSourceId}
            revisions={revisionIds}
            ref={ref}
            onSelectRef={setRef}
            manifestAgent={manifestAgent}
            onManifestAgent={setManifestAgent}
            interval={interval === null ? null : `${when(interval[0])} → ${when(interval[1])}`}
            monitor={monitor.data ?? null}
            error={eventsError()}
            onUpload={(file) => upload.mutate(file)}
            uploading={upload.isPending}
            uploadError={
              upload.error instanceof ApiError
                ? upload.error.message
                : upload.error === null
                  ? null
                  : 'La carga falló.'
            }
          />
          {monitor.data === undefined ? (
            sources.isPending ? null : (
              <EmptyState
                title="Sin resultado de MONITOR"
                detail="Elige una fuente de tráfico y una revisión guardada para evaluar."
              />
            )
          ) : (
            <SummaryPanel monitor={monitor.data} shown={shown.length} categories={categories} />
          )}
        </div>
      </div>
      <PageFooter
        left="AIGate · AI-aware Network Security Gateway"
        right={`Fuente ${source?.label ?? '—'}`}
      />
    </PageFrame>
  );
}

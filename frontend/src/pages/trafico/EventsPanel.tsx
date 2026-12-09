import type { ReactNode } from 'react';

import type { Decision } from '../../api/decisions';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { MultiSelect } from '../../components/ui/Form/MultiSelect';
import { RangeSlider } from '../../components/ui/Form/RangeSlider';
import { Select } from '../../components/ui/Form/Select';
import { Pagination } from '../../components/ui/Pagination/Pagination';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState, ErrorState } from '../../components/ui/States/States';
import { TableFoot } from '../../components/ui/TableFoot/TableFoot';
import {
  actionTone,
  COLUMNS,
  FILTER_KEYS,
  FILTER_LABELS,
  observedName,
  mlScore,
  PAGE_SIZE,
  type FacetSelection,
  type FilterKey,
  when,
} from '../../presentation/traffic';
import { revisionLabel } from '../../presentation/execution';
import styles from './TraficoPage.module.css';

export interface EventsPanelProps {
  /** Eventos del conjunto completo (el total del pie). */
  readonly total: number;
  /** Eventos que pasan los filtros, ya paginados por el dueño del estado. */
  readonly shown: readonly Decision[];
  readonly facets: Readonly<Record<FilterKey, readonly string[]>>;
  readonly filters: FacetSelection;
  readonly onFilter: (key: FilterKey, values: readonly string[]) => void;
  /** Intervalo observado de la fuente en segundos (`[inicio, fin]`). */
  readonly interval: readonly [number, number] | null;
  readonly timeRange: readonly [number, number] | null;
  readonly onTimeRange: (range: readonly [number, number] | null) => void;
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
  readonly selectedEventId: string | null;
  readonly onSelectEvent: (eventId: string | null) => void;
  readonly loading: boolean;
  /** No hay ninguna fuente publicada: el panel lo dice, no inventa una tabla vacía. */
  readonly noSource: boolean;
  /** Fallo de la lectura de la fuente o del cálculo, con el código estable del contrato. */
  readonly failure: { readonly message: string; readonly code?: string } | null;
}

/** Celda de extremo del flujo: host y puerto en dos líneas (`traffic._endpoint`). */
function endpointCell(host: string | null, port: number | null): ReactNode {
  if (host === null) return <Absent />;
  return (
    <>
      {host}
      {port === null ? null : <div className={styles.sub}>{`:${port}`}</div>}
    </>
  );
}

/** Las 12 celdas de una decisión, en el orden de `COLUMNS` (`traffic._row`). */
function decisionRowCells(decision: Decision): ReactNode[] {
  const name = observedName(decision);
  const score = mlScore(decision);
  const provenanceTone =
    decision.scope.provenance === 'historical'
      ? 'info'
      : decision.scope.provenance === 'external'
        ? 'allow'
        : 'warn';
  return rowCells(
    when(decision.ts),
    endpointCell(decision.flow.origHost, decision.flow.origPort),
    endpointCell(decision.flow.respHost, decision.flow.respPort),
    decision.flow.proto ?? <Absent />,
    <Badge tone={actionTone(decision.action)}>{decision.action}</Badge>,
    decision.ruleId ?? 'por defecto',
    <>
      {decision.scope.agent ?? <Absent />}
      <div className={styles.sub}>
        <Badge tone={provenanceTone} dot={false}>
          {decision.scope.provenance}
        </Badge>
      </div>
    </>,
    name.conflict ? (
      <Badge tone="warn" dot={false} title="nombres discrepantes: dominio desconocido">
        {name.text ?? 'SNI≠Host'}
      </Badge>
    ) : name.text === null ? (
      <Absent />
    ) : (
      name.text
    ),
    decision.observed.category ?? 'sin evidencia',
    score.absent ? <Absent text={score.text} /> : score.text,
    decision.flow.direction ?? <Absent />,
    revisionLabel(decision.revision),
  );
}

/**
 * Panel «Conexiones analizadas» (`traffic.render`, columna izquierda).
 *
 * Filtros por faceta (Y entre dimensiones, O dentro de una), intervalo de tiempo, tabla de 12
 * columnas con `PAGE_SIZE` = 25 por página, pie con «N de M» y paginador, e inspector del evento.
 * Ninguna fila se pinta si no viene del motor: los estados vacíos se declaran.
 */
export function EventsPanel({
  total,
  shown,
  facets,
  filters,
  onFilter,
  interval,
  timeRange,
  onTimeRange,
  page,
  pages,
  onPage,
  selectedEventId,
  onSelectEvent,
  loading,
  noSource,
  failure,
}: EventsPanelProps) {
  const start = (page - 1) * PAGE_SIZE;
  const rows = shown.slice(start, start + PAGE_SIZE);
  const ids = rows.map((decision) => decision.eventId);
  const selectedIndex = selectedEventId === null ? null : ids.indexOf(selectedEventId);
  const span = interval === null ? 0 : Math.round(interval[1] - interval[0]);
  const timeActive = timeRange !== null;

  return (
    <Panel
      title="Conexiones analizadas"
      subtitle="Unidad: eventos = flujos completados · totales del conjunto completo y filtrado"
      variant="events"
      testId="panel-traffic"
      tourId="events-panel"
    >
      {failure !== null ? (
        <ErrorState
          title="No se pudo evaluar el tráfico"
          detail={failure.message}
          code={failure.code}
        />
      ) : null}
      {failure !== null ? null : loading ? (
        <EmptyState title="Evaluando la fuente elegida…" />
      ) : noSource ? (
        <EmptyState title="Elige una fuente de tráfico." />
      ) : total === 0 ? (
        <EmptyState title="La fuente no contiene eventos." />
      ) : (
        <>
          <div className={styles.filters} data-tour-id="events-filters">
            {FILTER_KEYS.map((key) => (
              <MultiSelect
                key={key}
                label={FILTER_LABELS[key]}
                testId={`filter-${key}`}
                options={facets[key]}
                values={filters[key]}
                onChange={(values) => onFilter(key, values)}
              />
            ))}
          </div>
          {interval !== null && interval[1] > interval[0] ? (
            <div className={styles.timeFilter} data-tour-id="events-time-filter">
              <RangeSlider
                label="Intervalo (segundos desde el primer flujo)"
                min={0}
                max={span}
                value={
                  timeRange === null
                    ? [0, span]
                    : [timeRange[0] - interval[0], timeRange[1] - interval[0]]
                }
                onChange={(value) =>
                  onTimeRange(
                    value[0] === 0 && value[1] === span
                      ? null
                      : [interval[0] + value[0], interval[0] + value[1]],
                  )
                }
                marks={['0.00', `${span.toFixed(2)}${timeActive ? ' · filtrado' : ''}`]}
              />
            </div>
          ) : null}
          {shown.length === 0 ? (
            <EmptyState title="Ningún evento coincide con los filtros." />
          ) : (
            <>
              <DataTable
                testId="events-table"
                tourId="events-table"
                label="Eventos y decisiones"
                columns={COLUMNS}
                rows={rows.map(decisionRowCells)}
                selectedIndex={selectedIndex === -1 ? null : selectedIndex}
              />
              <TableFoot
                left={`${shown.length} de ${total} eventos (filtrados / total)`}
                right={`Página ${page} de ${pages}`}
              />
              <div
                className={pages > 1 ? styles.inspector : styles.inspectorWide}
                data-tour-id="events-inspector"
              >
                {pages > 1 ? (
                  <Pagination
                    page={page}
                    pages={pages}
                    onChange={onPage}
                    tourId="events-pagination"
                  />
                ) : null}
                <Select
                  label="Inspeccionar evento"
                  testId="detail-event"
                  value={selectedEventId ?? ''}
                  onChange={(value) => onSelectEvent(value === '' ? null : value)}
                  options={[
                    { value: '', label: '— ninguno —' },
                    ...rows.map((decision) => ({
                      value: decision.eventId,
                      label: `${when(decision.ts)} · ${decision.flow.respHost ?? 'sin dato'}:${
                        decision.flow.respPort ?? 'sin dato'
                      } · ${decision.action}`,
                    })),
                  ]}
                />
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

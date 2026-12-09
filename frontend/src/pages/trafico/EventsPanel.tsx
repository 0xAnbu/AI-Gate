import type { Decision } from '../../api/decisions';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { MultiSelect } from '../../components/ui/Form/MultiSelect';
import { RangeSlider } from '../../components/ui/Form/RangeSlider';
import { Select } from '../../components/ui/Form/Select';
import { Pagination } from '../../components/ui/Pagination/Pagination';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState, ErrorState } from '../../components/ui/States/States';
import { TableFoot } from '../../components/ui/TableFoot/TableFoot';
import {
  COLUMNS,
  FILTER_KEYS,
  FILTER_LABELS,
  pageSlice,
  TIME_STEP,
  type FacetSelection,
  type FilterKey,
  when,
} from '../../presentation/traffic';
import { decisionRowCells } from './decisionRow';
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
  const rows = pageSlice(shown, page);
  const ids = rows.map((decision) => decision.eventId);
  const selectedIndex = selectedEventId === null ? null : ids.indexOf(selectedEventId);
  // El control recorre el intervalo **real** de la fuente, sin cuantizar a segundos: el baseline
  // usa un `st.slider` flotante sobre `[0, duración]` y una fuente de menos de un segundo tiene que
  // poder recortarse igual.
  const span = interval === null ? 0 : interval[1] - interval[0];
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
                step={TIME_STEP}
                value={
                  timeRange === null
                    ? [0, span]
                    : [timeRange[0] - interval[0], timeRange[1] - interval[0]]
                }
                onChange={(value) =>
                  onTimeRange(
                    // El intervalo completo es «sin filtro»: es el valor inicial del baseline, y una
                    // ventana que lo cubre entera no restringe nada (mismo conjunto, sin descartar
                    // los eventos sin `ts`, que es lo que sí hace un intervalo). El extremo se
                    // compara con la resolución del propio control (medio paso): el máximo real de
                    // la fuente no siempre cae en la rejilla del `step`.
                    value[0] <= TIME_STEP / 2 && span - value[1] <= TIME_STEP / 2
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

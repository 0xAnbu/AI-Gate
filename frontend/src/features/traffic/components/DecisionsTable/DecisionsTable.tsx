import { Badge, type BadgeTone } from '../../../../components/ui/Badge/Badge';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Table, type TableColumn } from '../../../../components/ui/Table/Table';
import type { ErrorDescription } from '../../../../api/errors';
import { cx } from '../../../../lib/cx';
import type { TrafficDecision } from '../../types';
import styles from './DecisionsTable.module.css';

export interface DecisionsTableProps {
  decisions: TrafficDecision[];
  selectedEventId: string | null;
  onSelect: (eventId: string) => void;
  loading: boolean;
  error: ErrorDescription | null;
  onRetry: () => void;
  /** Sin monitorización no hay decisiones que enseñar (ni vacío ni error). */
  available: boolean;
  className?: string;
}

const ACTION_TONES: Record<string, BadgeTone> = {
  ALLOW: 'allow',
  BLOCK: 'block',
  ALERT: 'alert',
  REVIEW: 'review',
  INFO: 'info',
};

function toneOf(action: string): BadgeTone {
  return ACTION_TONES[action.toUpperCase()] ?? 'neutral';
}

const COLUMNS: TableColumn<TrafficDecision>[] = [
  {
    key: 'event',
    header: 'Evento',
    render: (decision) => (
      <span className={styles.event}>
        <code className={styles.eventId}>{decision.eventId}</code>
        <span className={styles.eventMeta}>
          {decision.endpoint} · {decision.protocol} · {decision.direction}
        </span>
      </span>
    ),
  },
  {
    key: 'category',
    header: 'Categoría',
    render: (decision) => <span>{decision.category}</span>,
  },
  {
    key: 'action',
    header: 'Acción',
    render: (decision) => (
      <Badge tone={toneOf(decision.action)} icon="shield">
        {decision.action}
      </Badge>
    ),
  },
  {
    key: 'scope',
    header: 'Procedencia',
    render: (decision) => (
      <span className={styles.scope}>
        <span>{decision.scopeAgent ?? 'sin agente'}</span>
        <span className={styles.muted}>{decision.scopeProvenance}</span>
      </span>
    ),
  },
  {
    key: 'reason',
    header: 'Motivos',
    render: (decision) =>
      decision.reason ? (
        <span className={styles.reason}>{decision.reason}</span>
      ) : (
        <span className={styles.muted}>el backend no declaró motivo</span>
      ),
  },
];

/**
 * Decisiones del motor en la tabla del kit.
 *
 * Las filas llegan ya resueltas por el backend, en el orden en que las publicó:
 * la tabla no filtra, no ordena y no agrega. Cada fila es seleccionable con
 * ratón y teclado (Enter o espacio) y la selección alimenta el detalle.
 */
export function DecisionsTable({
  decisions,
  selectedEventId,
  onSelect,
  loading,
  error,
  onRetry,
  available,
  className,
}: DecisionsTableProps) {
  if (loading) {
    return <Loading label="Esperando las decisiones del motor" />;
  }
  if (error) {
    return (
      <ErrorMessage title="No se pudieron obtener las decisiones" error={error} onRetry={onRetry} />
    );
  }
  return (
    <Table
      className={cx(styles.table, className)}
      columns={COLUMNS}
      rows={available ? decisions : []}
      rowKey={(decision) => decision.eventId}
      selectedKey={selectedEventId ?? undefined}
      onRowSelect={(decision) => onSelect(decision.eventId)}
      caption="Decisiones del motor por evento; selecciona una fila para ver su detalle y sus evidencias"
      empty={
        available
          ? 'La monitorización no devolvió ninguna decisión. Es tráfico ausente, no un error.'
          : 'Selecciona una fuente y pulsa «Monitorizar» para ver decisiones.'
      }
    />
  );
}

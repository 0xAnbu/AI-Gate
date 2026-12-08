import { Badge } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Table, type TableColumn } from '../../../../components/ui/Table/Table';
import { cx } from '../../../../lib/cx';
import type { ErrorDescription } from '../../../../api/errors';
import { formatInstant } from '../../../../lib/format';
import { presentOperationState } from '../../present';
import type { JournalView, OperationSummary } from '../../types';
import styles from './OperationsJournal.module.css';

export interface OperationsJournalProps {
  journal: JournalView | null;
  loading: boolean;
  error: ErrorDescription | null;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (operation: OperationSummary) => void;
  /** Resolución explícita de una operación sin resolver (nunca reenvía). */
  onResolve: (operationId: string) => void;
  /** Identificador en curso de resolución; el resto de acciones queda inerte. */
  resolvingId: string | null;
  resolveError: ErrorDescription | null;
  className?: string;
}

const COLUMNS: TableColumn<OperationSummary>[] = [
  {
    key: 'id',
    header: 'Operación',
    render: (operation) => <code className={styles.id}>{operation.id}</code>,
  },
  {
    key: 'kind',
    header: 'Tipo',
    render: (operation) => <span className={styles.kind}>{operation.kind}</span>,
  },
  {
    key: 'state',
    header: 'Desenlace registrado',
    render: (operation) => {
      const presentation = presentOperationState(operation.state);
      return (
        <Badge tone={presentation.tone} icon={presentation.icon}>
          {operation.label}
        </Badge>
      );
    },
  },
  {
    key: 'created',
    header: 'Registrada',
    render: (operation) => (
      <span className={styles.date}>
        {operation.createdAt ? formatInstant(operation.createdAt) : 'sin fecha'}
      </span>
    ),
  },
  {
    key: 'attempts',
    header: 'Intentos',
    align: 'right',
    render: (operation) => <span className={styles.attempts}>{operation.attempts}</span>,
  },
];

/**
 * Journal de operaciones: la fuente de verdad de lo que ya se pidió al helper.
 *
 * Recargar la página no lo oculta: se relee siempre al montar. Las operaciones
 * sin resolver aparecen primero, con su acción de resolución explícita; el
 * estado de seguridad se pinta tal como quedó registrado, incluida la marca de
 * «respuesta reproducida» cuando el helper la devolvió de su historial.
 */
export function OperationsJournal({
  journal,
  loading,
  error,
  onRetry,
  selectedId,
  onSelect,
  onResolve,
  resolvingId,
  resolveError,
  className,
}: OperationsJournalProps) {
  if (loading) {
    return <Loading label="Leyendo el journal de operaciones" detail="/api/v1/operations" />;
  }

  if (error) {
    return (
      <ErrorMessage
        title="No se pudo leer el journal de operaciones"
        error={error}
        onRetry={onRetry}
        retryLabel="Volver a leer el journal"
      />
    );
  }

  const unresolved = journal?.unresolved ?? [];

  return (
    <div className={cx(styles.journal, className)}>
      {unresolved.length > 0 ? (
        <section className={styles.pending} aria-label="Operaciones sin resolver">
          <h3 className={styles.pendingTitle}>
            {unresolved.length === 1
              ? 'Una operación sigue sin resolver'
              : `${unresolved.length} operaciones siguen sin resolver`}
          </h3>
          <p className={styles.pendingText}>
            Un resultado desconocido no se reenvía: se resuelve aquí, registrando lo observado.
          </p>
          <ul className={styles.pendingList}>
            {unresolved.map((operation) => {
              const presentation = presentOperationState(operation.state);
              const resolving = resolvingId === operation.id;
              return (
                <li key={operation.id} className={styles.pendingItem}>
                  <div className={styles.pendingMeta}>
                    <code className={styles.id}>{operation.id}</code>
                    <span className={styles.kind}>{operation.kind}</span>
                    <Badge tone={presentation.tone} icon={presentation.icon}>
                      {operation.label}
                    </Badge>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="check"
                    loading={resolving}
                    disabled={resolvingId !== null && !resolving}
                    onClick={() => onResolve(operation.id)}
                    aria-label={`Resolver operación ${operation.id}`}
                  >
                    Resolver
                  </Button>
                </li>
              );
            })}
          </ul>
          {resolveError ? (
            <ErrorMessage title="No se pudo resolver la operación" error={resolveError} />
          ) : null}
        </section>
      ) : null}

      {journal && journal.operations.length === 0 ? (
        <EmptyState
          icon="log"
          title="El journal no registra operaciones"
          description="Todavía no se ha preparado ni confirmado ninguna operación de red."
        />
      ) : (
        <Table
          columns={COLUMNS}
          rows={journal?.operations ?? []}
          rowKey={(operation) => operation.id}
          selectedKey={selectedId ?? undefined}
          onRowSelect={onSelect}
          caption="Historial de operaciones registradas, con su desenlace"
          empty="El journal no registra operaciones."
        />
      )}
    </div>
  );
}

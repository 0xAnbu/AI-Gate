import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge } from '../../../../components/ui/Badge/Badge';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { cx } from '../../../../lib/cx';
import { formatInstant } from '../../../../lib/format';
import { presentOperationState } from '../../present';
import type { OperationSummary } from '../../types';
import styles from './OperationDetail.module.css';

export interface OperationDetailProps {
  operation: OperationSummary | null;
  className?: string;
}

/**
 * Detalle de una operación del journal.
 *
 * Todos los campos vienen del registro del backend: identificador de petición,
 * identificador del helper, intentos y desenlace. La marca «histórica» indica
 * que la respuesta es una reproducción del helper, no el estado actual.
 */
export function OperationDetail({ operation, className }: OperationDetailProps) {
  if (!operation) {
    return (
      <EmptyState
        icon="log"
        title="Ninguna operación seleccionada"
        description="Elige una fila del journal para ver su petición, sus intentos y su desenlace registrado."
      />
    );
  }

  const presentation = presentOperationState(operation.state);

  return (
    <div className={cx(styles.detail, className)}>
      <dl className={styles.kv}>
        <dt>operación</dt>
        <dd>
          <code>{operation.id}</code>
        </dd>
        <dt>tipo</dt>
        <dd>{operation.kind}</dd>
        <dt>desenlace</dt>
        <dd>
          <Badge tone={presentation.tone} icon={presentation.icon}>
            {operation.label}
          </Badge>
        </dd>
        <dt>registrada</dt>
        <dd>{operation.createdAt ? formatInstant(operation.createdAt) : 'sin fecha'}</dd>
        <dt>petición</dt>
        <dd>
          <code>{operation.requestId || 'sin identificador'}</code>
        </dd>
        <dt>operación del helper</dt>
        <dd>
          {operation.helperOpId ? <code>{operation.helperOpId}</code> : 'sin respuesta del helper'}
        </dd>
        <dt>revisión</dt>
        <dd>{operation.revision ? <code>{operation.revision}</code> : 'sin revisión asociada'}</dd>
        <dt>intentos</dt>
        <dd>{operation.attempts}</dd>
        <dt>resuelta</dt>
        <dd>{operation.resolved ? 'sí, con desenlace registrado' : 'no'}</dd>
      </dl>

      {operation.historical ? (
        <Alert tone="info" title="Respuesta reproducida del historial del helper">
          Esta respuesta es la que el helper registró entonces; no describe el estado actual del
          filtro.
        </Alert>
      ) : null}

      {operation.error ? (
        <Alert tone="error" title="Error registrado en la operación">
          {operation.error}
        </Alert>
      ) : null}
    </div>
  );
}

import { Card } from '../../components/ui/Card/Card';
import type { ErrorDescription } from '../../api/errors';
import { cx } from '../../lib/cx';
import { OperationDetail } from '../enforcement/components/OperationDetail/OperationDetail';
import { OperationsJournal } from '../enforcement/components/OperationsJournal/OperationsJournal';
import type { JournalView, OperationSummary } from '../enforcement/types';
import { EvidenceList } from '../verification/components/EvidenceList/EvidenceList';
import type { EvidenceCollection } from '../verification/types';
import styles from './HistoryView.module.css';

export interface HistoryViewProps {
  journal: JournalView | null;
  journalLoading: boolean;
  journalError: ErrorDescription | null;
  onRetryJournal: () => void;
  selectedId: string | null;
  onSelect: (operation: OperationSummary) => void;
  onResolve: (operationId: string) => void;
  resolvingId: string | null;
  resolveError: ErrorDescription | null;
  /** Operación seleccionada en el journal, ya resuelta por el contrato. */
  detail: OperationSummary | null;
  evidence: EvidenceCollection | null;
  evidenceLoading: boolean;
  evidenceError: ErrorDescription | null;
  onRetryEvidence: () => void;
  className?: string;
}

/**
 * Historial de la consola: operaciones registradas y evidencias de verificación.
 *
 * Compone las vistas de enforcement y verificación sin decidir nada por su
 * cuenta. El journal es la fuente de las operaciones (recargar la página no
 * oculta una operación en curso) y la vigencia de cada evidencia la declara el
 * backend.
 */
export function HistoryView({
  journal,
  journalLoading,
  journalError,
  onRetryJournal,
  selectedId,
  onSelect,
  onResolve,
  resolvingId,
  resolveError,
  detail,
  evidence,
  evidenceLoading,
  evidenceError,
  onRetryEvidence,
  className,
}: HistoryViewProps) {
  return (
    <div className={cx(styles.history, className)}>
      <Card
        title="Operaciones registradas"
        subtitle="GET /api/v1/operations · la fuente de lo que ya se pidió al helper"
        tools={
          journal ? (
            <span className={styles.counts}>
              {journal.operations.length} registradas · {journal.unresolved.length} sin resolver
            </span>
          ) : undefined
        }
      >
        <OperationsJournal
          journal={journal}
          loading={journalLoading}
          error={journalError}
          onRetry={onRetryJournal}
          selectedId={selectedId}
          onSelect={onSelect}
          onResolve={onResolve}
          resolvingId={resolvingId}
          resolveError={resolveError}
        />
      </Card>

      <Card title="Detalle de la operación" subtitle="Petición, intentos y desenlace registrado">
        <OperationDetail operation={detail} />
      </Card>

      <Card
        title="Evidencias de verificación"
        subtitle="GET /api/v1/verification/evidence · vigencia declarada por el backend"
      >
        <EvidenceList
          collection={evidence}
          loading={evidenceLoading}
          error={evidenceError}
          onRetry={onRetryEvidence}
        />
      </Card>
    </div>
  );
}

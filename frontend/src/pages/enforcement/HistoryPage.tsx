import { useState } from 'react';

import { describeError } from '../../api/errors';
import {
  useJournal,
  useOperation,
  useResolveOperation,
} from '../../features/enforcement/hooks/useEnforcement';
import { HistoryView } from '../../features/history/HistoryView';
import { useEvidence } from '../../features/verification/hooks/useVerification';
import { PageShell } from './PageShell';

/**
 * Vista de historial: operaciones registradas y evidencias de verificación.
 *
 * Se relee al montar porque el journal es la fuente de lo que ya se pidió: una
 * operación en curso no puede quedar oculta por recargar la página.
 */
export function HistoryPage() {
  const journal = useJournal();
  const evidence = useEvidence();
  const resolve = useResolveOperation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = useOperation(selectedId);

  return (
    <PageShell
      eyebrow="Historial"
      title="Trazabilidad de operaciones y evidencia"
      description="Lo que se pidió al helper y lo que quedó como evidencia, con el estado de seguridad tal como se registró. Las operaciones sin resolver se resuelven aquí, sin reenviar nada."
    >
      <HistoryView
        journal={journal.data ?? null}
        journalLoading={journal.isPending}
        journalError={journal.error ? describeError(journal.error) : null}
        onRetryJournal={() => void journal.refetch()}
        selectedId={selectedId}
        onSelect={(operation) => setSelectedId(operation.id)}
        onResolve={(operationId) =>
          resolve.mutate(operationId, { onSuccess: (operation) => setSelectedId(operation.id) })
        }
        resolvingId={resolve.isPending ? (resolve.variables ?? null) : null}
        resolveError={resolve.error ? describeError(resolve.error) : null}
        detail={selected.data ?? null}
        evidence={evidence.data ?? null}
        evidenceLoading={evidence.isPending}
        evidenceError={evidence.error ? describeError(evidence.error) : null}
        onRetryEvidence={() => void evidence.refetch()}
      />
    </PageShell>
  );
}

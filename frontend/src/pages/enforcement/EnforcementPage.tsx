import { useState } from 'react';

import { Card } from '../../components/ui/Card/Card';
import { ErrorMessage } from '../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../components/ui/Loading/Loading';
import { describeError, toApiError } from '../../api/errors';
import { EnforcementStatus } from '../../features/enforcement/components/EnforcementStatus/EnforcementStatus';
import { OperationDetail } from '../../features/enforcement/components/OperationDetail/OperationDetail';
import { OperationsJournal } from '../../features/enforcement/components/OperationsJournal/OperationsJournal';
import { PreparePanel } from '../../features/enforcement/components/PreparePanel/PreparePanel';
import { RefreshStatusButton } from '../../features/enforcement/components/RefreshStatusButton/RefreshStatusButton';
import {
  useConfirmOperation,
  useEnforcementStatus,
  useJournal,
  useOperation,
  usePrepareOperation,
  useRefreshStatus,
  useResolveOperation,
} from '../../features/enforcement/hooks/useEnforcement';
import { STALE_CONFIRMATION_CODE, type ConfirmationView } from '../../features/enforcement/types';
import { PageShell } from './PageShell';

/**
 * Vista de enforcement: estado conocido del helper, preparación de operaciones y
 * journal.
 *
 * Consultar esta página no consulta al helper: el refresco es el botón
 * explícito. Preparar no envía nada y confirmar consume la confirmación una sola
 * vez. Una operación sin resolver se resuelve desde el journal, nunca se reenvía.
 */
export function EnforcementPage() {
  const status = useEnforcementStatus();
  const refresh = useRefreshStatus();
  const journal = useJournal();
  const prepare = usePrepareOperation();
  const confirm = useConfirmOperation();
  const resolve = useResolveOperation();

  const [confirmation, setConfirmation] = useState<ConfirmationView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = useOperation(selectedId);

  const stale = toApiError(confirm.error).code === STALE_CONFIRMATION_CODE;

  return (
    <PageShell
      eyebrow="Enforcement"
      title="Aplicación del filtro"
      description="Último estado conocido del helper, preparación de operaciones de red y journal. Consultar no consulta al helper: el refresco es una acción explícita."
    >
      <Card
        title="Estado del helper"
        subtitle="GET /api/v1/enforcement/status · último estado conocido, sin reconciliar"
        tools={
          <RefreshStatusButton
            onRefresh={() => refresh.mutate()}
            loading={refresh.isPending}
            disabled={status.isPending}
          />
        }
      >
        {status.isPending ? (
          <Loading label="Leyendo el último estado conocido" detail="/api/v1/enforcement/status" />
        ) : status.isError ? (
          <ErrorMessage
            title="No se pudo leer el estado de enforcement"
            error={describeError(status.error)}
            onRetry={() => void status.refetch()}
          />
        ) : status.data ? (
          <EnforcementStatus status={status.data} />
        ) : null}

        {refresh.error ? (
          <ErrorMessage
            title="No se pudo refrescar el estado"
            error={describeError(refresh.error)}
          />
        ) : null}
      </Card>

      <Card
        title="Preparar operación"
        subtitle="POST /api/v1/enforcement/prepare · construir y persistir la petición exacta"
      >
        <PreparePanel
          onPrepare={(input) =>
            prepare.mutate(input, { onSuccess: (data) => setConfirmation(data) })
          }
          preparing={prepare.isPending}
          prepareError={prepare.error ? describeError(prepare.error) : null}
          confirmation={confirmation}
          onDismiss={() => setConfirmation(null)}
          onConfirm={(input) =>
            confirm.mutate(input, {
              onSuccess: (operation) => {
                setConfirmation(null);
                setSelectedId(operation.id);
              },
            })
          }
          confirming={confirm.isPending}
          confirmError={confirm.error ? describeError(confirm.error) : null}
          stale={stale}
          hasUnresolved={(status.data?.unresolved.length ?? 0) > 0}
        />
      </Card>

      <Card
        title="Journal de operaciones"
        subtitle="GET /api/v1/operations · una operación sin resolver se resuelve, nunca se reenvía"
        tools={
          status.data ? (
            <span>
              {status.data.unresolved.length === 0
                ? 'sin pendientes'
                : `${status.data.unresolved.length} sin resolver`}
            </span>
          ) : undefined
        }
      >
        <OperationsJournal
          journal={journal.data ?? null}
          loading={journal.isPending}
          error={journal.error ? describeError(journal.error) : null}
          onRetry={() => void journal.refetch()}
          selectedId={selectedId}
          onSelect={(operation) => setSelectedId(operation.id)}
          onResolve={(operationId) =>
            resolve.mutate(operationId, { onSuccess: (operation) => setSelectedId(operation.id) })
          }
          resolvingId={resolve.isPending ? (resolve.variables ?? null) : null}
          resolveError={resolve.error ? describeError(resolve.error) : null}
        />
      </Card>

      <Card title="Detalle de la operación" subtitle="Petición, intentos y desenlace registrado">
        {selectedId !== null && selected.isPending ? (
          <Loading inline label="Leyendo la operación del journal" />
        ) : selectedId !== null && selected.isError ? (
          <ErrorMessage
            title="No se pudo leer la operación"
            error={describeError(selected.error)}
            onRetry={() => void selected.refetch()}
          />
        ) : (
          <OperationDetail operation={selected.data ?? null} />
        )}
      </Card>
    </PageShell>
  );
}

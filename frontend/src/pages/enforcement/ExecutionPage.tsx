import { Card } from '../../components/ui/Card/Card';
import { ErrorMessage } from '../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../components/ui/Loading/Loading';
import { describeError } from '../../api/errors';
import { ExecutionContext } from '../../features/execution/components/ExecutionContext/ExecutionContext';
import { useExecutionContext } from '../../features/execution/hooks/useExecution';
import { PageShell } from './PageShell';

/**
 * Vista de ejecución: identidad del agente, backend de ejecución (cgroups v2 o
 * Job Objects), namespace de red y verificación registrada.
 *
 * La vista la observa el backend en cada consulta; aquí no se deduce un
 * `VERIFIED` que el contrato no declare.
 */
export function ExecutionPage() {
  const execution = useExecutionContext();

  return (
    <PageShell
      eyebrow="Ejecución"
      title="Contexto de ejecución"
      description="Qué configuración declara el agente, qué registró el lanzador y qué se observa ahora. La acreditación la declara el backend."
    >
      <Card
        title="Identidad y contexto"
        subtitle="GET /api/v1/execution/status · solo lectura local"
      >
        {execution.isPending ? (
          <Loading label="Leyendo el contexto de ejecución" detail="/api/v1/execution/status" />
        ) : execution.isError ? (
          <ErrorMessage
            title="No se pudo leer el contexto de ejecución"
            error={describeError(execution.error)}
            onRetry={() => void execution.refetch()}
          />
        ) : execution.data ? (
          <ExecutionContext execution={execution.data} />
        ) : null}
      </Card>
    </PageShell>
  );
}

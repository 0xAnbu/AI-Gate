import type { ExecutionStatusView } from '../../api/system';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { Expander } from '../../components/ui/Expander/Expander';
import { EXECUTION_MEANING } from '../../presentation/traffic';

export interface ExecutionPanelProps {
  readonly execution: ExecutionStatusView;
}

/**
 * Contexto de ejecución (cgroups v2) del agente (`traffic._execution_panel`).
 *
 * Solo evidencia: la pertenencia al cgroup acredita el contexto, no la conexión. El enforcement
 * sigue aplicándose al network namespace, y dos procesos del mismo namespace comparten perímetro.
 * Se pliega en un desplegable porque no es la información primaria de la vista.
 */
export function ExecutionPanel({ execution }: ExecutionPanelProps) {
  const record = execution.record;
  return (
    <Expander
      summary={`Contexto de ejecución · ${execution.status}`}
      testId="exec-context"
      tourId="execution-panel"
    >
      <DataTable
        label="Contexto de ejecución"
        columns={['Campo', 'Valor']}
        rows={[
          ['Agente configurado', record?.agent ?? '—'],
          ['Identificador de ejecución', record?.executionId ?? '—'],
          ['Estado observado ahora', `${execution.status} · ${execution.reason || '—'}`],
          [
            'Registrado en el lanzamiento',
            `${record?.recordedStatus ?? '—'} · ${record?.recordedAt ?? '—'}`,
          ],
          ['Cgroup (v2)', record?.cgroupPath ?? '—'],
          [
            'Namespace de red',
            `${record?.namespaceName ?? '—'} · ${record?.namespaceIdentity ?? '—'}`,
          ],
          [
            'Proceso principal',
            `pid ${record?.pid ?? '—'} · start ${record?.startTimeTicks ?? '—'}`,
          ],
          ['Procesos observados', `${execution.observation?.processes ?? '—'}`],
          ['Última comprobación', execution.observation?.observedAt ?? '—'],
        ]}
        wrap
        maxHeight="none"
      />
      <p>
        {`${EXECUTION_MEANING[execution.status]}. La pertenencia al cgroup acredita el contexto, no la conexión: el enforcement sigue aplicándose al network namespace, y dos procesos del mismo namespace comparten perímetro.`}
      </p>
    </Expander>
  );
}

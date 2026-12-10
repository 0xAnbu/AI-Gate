import type { ReactNode } from 'react';

import type { Decision } from '../../api/decisions';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { revisionLabel } from '../../presentation/execution';
import { actionTone, mlProbability, observedName, when } from '../../presentation/traffic';
import styles from './TraficoPage.module.css';

/**
 * Las doce celdas de una decisión (`traffic._row`), compartidas por la tabla de eventos y la del
 * replay.
 *
 * Las dos tablas del baseline pintan la **misma** fila: `_replay` reutiliza `_row` sobre los flujos
 * revelados. Componer las celdas una sola vez evita que la copia del replay se quede atrás (le
 * faltaba la procedencia del ámbito, la insignia de nombres discrepantes y la probabilidad ML).
 */

/** Extremo del flujo: host y puerto en dos líneas (`traffic._endpoint`). */
function endpointCell(host: string | null, port: number | null): ReactNode {
  if (host === null) return <Absent />;
  return (
    <>
      {host}
      {port === null ? null : <div className={styles.sub}>{`:${port}`}</div>}
    </>
  );
}

export function decisionRowCells(decision: Decision): ReactNode[] {
  const name = observedName(decision);
  const probability = mlProbability(decision);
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
    // `theme.cell(None)` del baseline escribe la evidencia ausente («sin dato»); «sin evidencia» es
    // el valor filtrable de la faceta de categoría (`services.facets`), que es otra superficie.
    decision.observed.category ?? 'sin dato',
    <span title={probability.title}>
      {probability.absent ? <Absent text={probability.text} /> : probability.text}
    </span>,
    decision.flow.direction ?? <Absent />,
    revisionLabel(decision.revision),
  );
}

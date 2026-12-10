import type { MonitorResult } from '../../api/traffic';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { actionTone } from '../../presentation/traffic';
import { revisionLabel } from '../../presentation/execution';

export interface SummaryPanelProps {
  readonly monitor: MonitorResult;
  /** Eventos visibles tras los filtros (el «total filtrado» del panel). */
  readonly shown: number;
}

/**
 * Panel «Resumen de decisiones» (`traffic._summary_panel`).
 *
 * MONITOR no tiene efecto de red y el panel lo repite: recuento por decisión, recuento por
 * categoría, unidad, total/filtrado, revisión, estado ML y estado efectivo. Las razones del ML se
 * muestran como avisos, no como notas al pie.
 */
export function SummaryPanel({ monitor, shown }: SummaryPanelProps) {
  return (
    <Panel
      title="Resumen de decisiones"
      subtitle="MONITOR: sin efecto de red"
      variant="policy"
      testId="panel-policy-summary"
      tourId="summary-panel"
    >
      <DataTable
        label="Decisiones"
        columns={['Decisión', 'Eventos']}
        rows={(['ALLOW', 'ALERT', 'REVIEW', 'BLOCK'] as const).map((action) => [
          <Badge key={action} tone={actionTone(action)}>
            {action}
          </Badge>,
          `${monitor.actions[action] ?? 0}`,
        ])}
        maxHeight="none"
      />
      <DataTable
        label="Categorías"
        columns={['Categoría', 'Eventos']}
        rows={Object.entries(monitor.categories).map(([category, amount]) => [
          category,
          `${amount}`,
        ])}
        maxHeight="none"
      />
      <KeyValue
        testId="policy-summary"
        rows={[
          { label: 'Unidad', value: monitor.revisions.unit },
          { label: 'Total / filtrado', value: `${monitor.revisions.events} / ${shown}` },
          { label: 'Revisión', value: revisionLabel(monitor.revisions.revision) },
          {
            label: 'Estado ML',
            // El resumen nuevo (`ml_probability`) cuenta los estados de la probabilidad
            // informativa; sin él —un servidor anterior al campo— se mantiene la evidencia de las
            // reglas (`ml.states`), que es lo que publicaba antes.
            value: Object.entries(monitor.mlProbability?.states ?? monitor.ml.states)
              .map(([state, amount]) => `${state}: ${amount}`)
              .join(', ') || <Absent />,
          },
          { label: 'Efecto de red', value: `ninguno (${monitor.revisions.effectiveState})` },
        ]}
      />
      {monitor.rejected === 0 ? null : (
        <Callout tone="warn">
          {`${monitor.rejected} evento(s) de la fuente no traían la identidad mínima (event_id y action) y no se representan.`}
        </Callout>
      )}
      {monitor.ml.reasons.map((reason) => (
        <Callout key={reason} tone="warn">
          {reason}
        </Callout>
      ))}
    </Panel>
  );
}

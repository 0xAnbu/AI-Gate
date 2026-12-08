import type { Simulation } from '../../api/simulation';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Expander } from '../../components/ui/Expander/Expander';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState } from '../../components/ui/States/States';
import { actionTone } from '../../presentation/traffic';
import { baseLabel, shortDigest } from '../../presentation/rules';
import styles from './ReglasPage.module.css';

export interface SimulationTabProps {
  readonly sources: readonly { readonly id: string; readonly label: string }[];
  readonly sourceId: string;
  readonly onSelectSource: (id: string) => void;
  readonly bases: readonly string[];
  readonly base: string;
  readonly onSelectBase: (base: string) => void;
  readonly correlation: { readonly state: string; readonly label: string };
  readonly effectiveRevision: string | null;
  readonly simulation: Simulation | null;
  /** Motivos por los que el resultado ya no describe el estado actual (vacío = vigente). */
  readonly stale: readonly string[];
  readonly running: boolean;
  readonly error: string | null;
  readonly onRun: () => void;
}

/**
 * Pestaña «Simulación» (`rules._simulation_tab`).
 *
 * SIMULATE usa las mismas funciones que la CLI y no tiene efecto de red. El resultado se marca
 * OBSOLETO cuando cambió la fuente, la revisión base, el borrador o la configuración ML: un
 * impacto medido sobre otros datos no se presenta como vigente. Sin datos, el plan sigue siendo
 * válido y se dice que no hay impacto empírico.
 */
export function SimulationTab({
  sources,
  sourceId,
  onSelectSource,
  bases,
  base,
  onSelectBase,
  correlation,
  effectiveRevision,
  simulation,
  stale,
  running,
  error,
  onRun,
}: SimulationTabProps) {
  return (
    <>
      <Panel
        title="Simulación del borrador"
        subtitle="SIMULATE: mismas funciones que la CLI; sin efecto de red"
        testId="panel-sim"
        tourId="simulation-panel"
      >
        <div className={styles.rowSim}>
          <Select
            label="Fuente de datos"
            testId="sim-source"
            value={sourceId}
            onChange={onSelectSource}
            options={
              sources.length === 0
                ? [{ value: '', label: 'Sin fuentes publicadas' }]
                : sources.map((source) => ({ value: source.id, label: source.label }))
            }
          />
          <Select
            label="Revisión base"
            testId="sim-base"
            value={base}
            onChange={onSelectBase}
            options={bases.map((ref) => ({ value: ref, label: baseLabel(ref) }))}
          />
          <Button
            variant="primary"
            icon="science"
            onClick={onRun}
            disabled={running}
            testId="sim-run"
            block
          >
            Simular borrador
          </Button>
        </div>
        {correlation.state === 'reconciled' && effectiveRevision !== null ? (
          <p className={styles.muted}>{`Revisión efectiva reconciliada: ${effectiveRevision}`}</p>
        ) : null}
        {correlation.state === 'reconciled' ||
        correlation.state === 'none' ||
        correlation.state === 'unknown' ? null : (
          <Callout tone="warn">
            {`Revisión efectiva no reconciliada (${correlation.label}): no se ofrece como base; elige una referencia explícita.`}
          </Callout>
        )}
        {error === null ? null : (
          <Callout tone="fail" role="alert">
            {error}
          </Callout>
        )}
        {simulation === null ? (
          <EmptyState title="Pulsa «Simular borrador» para comparar el borrador con la revisión base." />
        ) : (
          <>
            {stale.length === 0 ? null : (
              <Callout tone="warn">
                {`Resultado OBSOLETO: cambió ${stale.join(', ')}. Vuelve a simular.`}
              </Callout>
            )}
            <KeyValue
              testId="sim-summary"
              rows={[
                { label: 'Simulado', value: simulation.at },
                { label: 'Fuente (huella)', value: simulation.key.source ?? '—' },
                {
                  label: 'Base',
                  value:
                    simulation.key.base === null
                      ? '—'
                      : `${simulation.key.base.ref} · ${shortDigest(simulation.key.base.digest)}`,
                },
                {
                  label: 'Borrador',
                  value:
                    simulation.key.candidate === null
                      ? '—'
                      : `v${simulation.key.candidate.version}`,
                },
                { label: 'Modelo ML', value: simulation.key.model ?? 'desactivado' },
              ]}
            />
          </>
        )}
      </Panel>
      {simulation === null ? null : (
        <div className={styles.gridWide}>
          <div className={styles.column}>
            <Panel
              title="Impacto observado sobre los datos"
              subtitle="Decisiones antes → después"
              testId="panel-sim-impact"
            >
              {simulation.impact === null ? (
                <EmptyState title="Sin fuente de datos: el plan es válido pero no hay impacto empírico." />
              ) : (
                <>
                  <KeyValue
                    rows={[
                      {
                        label: 'Eventos',
                        value: `${simulation.impact.totals.events} (${simulation.impact.unit})`,
                      },
                      {
                        label: 'Cambian de decisión',
                        value: `${simulation.impact.totals.actionChanged}`,
                      },
                      {
                        label: 'Cambian de explicación',
                        value: `${simulation.impact.totals.explanationChanged}`,
                      },
                      { label: 'Sin cambios', value: `${simulation.impact.totals.unchanged}` },
                      {
                        label: 'Transiciones',
                        value: Object.entries(simulation.impact.transitions)
                          .map(([key, amount]) => `${key}: ${amount}`)
                          .join(', ') || <Absent />,
                      },
                      {
                        label: 'Reglas responsables',
                        value: Object.entries(simulation.impact.responsibleRules)
                          .map(([key, amount]) => `${key}: ${amount}`)
                          .join(', ') || <Absent />,
                      },
                    ]}
                  />
                  {simulation.impact.examples.length === 0 ? null : (
                    <DataTable
                      label="Ejemplos"
                      columns={['Evento', 'Destino', 'Antes', 'Después', 'Cambio']}
                      rows={simulation.impact.examples.map((example) =>
                        rowCells(
                          example.eventId,
                          example.destination,
                          <>
                            <Badge tone={actionTone(example.before.action)}>
                              {example.before.action}
                            </Badge>{' '}
                            {example.before.ruleId ?? 'defecto'}
                          </>,
                          <>
                            <Badge tone={actionTone(example.after.action)}>
                              {example.after.action}
                            </Badge>{' '}
                            {example.after.ruleId ?? 'defecto'}
                          </>,
                          example.change,
                        ),
                      )}
                      wrap
                    />
                  )}
                  {simulation.impact.limitations.map((item) => (
                    <Callout key={item} tone="info">
                      {item}
                    </Callout>
                  ))}
                </>
              )}
            </Panel>
          </div>
          <div className={styles.columnNarrow}>
            <Panel
              title="Plan de enforcement"
              subtitle="Traducibilidad de la revisión completa (E7)"
              variant="side"
              testId="panel-side-plan"
            >
              {simulation.plan === null ? (
                <EmptyState title="El plan no se pudo calcular para esta revisión." />
              ) : (
                <>
                  <SectionTitle>Instalables (orden previsto)</SectionTitle>
                  {simulation.plan.installOrder.length === 0 ? (
                    <p className={styles.muted}>Ninguna regla instalable</p>
                  ) : (
                    <DataTable
                      label="Instalables (orden previsto)"
                      columns={['#', 'Regla', 'Veredicto', 'Excepciones']}
                      rows={simulation.plan.installOrder.map((ruleId, index) => {
                        const entry = simulation.plan?.rules.find((rule) => rule.ruleId === ruleId);
                        const allow = entry?.action === 'ALLOW';
                        return rowCells(
                          `${index + 1}`,
                          ruleId,
                          <Badge tone={allow ? 'allow' : 'block'} dot={false}>
                            {allow ? 'accept' : 'drop'}
                          </Badge>,
                          entry?.exceptions.join(', ') || '—',
                        );
                      })}
                    />
                  )}
                  <SectionTitle>Excluidas y motivos</SectionTitle>
                  {simulation.plan.rules.every((rule) => rule.status === 'translatable') &&
                  simulation.plan.excluded.length === 0 ? (
                    <p className={styles.muted}>Ninguna</p>
                  ) : (
                    <DataTable
                      label="Excluidas y motivos"
                      columns={['Regla', 'Estado', 'Motivo']}
                      rows={[
                        ...simulation.plan.rules
                          .filter((rule) => rule.status !== 'translatable')
                          .map((rule) =>
                            rowCells(
                              rule.ruleId,
                              <Badge
                                tone={rule.status === 'monitor_only' ? 'warn' : 'info'}
                                dot={false}
                              >
                                {rule.status}
                              </Badge>,
                              rule.limitations.concat(rule.conflicts).join('; ') || rule.mechanism,
                            ),
                          ),
                        ...simulation.plan.excluded.map((rule) =>
                          rowCells(
                            rule.ruleId,
                            <Badge tone="info" dot={false}>
                              deshabilitada
                            </Badge>,
                            rule.reason,
                          ),
                        ),
                      ]}
                      wrap
                    />
                  )}
                  <Callout tone="info">{simulation.plan.summary.meaning}</Callout>
                </>
              )}
            </Panel>
          </div>
        </div>
      )}
      {simulation?.plan === null || simulation === null ? null : (
        <Expander summary="Tabla selector → decisión → mecanismo → limitación" testId="plan-table">
          <DataTable
            label="Tabla selector → decisión → mecanismo → limitación"
            columns={['Selector', 'Decisión', 'Mecanismo', 'Limitación']}
            rows={simulation.plan.selectorTable.map((row) => [
              row.selector ?? '',
              row.decision ?? '',
              row.mechanism ?? '',
              row.limitation ?? '',
            ])}
            wrap
            maxHeight="none"
          />
        </Expander>
      )}
    </>
  );
}

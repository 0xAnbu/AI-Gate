import { useState } from 'react';

import type { ConnectivityEvidence, Operation } from '../../api/enforcement';
import type { Diff, Draft, Revision } from '../../api/rules';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Select } from '../../components/ui/Form/Select';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState } from '../../components/ui/States/States';
import styles from './ReglasPage.module.css';

export interface HistoryTabProps {
  readonly revisions: readonly Revision[];
  readonly draft: Draft;
  readonly effectiveRevision: string | null;
  readonly correlated: boolean;
  /** Diferencias consultadas para el par elegido (o `null` mientras se leen). */
  readonly diff: Diff | null;
  readonly oldRef: string;
  readonly newRef: string;
  readonly onCompare: (oldRef: string, newRef: string) => void;
  readonly onRestore: (revision: string) => void;
  readonly operations: readonly Operation[];
  readonly evidences: readonly ConnectivityEvidence[];
}

/**
 * Pestaña «Historial» (`rules._history_tab`).
 *
 * Revisiones publicadas con su mensaje, habilitadas, digest, procedencia de una restauración y
 * estado (HEAD / efectiva), comparación entre dos referencias, y la restauración como revisión
 * nueva. Debajo, el registro de operaciones de red y las evidencias de conectividad. Guardadas ≠
 * aplicadas: esta pestaña no aplica nada, y lo que el contrato no publica (recuperaciones) se
 * declara en vez de simularse.
 */
export function HistoryTab({
  revisions,
  draft,
  effectiveRevision,
  correlated,
  diff,
  oldRef,
  newRef,
  onCompare,
  onRestore,
  operations,
  evidences,
}: HistoryTabProps) {
  const ids = revisions.map((revision) => revision.id);
  const [restoreId, setRestoreId] = useState<string>('');
  const target = restoreId === '' ? (ids[0] ?? '') : restoreId;
  // Sin elección explícita se compara desde la revisión publicada más reciente, como el baseline.
  const compareFrom = oldRef === '' ? (ids[0] ?? 'empty') : oldRef;

  return (
    <>
      <Panel
        title="Historial de revisiones"
        subtitle="Guardadas ≠ aplicadas"
        testId="panel-history"
      >
        {revisions.length === 0 ? (
          <EmptyState title="Aún no hay revisiones guardadas." />
        ) : (
          <>
            <DataTable
              testId="history-table"
              label="Revisiones"
              columns={['Revisión', 'Mensaje', 'Habilitadas', 'Digest', 'Restaurada de', 'Estado']}
              rows={revisions.map((revision) =>
                rowCells(
                  <>
                    <div className={styles.name}>{revision.id}</div>
                    <div className={styles.sub}>{revision.createdAt}</div>
                  </>,
                  revision.message,
                  `${revision.enabled}/${revision.rules}`,
                  <code className={styles.code}>{revision.digest}</code>,
                  revision.restoredFrom ?? '—',
                  <span className={styles.stack}>
                    {revision.isHead ? (
                      <Badge tone="info" dot={false}>
                        HEAD
                      </Badge>
                    ) : null}
                    {correlated && revision.id === effectiveRevision ? (
                      <Badge tone="info" dot={false}>
                        efectiva
                      </Badge>
                    ) : null}
                  </span>,
                ),
              )}
            />
            <div className={styles.rowThree}>
              <Select
                label="Comparar desde"
                testId="d-old"
                value={compareFrom}
                onChange={(value) => onCompare(value, newRef)}
                options={[
                  { value: 'empty', label: 'empty' },
                  ...ids.map((id) => ({ value: id, label: id })),
                ]}
              />
              <Select
                label="hasta"
                testId="d-new"
                value={newRef}
                onChange={(value) => onCompare(compareFrom, value)}
                options={[
                  { value: 'draft', label: 'draft' },
                  ...ids.map((id) => ({ value: id, label: id })),
                ]}
              />
              <div className={styles.cellStack}>
                <Select
                  label="Restaurar reglas de"
                  testId="rs-rev"
                  value={target}
                  onChange={setRestoreId}
                  options={ids.map((id) => ({ value: id, label: id }))}
                />
                <Button
                  icon="refresh"
                  onClick={() => onRestore(target)}
                  testId="rs-open"
                  disabled={ids.length === 0}
                  block
                >
                  Restaurar como revisión nueva
                </Button>
              </div>
            </div>
            {diff === null ? (
              <EmptyState title="Consultando la diferencia…" />
            ) : diff.added.length + diff.removed.length + diff.changed.length === 0 ? (
              <p className={styles.muted}>Sin diferencias</p>
            ) : (
              <DataTable
                label="Diferencias entre revisiones"
                columns={['', 'Regla', 'Detalle']}
                rows={[
                  ...diff.added.map((rule) =>
                    rowCells(
                      <Badge tone="ok" dot={false}>
                        +
                      </Badge>,
                      rule.id,
                      Object.entries(rule.match)
                        .map(([key, values]) => `${key}=${values.join(', ')}`)
                        .join(' · ') || 'sin selectores',
                    ),
                  ),
                  ...diff.removed.map((rule) =>
                    rowCells(
                      <Badge tone="fail" dot={false}>
                        −
                      </Badge>,
                      rule.id,
                      Object.entries(rule.match)
                        .map(([key, values]) => `${key}=${values.join(', ')}`)
                        .join(' · ') || 'sin selectores',
                    ),
                  ),
                  ...diff.changed.map((change) =>
                    rowCells(
                      <Badge tone="warn" dot={false}>
                        ~
                      </Badge>,
                      change.ruleId,
                      change.fields.join(', '),
                    ),
                  ),
                ]}
                wrap
              />
            )}
            <p className={styles.muted}>
              {`borrador v${draft.version} (base ${draft.base ?? 'vacía'}) · restaurar publica una revisión nueva y sustituye el borrador; no aplica nada`}
            </p>
          </>
        )}
      </Panel>
      <div className={styles.gridWide}>
        <div className={styles.column}>
          <Panel
            title="Historial de operaciones de red"
            subtitle="Registro persistente de la consola"
            testId="panel-history-ops"
          >
            {operations.length === 0 ? (
              <EmptyState title="Ninguna operación de red registrada." />
            ) : (
              <DataTable
                label="Operaciones"
                columns={[
                  'Momento',
                  'Operación',
                  'Revisión',
                  'Resultado',
                  '',
                  'request_id',
                  'Intentos',
                ]}
                rows={operations.map((operation) =>
                  rowCells(
                    operation.createdAt,
                    operation.kind,
                    operation.revision ?? '—',
                    <Badge
                      tone={
                        operation.state === 'success'
                          ? 'ok'
                          : operation.state === 'already'
                            ? 'info'
                            : 'warn'
                      }
                      dot={false}
                    >
                      {operation.label}
                    </Badge>,
                    operation.historical ? (
                      <Badge tone="warn" dot={false}>
                        histórica
                      </Badge>
                    ) : (
                      ''
                    ),
                    <code className={styles.code}>{operation.requestId}</code>,
                    `${operation.attempts}`,
                  ),
                )}
                wrap
              />
            )}
          </Panel>
        </div>
        <div className={styles.columnNarrow}>
          <Panel
            title="Recuperaciones y errores"
            subtitle="Reconciliaciones observadas"
            variant="side"
          >
            <EmptyState title="El contrato todavía no publica las recuperaciones registradas por la consola." />
          </Panel>
          <Panel
            title="Evidencias de conectividad"
            subtitle="Históricas ≠ vigentes"
            testId="panel-events-evidence"
          >
            {evidences.length === 0 ? (
              <EmptyState title="Sin evidencias." />
            ) : (
              <DataTable
                label="Evidencias de conectividad"
                columns={['Momento', 'Efectiva', 'Veredictos', 'Vigencia']}
                rows={evidences.map((evidence) =>
                  rowCells(
                    evidence.createdAt,
                    evidence.effectiveRevision ?? 'ninguna',
                    evidence.verdicts
                      .filter((verdict) => verdict.kind !== 'external_control')
                      .map((verdict) => verdict.verdict)
                      .join(', ') || '—',
                    <Badge tone={evidence.stable ? 'ok' : 'info'} dot={false}>
                      {evidence.stable ? 'vigente' : 'histórica'}
                    </Badge>,
                  ),
                )}
                wrap
              />
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

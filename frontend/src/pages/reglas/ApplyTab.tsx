import type { HelperStatus, Operation } from '../../api/enforcement';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState } from '../../components/ui/States/States';
import { blockingChecks } from '../../api/enforcement';
import styles from './ReglasPage.module.css';

export interface ApplyTabProps {
  readonly helper: HelperStatus;
  readonly revisions: readonly string[];
  readonly target: string;
  readonly onSelectTarget: (revision: string) => void;
  readonly unresolved: readonly Operation[];
  readonly lastOperation: Operation | null;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}

/**
 * Pestaña «Aplicación» (`rules._apply_tab`).
 *
 * Las operaciones de red exigen helper privilegiado. Sin él, la pestaña **no** ofrece botones
 * que no pueden funcionar: publica el motivo concreto de cada comprobación fallida, el estado de
 * correlación y qué haría cada operación si el helper estuviera disponible. Nada de aquí aplica
 * solo: previsualizar → confirmar → verificar es una cadena explícita.
 */
export function ApplyTab({
  helper,
  revisions,
  target,
  onSelectTarget,
  unresolved,
  lastOperation,
  refreshing,
  onRefresh,
}: ApplyTabProps) {
  const applyBlockers = blockingChecks(helper.checks, 'apply');
  const rollbackBlockers = blockingChecks(helper.checks, 'rollback');
  const cleanupBlockers = blockingChecks(helper.checks, 'cleanup');
  const reasons =
    helper.record === null
      ? ['consulta el estado del helper']
      : [
          ...applyBlockers.map((check) => `${check.check}: ${check.detail}`),
          ...(unresolved.length === 0 ? [] : ['operación sin resolver']),
        ];

  return (
    <div className={styles.gridWide}>
      <div className={styles.column}>
        <Panel
          title="Aplicación al namespace"
          subtitle="Previsualizar → confirmar → verificar"
          testId="panel-apply-ops"
        >
          {unresolved.map((operation) => (
            <Callout key={operation.id} tone="warn">
              {`${operation.kind} ${operation.id} · ${operation.label} · request_id ${operation.requestId} · intentos ${operation.attempts}`}
            </Callout>
          ))}
          {revisions.length === 0 ? (
            <EmptyState title="No hay revisiones guardadas: guarda el borrador antes de aplicar." />
          ) : (
            <>
              <div className={styles.row}>
                <Select
                  label="Revisión guardada a aplicar"
                  testId="ap-rev"
                  value={target}
                  onChange={onSelectTarget}
                  options={revisions.map((id) => ({ value: id, label: id }))}
                  help="Solo revisiones guardadas rNNNN; una histórica se aplica únicamente si la eliges aquí."
                />
                <Button
                  variant="primary"
                  icon="shield"
                  block
                  disabled={!helper.applyReady}
                  title="Exige helper disponible, ámbito acreditado y ninguna operación pendiente."
                  testId="ap-preview"
                >
                  Previsualizar aplicación
                </Button>
              </div>
              {helper.applyReady ? null : (
                <Callout tone="warn" role="status">
                  {`APPLY no disponible: ${reasons.join('; ')}`}
                </Callout>
              )}
            </>
          )}
          <div className={styles.rowThree}>
            <Button
              icon="refresh"
              block
              disabled
              title={
                rollbackBlockers.length > 0
                  ? `Bloqueado: ${rollbackBlockers.map((check) => check.check).join(', ')}`
                  : 'Reinstala la revisión efectiva anterior del helper.'
              }
              testId="ap-rollback"
            >
              Revertir aplicación
            </Button>
            <Button
              icon="ban"
              block
              disabled
              title={
                cleanupBlockers.length > 0
                  ? `Bloqueado: ${cleanupBlockers.map((check) => check.check).join(', ')}`
                  : 'Borra solo la tabla propia inet aigate_policy del namespace.'
              }
              testId="ap-cleanup"
            >
              Retirar filtro AIGate
            </Button>
            <Button
              icon="network"
              block
              disabled
              title="Solo con recuperación netns_changed/legacy_unbound; no instala nada."
            >
              Vincular namespace recreado
            </Button>
          </div>
          <DataTable
            label="Operaciones y su efecto"
            columns={['Operación', 'Efecto']}
            rows={[
              ['Restaurar reglas (Historial)', 'crea una revisión lógica; sin efecto de red'],
              ['Revertir aplicación', 'recupera la revisión efectiva anterior en el namespace'],
              ['Retirar filtro AIGate', 'elimina solo los objetos propios'],
              [
                'Vincular namespace',
                'solo con recuperación netns_changed/legacy_unbound; no instala nada',
              ],
            ]}
            wrap
          />
        </Panel>
        {lastOperation === null ? null : (
          <Panel
            title="Resultado de la última operación"
            subtitle="Respuesta registrada y estado actual, por separado"
            testId="panel-events-lastop"
          >
            <KeyValue
              rows={[
                { label: 'Operación', value: `${lastOperation.kind} · ${lastOperation.id}` },
                { label: 'Resultado', value: lastOperation.label },
                {
                  label: 'Respuesta',
                  value: lastOperation.historical ? 'histórica (replayed)' : 'de este envío',
                },
                { label: 'request_id', value: lastOperation.requestId },
                {
                  label: 'Estado actual',
                  value: 'ver «Helper y namespace» (status posterior)',
                },
              ]}
            />
          </Panel>
        )}
        <Panel
          title="Helper y namespace"
          subtitle="Lectura privilegiada solo cuando la pides"
          testId="panel-apply-status"
        >
          <div className={styles.actions}>
            <Button icon="refresh" onClick={onRefresh} disabled={refreshing} testId="ap-status">
              Consultar estado del helper
            </Button>
          </div>
          {helper.record === null ? (
            <EmptyState title="Sin consultas todavía: MONITOR y SIMULATE no lo necesitan; APPLY sí." />
          ) : (
            <>
              <KeyValue
                rows={[
                  { label: 'Consultado', value: helper.record.at },
                  {
                    label: 'Helper',
                    value: (
                      <span className={styles.actions}>
                        <Badge tone={helper.record.ok ? 'ok' : 'fail'} dot={false}>
                          {helper.record.ok ? 'responde' : 'no disponible'}
                        </Badge>
                        {helper.record.error ?? ''}
                      </span>
                    ),
                  },
                  { label: 'Versión', value: helper.record.helperVersion ?? '—' },
                  { label: 'Ámbito', value: helper.record.namespace ?? '—' },
                  {
                    label: 'Ámbito acreditado',
                    value: (
                      <Badge tone={helper.record.scopeVerified ? 'ok' : 'fail'} dot={false}>
                        {helper.record.scopeVerified ? 'sí' : 'no'}
                      </Badge>
                    ),
                  },
                  {
                    label: 'Revisión efectiva',
                    value: helper.correlation.effectiveRevision ?? 'ninguna',
                  },
                  {
                    label: 'Correlación',
                    value: (
                      <Badge
                        tone={
                          helper.correlation.state === 'reconciled' ||
                          helper.correlation.state === 'none'
                            ? 'ok'
                            : 'fail'
                        }
                        dot={false}
                      >
                        {helper.correlation.label}
                      </Badge>
                    ),
                  },
                  {
                    label: 'Regla instalada (kernel)',
                    value:
                      helper.record.kernelConsistent === null
                        ? '—'
                        : helper.record.kernelConsistent
                          ? 'coherente con la revisión'
                          : 'no coherente',
                  },
                ]}
              />
              <SectionTitle>Comprobaciones previas (G.1)</SectionTitle>
              <DataTable
                label="Comprobaciones previas (G.1)"
                columns={['Comprobación', 'Resultado', 'Detalle']}
                rows={helper.checks.map((check) =>
                  rowCells(
                    check.check,
                    <Badge tone={check.ok ? 'ok' : 'fail'} dot={false}>
                      {check.ok ? 'ok' : 'falla'}
                    </Badge>,
                    check.detail,
                  ),
                )}
                wrap
              />
            </>
          )}
        </Panel>
      </div>
      <div className={styles.columnNarrow}>
        <Panel
          title="Verificación de conectividad"
          subtitle="Sondas fijas: agente, hijo y control externo"
          variant="side"
          testId="panel-side-verify"
        >
          <Callout tone="warn">
            El contrato no publica la configuración del laboratorio (destino de las sondas,
            excepción y puerto bloqueado), así que la verificación de conectividad se declara no
            disponible en esta entrega; queda registrada como hueco del contrato.
          </Callout>
          <Button
            icon="network"
            block
            disabled
            title="Exige helper privilegiado y la configuración del laboratorio, que el contrato todavía no publica."
            testId="vf-run"
          >
            Verificar conectividad
          </Button>
          <EmptyState title="Sin verificaciones. Haz una línea base antes de aplicar." />
        </Panel>
      </div>
    </div>
  );
}

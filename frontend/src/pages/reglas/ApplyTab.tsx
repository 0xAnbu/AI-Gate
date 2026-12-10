import type { Confirmation, HelperStatus, Operation } from '../../api/enforcement';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Checkbox } from '../../components/ui/Form/Checkbox';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState } from '../../components/ui/States/States';
import { blockingChecks } from '../../api/enforcement';
import styles from './ReglasPage.module.css';

/** Operaciones de red que este panel sabe preparar. */
export type OperationKind = 'apply' | 'rollback' | 'cleanup' | 'rebind';

/** Recuperaciones del helper que habilitan volver a vincular el namespace. */
const REBIND_RECOVERIES = ['netns_changed', 'legacy_unbound'];

export interface ApplyTabProps {
  readonly helper: HelperStatus;
  readonly revisions: readonly string[];
  readonly target: string;
  readonly onSelectTarget: (revision: string) => void;
  readonly unresolved: readonly Operation[];
  readonly lastOperation: Operation | null;
  readonly confirmation: Confirmation | null;
  readonly preparing: boolean;
  readonly confirming: boolean;
  readonly resolving: boolean;
  readonly onPrepare: (kind: OperationKind, ref?: string) => void;
  readonly onConfirm: (acknowledgeRemoval: boolean) => void;
  readonly onResolve: (id: string) => void;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  /** Reconocimiento explícito de que la revisión retira todas las reglas instaladas. */
  readonly acknowledged: boolean;
  readonly onAcknowledge: (checked: boolean) => void;
}

/**
 * Pestaña «Aplicación» (`rules._apply_tab`).
 *
 * Las operaciones de red exigen helper privilegiado. La cadena es explícita y no hay atajos:
 * consultar el estado → preparar (el servidor persiste la petición exacta y devuelve el contexto
 * que el operador aprueba) → confirmar con el identificador de esa confirmación → ver el resultado
 * real. Sin helper disponible la pestaña **no** ofrece botones que no pueden funcionar: publica el
 * motivo concreto de cada comprobación fallida.
 *
 * Una operación de resultado desconocido se resuelve reenviando la petición persistida: el botón
 * «Resolver» no cambia el identificador y el servidor rechaza un segundo envío concurrente.
 */
export function ApplyTab({
  helper,
  revisions,
  target,
  onSelectTarget,
  unresolved,
  lastOperation,
  confirmation,
  preparing,
  confirming,
  resolving,
  onPrepare,
  onConfirm,
  onResolve,
  refreshing,
  onRefresh,
  acknowledged,
  onAcknowledge,
}: ApplyTabProps) {
  const applyBlockers = blockingChecks(helper.checks, 'apply');
  const rollbackBlockers = blockingChecks(helper.checks, 'rollback');
  const cleanupBlockers = blockingChecks(helper.checks, 'cleanup');
  const recoveryCode = helper.record?.recoveryCode ?? null;
  const recoveryMessage = helper.record?.recoveryMessage ?? null;
  // Vincular solo procede con la recuperación que lo pide; con una operación sin desenlace el
  // servidor rechaza cualquier preparación, así que el botón no se ofrece.
  const rebindAllowed = REBIND_RECOVERIES.includes(recoveryCode ?? '');
  const rebindReady = rebindAllowed && helper.record?.ok === true && unresolved.length === 0;
  const rebindReason =
    recoveryCode === null
      ? 'Solo se habilita con recuperación netns_changed o legacy_unbound del helper.'
      : rebindAllowed
        ? unresolved.length > 0
          ? 'Hay una operación sin resolver: resuélvela antes de vincular el namespace.'
          : 'Vuelve a vincular el namespace recreado por el laboratorio.'
        : (recoveryMessage ?? 'El helper no pide revincular el namespace.');
  /** Condiciones que la consola comprueba para habilitar el botón, en el orden en que las mira. */
  const rebindConditions = [
    helper.record === null
      ? 'falta consultar el estado del helper'
      : helper.record.ok
        ? 'helper disponible'
        : `el helper no responde (${helper.record.reason?.message ?? 'sin detalle'})`,
    rebindAllowed
      ? `recuperación ${recoveryCode} observada`
      : 'recuperación netns_changed o legacy_unbound (ahora: ninguna que lo pida)',
    unresolved.length === 0
      ? 'ninguna operación sin resolver'
      : `${unresolved.length} operación(es) sin resolver`,
  ];
  const rebindHint = `Vincular namespace está deshabilitado: ${rebindReason}\nPara habilitarlo hace falta: ${rebindConditions.join('; ')}.`;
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
          tourId="apply-panel"
        >
          <div
            className={styles.block}
            data-testid="panel-apply-pending"
            data-tour-id="apply-pending-ops"
          >
            <SectionTitle>Operaciones pendientes</SectionTitle>
            {unresolved.length === 0 ? (
              <EmptyState title="Ninguna operación sin resolver: ningún envío quedó sin respuesta." />
            ) : (
              <>
                <Callout tone="warn">
                  Una operación sin desenlace conocido bloquea preparar otra: resuélvela antes.
                  «Resolver» reenvía <em>la misma</em> petición persistida, con su mismo
                  identificador.
                </Callout>
                {unresolved.map((operation) => (
                  <div key={operation.id} className={styles.row} data-testid="pending-op">
                    <KeyValue
                      rows={[
                        { label: 'Operación', value: `${operation.kind} · ${operation.id}` },
                        { label: 'Resultado', value: operation.label },
                        { label: 'request_id', value: operation.requestId },
                        { label: 'Intentos', value: `${operation.attempts}` },
                      ]}
                    />
                    <Button
                      icon="sync"
                      onClick={() => onResolve(operation.id)}
                      disabled={resolving}
                      testId={`resolve-${operation.id}`}
                      title="Reenvía la petición persistida de esta operación, sin cambiar su id."
                    >
                      Resolver
                    </Button>
                  </div>
                ))}
              </>
            )}
          </div>
          {revisions.length === 0 ? (
            <EmptyState title="No hay revisiones guardadas: guarda el borrador antes de aplicar." />
          ) : (
            <div className={styles.block}>
              <SectionTitle>Revisión a aplicar</SectionTitle>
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
                  icon="eye"
                  block
                  disabled={!helper.applyReady || preparing || target === ''}
                  title="Exige helper disponible, ámbito acreditado y ninguna operación pendiente."
                  testId="ap-preview"
                  onClick={() => onPrepare('apply', target)}
                >
                  Previsualizar aplicación
                </Button>
              </div>
              {helper.applyReady ? null : (
                <Callout tone="warn" role="status">
                  {`APPLY no disponible: ${reasons.join('; ')}`}
                </Callout>
              )}
            </div>
          )}
          <div className={styles.block}>
            <SectionTitle>Operaciones sobre el namespace</SectionTitle>
            <div className={styles.rowNamespace}>
              <Button
                icon="undo"
                block
                disabled={rollbackBlockers.length > 0 || helper.record === null || preparing}
                title={
                  rollbackBlockers.length > 0
                    ? `Bloqueado: ${rollbackBlockers.map((check) => check.check).join(', ')}`
                    : 'Reinstala la revisión efectiva anterior del helper.'
                }
                testId="ap-rollback"
                onClick={() => onPrepare('rollback')}
              >
                Revertir aplicación
              </Button>
              <Button
                icon="delete"
                block
                disabled={cleanupBlockers.length > 0 || helper.record === null || preparing}
                title={
                  cleanupBlockers.length > 0
                    ? `Bloqueado: ${cleanupBlockers.map((check) => check.check).join(', ')}`
                    : 'Borra solo la tabla propia inet aigate_policy del namespace.'
                }
                testId="ap-cleanup"
                onClick={() => onPrepare('cleanup')}
              >
                Retirar filtro AIGate
              </Button>
              <Button
                icon="network"
                block
                disabled={!rebindReady || preparing}
                title={rebindHint}
                testId="ap-rebind"
                tourId="apply-rebind"
                onClick={() => onPrepare('rebind')}
              >
                Vincular namespace
              </Button>
            </div>
            {rebindReady || (recoveryCode === null && unresolved.length === 0) ? null : (
              <div data-testid="rebind-reason">
                <Callout tone="warn" role="status">
                  {rebindReason}
                </Callout>
              </div>
            )}
          </div>
          <div className={styles.block} data-testid="prepared-confirmation">
            <SectionTitle>
              {confirmation === null
                ? 'Confirmación preparada'
                : `Confirmación preparada · ${confirmation.label}`}
            </SectionTitle>
            {confirmation === null ? (
              <EmptyState title="Ninguna confirmación preparada: previsualizar no envía nada." />
            ) : (
              <KeyValue
                rows={[
                  { label: 'Confirmación', value: confirmation.id },
                  { label: 'Revisión', value: confirmation.revision ?? '—' },
                  { label: 'Digest', value: confirmation.digest ?? '—' },
                  { label: 'Ámbito', value: confirmation.namespace ?? '—' },
                  { label: 'Destino', value: confirmation.target ?? '—' },
                  { label: 'Caduca', value: confirmation.expiresAt },
                  { label: 'Estado', value: confirmation.state },
                ]}
              />
            )}
            {/* El reconocimiento pertenece a la confirmación vigente; sin ella no se puede marcar. */}
            {!(confirmation === null || !confirmation.removesAll) && (
              <Checkbox
                label="Reconozco que esta operación retira todas las reglas instaladas del namespace."
                checked={acknowledged}
                onChange={onAcknowledge}
                testId="ack-rm"
                tourId="apply-ack-remove"
              />
            )}
            {confirmation !== null && confirmation.removesAll ? (
              <Callout tone="warn">
                La revisión deja el plan vacío: confirmar retira <strong>todas</strong> las reglas
                instaladas. Sin la casilla marcada, el servidor rechaza la confirmación.
              </Callout>
            ) : null}
            <Button
              variant="primary"
              icon="shield"
              block
              disabled={
                confirmation === null || confirming || (confirmation.removesAll && !acknowledged)
              }
              onClick={() => onConfirm(acknowledged)}
              testId="net-confirm"
              tourId="apply-confirm"
              title="Consume esta confirmación y envía una única petición idempotente."
            >
              Confirmar operación de red
            </Button>
          </div>
          <div className={styles.block}>
            <SectionTitle>Efecto de cada operación</SectionTitle>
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
          </div>
        </Panel>
        {/*
          El panel existe siempre: con una operación enseña su respuesta registrada y, sin ninguna,
          lo declara. Un hueco visible es honesto (el tutorial tiene un objetivo real que resaltar)
          y no se inventa ningún dato: solo se dice que esta sesión no ha enviado nada todavía.
        */}
        <Panel
          title="Resultado de la última operación"
          subtitle="Respuesta registrada y estado actual, por separado"
          testId="panel-events-lastop"
          tourId="apply-last-op"
        >
          {lastOperation === null ? (
            <EmptyState title="Sin operaciones en esta sesión: prepara y confirma una para ver su respuesta exacta." />
          ) : (
            <KeyValue
              rows={[
                { label: 'Operación', value: `${lastOperation.kind} · ${lastOperation.id}` },
                {
                  label: 'Resultado',
                  value: (
                    <span className={styles.actions}>
                      <Badge
                        tone={
                          lastOperation.resolved
                            ? lastOperation.state === 'success'
                              ? 'ok'
                              : 'warn'
                            : 'fail'
                        }
                        dot={false}
                      >
                        {lastOperation.label}
                      </Badge>
                      {lastOperation.resolved ? null : 'resultado desconocido: resuélvela arriba'}
                    </span>
                  ),
                },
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
          )}
        </Panel>
        <Panel
          title="Helper y namespace"
          subtitle="Lectura privilegiada solo cuando la pides"
          testId="panel-apply-status"
          tourId="apply-status-panel"
        >
          <div className={styles.actions}>
            <Button
              icon="sync"
              onClick={onRefresh}
              disabled={refreshing}
              testId="ap-status"
              tourId="apply-status-button"
            >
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
                        {helper.record.reason === null ? null : (
                          <span title={helper.record.reason.code}>
                            {helper.record.reason.message}
                          </span>
                        )}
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
                  {
                    label: 'Recuperación',
                    value:
                      recoveryCode === null ? (
                        'ninguna'
                      ) : (
                        <span className={styles.actions}>
                          <Badge tone="warn" dot={false}>
                            {recoveryCode}
                          </Badge>
                          {recoveryMessage ?? ''}
                        </span>
                      ),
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
    </div>
  );
}

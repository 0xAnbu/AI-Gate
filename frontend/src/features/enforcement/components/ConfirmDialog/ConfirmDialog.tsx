import { useEffect, useState } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Button } from '../../../../components/ui/Button/Button';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Modal } from '../../../../components/ui/Modal/Modal';
import type { ErrorDescription } from '../../../../api/errors';
import { formatInstant } from '../../../../lib/format';
import { KIND_LABELS } from '../../present';
import type { ConfirmationView } from '../../types';
import styles from './ConfirmDialog.module.css';

export interface ConfirmDialogProps {
  confirmation: ConfirmationView;
  /** Cancela sin consumir la confirmación. */
  onCancel: () => void;
  /** Consume la confirmación: exactamente una petición al helper. */
  onConfirm: (input: { confirmationId: string; acknowledgeRemoval: boolean }) => void;
  confirming: boolean;
  error: ErrorDescription | null;
  /** El backend respondió `409 stale`: esta confirmación ya no sirve. */
  stale: boolean;
}

/**
 * Diálogo de confirmación de una operación de red.
 *
 * Muestra la petición exacta que se va a enviar (identificador, revisión,
 * digest y recuento de entradas) porque una confirmación equivale a una única
 * petición. Si el backend marcó `removes_all`, exige un reconocimiento
 * explícito antes de habilitar el envío; si la confirmación caducó (`409`
 * `stale`), el envío queda cerrado y hay que preparar otra.
 */
export function ConfirmDialog({
  confirmation,
  onCancel,
  onConfirm,
  confirming,
  error,
  stale,
}: ConfirmDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const removesAll = confirmation.context.removesAll;

  // Cada confirmación nueva empieza sin reconocimiento previo.
  useEffect(() => {
    setAcknowledged(false);
  }, [confirmation.id]);

  const blocked = stale || (removesAll && !acknowledged);

  return (
    <Modal
      open
      title="Confirmar operación"
      onClose={onCancel}
      footer={
        <div className={styles.actions}>
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            icon="shield"
            loading={confirming}
            disabled={blocked}
            onClick={() =>
              onConfirm({ confirmationId: confirmation.id, acknowledgeRemoval: acknowledged })
            }
          >
            Confirmar y enviar
          </Button>
        </div>
      }
    >
      <div className={styles.body}>
        <dl className={styles.kv}>
          <dt>operación</dt>
          <dd>{KIND_LABELS[confirmation.kind]}</dd>
          <dt>agente</dt>
          <dd>{confirmation.agent || 'sin agente declarado'}</dd>
          <dt>petición</dt>
          <dd>
            <code>{confirmation.requestId || confirmation.id}</code>
          </dd>
          <dt>preparada</dt>
          <dd>{confirmation.createdAt ? formatInstant(confirmation.createdAt) : 'sin fecha'}</dd>
          <dt>caduca</dt>
          <dd>
            {confirmation.expiresAt ? formatInstant(confirmation.expiresAt) : 'sin caducidad'}
          </dd>
          {confirmation.context.revision ? (
            <>
              <dt>revisión</dt>
              <dd>
                <code>{confirmation.context.revision}</code>
              </dd>
            </>
          ) : null}
          {confirmation.context.digest ? (
            <>
              <dt>digest</dt>
              <dd className={styles.mono}>{confirmation.context.digest}</dd>
            </>
          ) : null}
          {confirmation.context.planDigest ? (
            <>
              <dt>plan</dt>
              <dd className={styles.mono}>{confirmation.context.planDigest}</dd>
            </>
          ) : null}
          <dt>entradas del plan</dt>
          <dd>
            {confirmation.context.entries} · excluidas {confirmation.context.excluded}
          </dd>
        </dl>

        {removesAll ? (
          <Alert tone="warning" title="Esta petición retira todas las reglas vigentes">
            El backend marcó la petición con <code>removes_all</code>: al confirmarla, el agente se
            quedará sin filtro AIGate aplicado.
          </Alert>
        ) : null}

        {removesAll ? (
          <label className={styles.acknowledge}>
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>Entiendo que se retiran todas las reglas vigentes y quiero continuar.</span>
          </label>
        ) : null}

        {stale ? (
          <Alert tone="error" title="Confirmación caducada">
            El backend rechazó esta confirmación con <code>409 stale</code>. No se envió nada:
            prepara una nueva confirmación con el estado actual.
          </Alert>
        ) : null}

        {error ? <ErrorMessage title="No se pudo confirmar la operación" error={error} /> : null}

        <p className={styles.note}>
          Confirmar consume la confirmación una sola vez. Si el resultado queda desconocido, se
          resuelve desde el journal; no se reenvía.
        </p>
      </div>
    </Modal>
  );
}

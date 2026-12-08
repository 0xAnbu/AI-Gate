import { useState } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Button } from '../../../../components/ui/Button/Button';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Input } from '../../../../components/ui/Input/Input';
import { Select } from '../../../../components/ui/Select/Select';
import { cx } from '../../../../lib/cx';
import type { ErrorDescription } from '../../../../api/errors';
import { KIND_OPTIONS, requiresRevision } from '../../present';
import {
  OPERATION_KINDS,
  type ConfirmationView,
  type OperationKind,
  type PrepareInput,
} from '../../types';
import { ConfirmDialog } from '../ConfirmDialog/ConfirmDialog';
import styles from './PreparePanel.module.css';

/** El selector solo ofrece los tipos del contrato; cualquier otro valor vuelve al primero. */
function toOperationKind(value: string): OperationKind {
  return OPERATION_KINDS.find((kind) => kind === value) ?? OPERATION_KINDS[0];
}

export interface PreparePanelProps {
  onPrepare: (input: PrepareInput) => void;
  preparing: boolean;
  prepareError: ErrorDescription | null;
  /** Confirmación ya preparada y aún sin consumir. */
  confirmation: ConfirmationView | null;
  onDismiss: () => void;
  onConfirm: (input: { confirmationId: string; acknowledgeRemoval: boolean }) => void;
  confirming: boolean;
  confirmError: ErrorDescription | null;
  /** El backend respondió `409 stale` a la confirmación: hay que preparar otra. */
  stale: boolean;
  /** Hay operaciones sin resolver: el backend rechazaría una confirmación nueva. */
  hasUnresolved: boolean;
  className?: string;
}

/**
 * Preparación de una operación de red.
 *
 * Preparar **no envía nada**: construye y persiste la petición exacta en el
 * backend y devuelve su confirmación, que se muestra en `ConfirmDialog`. El
 * `ref` solo acompaña a `apply`, porque es la única operación con revisión de
 * destino; para el resto el backend rechaza o ignora cualquier referencia.
 */
export function PreparePanel({
  onPrepare,
  preparing,
  prepareError,
  confirmation,
  onDismiss,
  onConfirm,
  confirming,
  confirmError,
  stale,
  hasUnresolved,
  className,
}: PreparePanelProps) {
  const [kind, setKind] = useState<OperationKind>(OPERATION_KINDS[0]);
  const [ref, setRef] = useState('');
  const needsRevision = requiresRevision(kind);
  const missingRevision = needsRevision && ref.trim() === '';

  return (
    <div className={cx(styles.panel, className)}>
      <div className={styles.form}>
        <Select
          label="Tipo de operación"
          options={KIND_OPTIONS}
          value={kind}
          onChange={(value) => setKind(toOperationKind(value))}
          hint="El backend decide si el tipo procede con el estado actual; preparar no autoriza nada."
          disabled={hasUnresolved}
        />
        {needsRevision ? (
          <Input
            label="Revisión a aplicar"
            value={ref}
            onChange={(event) => setRef(event.target.value)}
            placeholder="r0001"
            spellCheck={false}
            hint="Identificador de una revisión publicada (rNNNN). El backend comprueba que siga siendo aplicable."
            disabled={hasUnresolved}
          />
        ) : null}
        <Button
          variant="primary"
          icon="shield"
          loading={preparing}
          disabled={missingRevision || hasUnresolved}
          onClick={() => onPrepare({ kind, ref: needsRevision ? ref.trim() : null })}
        >
          Preparar petición
        </Button>
      </div>

      {hasUnresolved ? (
        <Alert tone="warning" title="Hay una operación sin resolver">
          Resuélvela en el journal antes de preparar otra: el backend rechazaría la confirmación.
        </Alert>
      ) : null}

      {prepareError ? (
        <ErrorMessage title="No se pudo preparar la petición" error={prepareError} />
      ) : null}

      {confirmation ? (
        <p className={styles.prepared} role="status">
          Confirmación <code>{confirmation.id}</code> preparada. Aún no se ha enviado nada al
          helper.
        </p>
      ) : null}

      {confirmation ? (
        <ConfirmDialog
          confirmation={confirmation}
          onCancel={onDismiss}
          onConfirm={onConfirm}
          confirming={confirming}
          error={confirmError}
          stale={stale}
        />
      ) : null}
    </div>
  );
}

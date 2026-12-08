import { Button } from '../../../../components/ui/Button/Button';
import {
  ErrorMessage,
  type ErrorMessageDetail,
} from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Modal } from '../../../../components/ui/Modal/Modal';
import styles from './DeleteRuleDialog.module.css';

export interface DeleteRuleDialogProps {
  open: boolean;
  /** Regla elegida; `null` mientras no hay ninguna. */
  rule: { id: string; kind: string; action: string; scope: string } | null;
  /** Fallo del backend al borrar, con su código y campos. */
  error: ErrorMessageDetail | null;
  loading: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Confirmación de borrado en el **borrador**.
 *
 * No borra nada del sistema: solo retira la regla del borrador editable, que
 * seguirá necesitando una revisión publicada para surtir efecto. La versión
 * esperada viaja en la petición, así que un cambio ajeno se ve como conflicto.
 */
export function DeleteRuleDialog({
  open,
  rule,
  error,
  loading,
  onConfirm,
  onClose,
}: DeleteRuleDialogProps) {
  return (
    <Modal
      open={open}
      title="Borrar regla del borrador"
      onClose={onClose}
      footer={
        <div className={styles.footer}>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            Cancelar
          </Button>
          <Button variant="primary" icon="close" onClick={onConfirm} loading={loading}>
            Borrar del borrador
          </Button>
        </div>
      }
    >
      <p className={styles.text}>
        Se retira <code className={styles.code}>{rule?.id ?? ''}</code> del borrador. La revisión
        publicada no cambia y no se aplica nada en el sistema hasta que publiques y confirmes.
      </p>
      {error ? <ErrorMessage title="El backend no aceptó el borrado" error={error} /> : null}
    </Modal>
  );
}

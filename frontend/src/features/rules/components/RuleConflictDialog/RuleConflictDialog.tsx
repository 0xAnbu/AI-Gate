import { Button } from '../../../../components/ui/Button/Button';
import {
  ErrorMessage,
  type ErrorMessageDetail,
} from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Modal } from '../../../../components/ui/Modal/Modal';
import styles from './RuleConflictDialog.module.css';

export interface RuleConflictDialogProps {
  open: boolean;
  /** `409 revision_conflict` tal como lo describió el contrato. */
  conflict: ErrorMessageDetail | null;
  onReload: () => void;
  onClose: () => void;
}

/**
 * Conflicto de versión del borrador.
 *
 * El backend comparó la versión que el operador vio con la vigente y rechazó la
 * escritura en vez de sobrescribir el trabajo de otro. La interfaz no reintenta
 * sola ni reenvía la operación: ofrece releer el borrador para decidir de nuevo.
 */
export function RuleConflictDialog({ open, conflict, onReload, onClose }: RuleConflictDialogProps) {
  return (
    <Modal
      open={open}
      title="El borrador cambió mientras editabas"
      onClose={onClose}
      footer={
        <div className={styles.footer}>
          <Button variant="ghost" onClick={onClose}>
            Cerrar
          </Button>
          <Button variant="primary" icon="refresh" onClick={onReload}>
            Releer el borrador
          </Button>
        </div>
      }
    >
      <p className={styles.text}>
        Otra escritura modificó el borrador después de que lo abrieras, así que esta operación no se
        aplicó. Nada se sobrescribió: relee el borrador y repite el cambio sobre la versión vigente.
      </p>
      {conflict ? <ErrorMessage title="Respuesta del backend" error={conflict} /> : null}
    </Modal>
  );
}

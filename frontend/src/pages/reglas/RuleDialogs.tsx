import { useState } from 'react';

import { ApiError } from '../../api/errors';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { Dialog } from '../../components/ui/Dialog/Dialog';
import { TextInput } from '../../components/ui/Form/TextInput';
import styles from './ReglasPage.module.css';

export interface DeleteRuleDialogProps {
  readonly ruleId: string;
  readonly version: number;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
}

/** Diálogo «Eliminar regla» (`rules.delete_dialog`): confirma y explica qué NO cambia. */
export function DeleteRuleDialog({ ruleId, version, onClose, onConfirm }: DeleteRuleDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title="Eliminar regla"
      onClose={onClose}
      testId="delete-rule"
      actions={
        <>
          <Button
            variant="primary"
            disabled={busy}
            testId="del-confirm"
            onClick={() => {
              setBusy(true);
              onConfirm()
                .then(() => onClose())
                .catch((reason: unknown) => {
                  setError(reason instanceof ApiError ? reason.message : 'No se pudo eliminar.');
                  setBusy(false);
                });
            }}
          >
            Eliminar del borrador
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
        </>
      }
    >
      <Callout tone="warn">
        {`Se quitará ${ruleId} del borrador (versión ${version}). La revisión guardada y la red no cambian hasta guardar y aplicar.`}
      </Callout>
      {error === null ? null : (
        <p className={styles.fieldError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

export interface SaveRevisionDialogProps {
  readonly base: string | null;
  readonly version: number;
  readonly changes: string;
  readonly onClose: () => void;
  readonly onConfirm: (message: string) => Promise<void>;
}

/**
 * Diálogo «Guardar revisión» (`rules.save_dialog`).
 *
 * Enseña la base, la versión vista y el resumen de cambios antes de guardar, y exige un mensaje:
 * una revisión sin motivo es una revisión que nadie podrá auditar después.
 */
export function SaveRevisionDialog({
  base,
  version,
  changes,
  onClose,
  onConfirm,
}: SaveRevisionDialogProps) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title="Guardar revisión"
      onClose={onClose}
      testId="save-revision"
      actions={
        <>
          <Button
            variant="primary"
            disabled={busy || message.trim() === ''}
            testId="save-confirm"
            onClick={() => {
              setBusy(true);
              onConfirm(message.trim())
                .then(() => onClose())
                .catch((reason: unknown) => {
                  setError(reason instanceof ApiError ? reason.message : 'No se guardó.');
                  setBusy(false);
                });
            }}
          >
            Guardar revisión
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
        </>
      }
    >
      <dl className={styles.rowThree}>
        <div>
          <dt className={styles.muted}>Base del borrador</dt>
          <dd className={styles.name}>{base ?? 'vacía'}</dd>
        </div>
        <div>
          <dt className={styles.muted}>Versión vista</dt>
          <dd className={styles.name}>{version}</dd>
        </div>
        <div>
          <dt className={styles.muted}>Cambios</dt>
          <dd className={styles.name}>{changes}</dd>
        </div>
      </dl>
      <Callout tone="info">Efecto de red: ninguno. Guardar no aplica.</Callout>
      <TextInput
        label="Mensaje de la revisión"
        value={message}
        onChange={setMessage}
        placeholder="p. ej. blacklist 10.203.7.1 con excepción TCP/18080"
        required
      />
      {error === null ? null : (
        <p className={styles.fieldError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

export interface RestoreRevisionDialogProps {
  readonly revision: string;
  readonly head: string | null;
  readonly version: number;
  readonly pending: boolean;
  readonly changes: string;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
}

/**
 * Diálogo «Restaurar revisión» (`rules.restore_dialog`).
 *
 * Restaurar publica una revisión **nueva** con las reglas de la elegida y sustituye el borrador;
 * no toca la red (eso es «Revertir aplicación»). Si hay cambios sin guardar, se avisa de que se
 * pierden.
 */
export function RestoreRevisionDialog({
  revision,
  head,
  version,
  pending,
  changes,
  onClose,
  onConfirm,
}: RestoreRevisionDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title="Restaurar revisión"
      onClose={onClose}
      testId="restore-revision"
      actions={
        <>
          <Button
            variant="primary"
            disabled={busy}
            testId="rs-confirm"
            onClick={() => {
              setBusy(true);
              onConfirm()
                .then(() => onClose())
                .catch((reason: unknown) => {
                  setError(reason instanceof ApiError ? reason.message : 'No se restauró.');
                  setBusy(false);
                });
            }}
          >
            {`Restaurar ${revision} como revisión nueva`}
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
        </>
      }
    >
      <Callout tone="info">
        {`Restaurar publica una revisión NUEVA con las reglas de ${revision} y sustituye el borrador. No toca la red (eso es «Revertir aplicación»).`}
      </Callout>
      {pending ? (
        <Callout tone="warn">El borrador tiene cambios sin guardar que se perderán.</Callout>
      ) : null}
      <dl className={styles.rowThree}>
        <div>
          <dt className={styles.muted}>Borrador → restaurada</dt>
          <dd className={styles.name}>{changes}</dd>
        </div>
        <div>
          <dt className={styles.muted}>HEAD visto</dt>
          <dd className={styles.name}>{head ?? 'vacía'}</dd>
        </div>
        <div>
          <dt className={styles.muted}>Versión del borrador vista</dt>
          <dd className={styles.name}>{version}</dd>
        </div>
      </dl>
      {error === null ? null : (
        <p className={styles.fieldError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

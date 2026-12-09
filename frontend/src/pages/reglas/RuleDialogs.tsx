import { useState } from 'react';

import { ApiError } from '../../api/errors';
import type { Draft, RuleInput } from '../../api/rules';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { Dialog } from '../../components/ui/Dialog/Dialog';
import { TextInput } from '../../components/ui/Form/TextInput';
import styles from './ReglasPage.module.css';

/**
 * Un cambio del operador que el almacén rechazó por concurrencia (`revision_conflict`, 409).
 *
 * Guarda **el cambio tal cual se intentó** y la versión que el operador tenía delante: es lo que
 * permite ofrecer «aplicar mi cambio sobre la versión nueva» sin que nadie lo reaplique solo. La
 * forma es discriminada por operación para que cada reintento sepa qué repetir y con qué datos.
 */
export type ConflictState =
  | {
      readonly op: 'add' | 'update';
      readonly rule: RuleInput;
      readonly acknowledge: boolean;
      readonly seenVersion: number;
      readonly message: string;
    }
  | {
      readonly op: 'delete';
      readonly ruleId: string;
      readonly seenVersion: number;
      readonly message: string;
    }
  | {
      readonly op: 'enable';
      readonly ruleId: string;
      readonly enabled: boolean;
      readonly seenVersion: number;
      readonly message: string;
    }
  | {
      readonly op: 'save';
      readonly text: string;
      readonly seenVersion: number;
      readonly message: string;
    }
  | {
      readonly op: 'restore';
      readonly revision: string;
      readonly seenVersion: number;
      readonly message: string;
    };

export interface ConflictDialogProps {
  readonly conflict: ConflictState;
  readonly draft: Draft;
  readonly onClose: () => void;
  /** Reaplica el cambio guardado sobre la versión vigente; solo se llama al pulsar el botón. */
  readonly onReapply: () => Promise<void>;
}

/**
 * Diálogo «Conflicto de edición» (`rules._conflict_banner`).
 *
 * El almacén contestó 409: la versión del borrador o el HEAD ya no son los que el operador vio.
 * Nada se ha sobrescrito y el cambio sigue aquí, en dos columnas: lo que se intentó y lo que hay
 * ahora en el borrador. Reaplicarlo es una decisión explícita; descartarlo también. Ni la consola
 * ni el motor reaplican por su cuenta.
 */
export function ConflictDialog({ conflict, draft, onClose, onReapply }: ConflictDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rule = conflict.op === 'add' || conflict.op === 'update' ? conflict.rule : null;
  const current =
    rule === null ? null : (draft.rules.find((candidate) => candidate.id === rule.id) ?? null);
  return (
    <Dialog
      title="Conflicto de edición"
      onClose={onClose}
      testId="conflict"
      actions={
        <>
          <Button
            variant="primary"
            disabled={busy}
            testId="conflict-apply"
            onClick={() => {
              setBusy(true);
              onReapply()
                .then(() => onClose())
                .catch((reason: unknown) => {
                  setError(
                    reason instanceof ApiError ? reason.message : 'No se pudo reaplicar el cambio.',
                  );
                  setBusy(false);
                });
            }}
          >
            {rule === null
              ? `Reintentar sobre la versión ${draft.version}`
              : `Aplicar mi cambio sobre la versión ${draft.version}`}
          </Button>
          <Button onClick={onClose} testId="conflict-drop">
            Descartar mi cambio y seguir con la versión actual
          </Button>
        </>
      }
    >
      <Callout tone="warn">
        {`${conflict.message}. Viste la versión ${conflict.seenVersion} del borrador; ahora es la ${draft.version} (base ${draft.base ?? 'vacía'}).`}
      </Callout>
      {rule === null ? null : (
        <div className={styles.row}>
          <div>
            <p className={styles.muted}>Tu cambio (no aplicado)</p>
            <pre className={styles.json}>{JSON.stringify(rule, null, 2)}</pre>
          </div>
          <div>
            <p className={styles.muted}>Versión actual en el borrador</p>
            <pre className={styles.json}>
              {JSON.stringify(
                current ?? { estado: 'la regla no existe en el borrador actual' },
                null,
                2,
              )}
            </pre>
          </div>
        </div>
      )}
      {error === null ? null : (
        <p className={styles.fieldError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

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
            tourId="history-restore-confirm"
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

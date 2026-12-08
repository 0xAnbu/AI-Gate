import { useId } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import styles from './EmptySelectorAck.module.css';

export interface EmptySelectorAckProps {
  /** Ámbito declarado por el formulario, tal como se enviará al backend. */
  scope: string;
  /** Reconocimiento explícito del operador. */
  acknowledged: boolean;
  onChange: (acknowledged: boolean) => void;
  /** Campo `match` que devolvió el backend al rechazar la regla, si lo hubo. */
  error?: string | undefined;
  /** Código del contrato que acompañó al rechazo (`no_selectors`). */
  code?: string | undefined;
  disabled?: boolean;
}

/**
 * Reconocimiento explícito de una regla sin selectores.
 *
 * Una regla sin selectores cubre **todo** su ámbito. El formulario no decide si
 * eso es admisible: muestra el aviso, recoge el reconocimiento y lo envía como
 * `acknowledge_empty_selector`. Si aun así el backend la rechaza, su `code` y el
 * mensaje del campo se presentan aquí tal cual.
 */
export function EmptySelectorAck({
  scope,
  acknowledged,
  onChange,
  error,
  code,
  disabled = false,
}: EmptySelectorAckProps) {
  const id = useId();
  const scopeLabel = scope.trim() === '' ? 'del ámbito indicado' : scope;
  return (
    <div className={styles.ack}>
      <Alert tone="warning" title="La regla no declara ningún selector">
        <p className={styles.text}>
          Sin selectores, la regla cubre <strong>todo el ámbito</strong> {scopeLabel}. El backend
          exige un reconocimiento explícito antes de aceptarla.
        </p>
        {error ? (
          <p className={styles.backendError}>
            {code ? (
              <>
                código: <code>{code}</code> ·{' '}
              </>
            ) : null}
            {error}
          </p>
        ) : null}
      </Alert>
      <label className={styles.checkbox} htmlFor={`${id}-ack`}>
        <input
          id={`${id}-ack`}
          type="checkbox"
          className={styles.input}
          checked={acknowledged}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          Reconozco que la regla se aplica a todo el ámbito {scopeLabel} y que eso es lo que quiero.
        </span>
      </label>
    </div>
  );
}

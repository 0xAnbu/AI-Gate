import type { ReactNode } from 'react';

import { Tooltip } from '../Tooltip/Tooltip';
import styles from './Form.module.css';

export interface FieldProps {
  /** `id` de la etiqueta; los controles no etiquetables la referencian con `aria-labelledby`. */
  readonly labelId: string;
  /** `id` del control etiquetable (`input`/`select`); la etiqueta lo referencia con `htmlFor`. */
  readonly htmlFor?: string;
  readonly label: string;
  /** Ayuda del campo: se muestra en un `Tooltip`, como el `help=` del baseline. */
  readonly help?: string;
  /** Mensaje de error del campo; su presencia lo marca como inválido. */
  readonly error?: string;
  /** Nota bajo el control, cuando no es un error (p. ej. «solo monitorización»). */
  readonly hint?: string;
  readonly children: ReactNode;
}

/**
 * Envoltorio de un campo: etiqueta, ayuda, control y error.
 *
 * La etiqueta es un `label` de verdad cuando hay un control etiquetable (`htmlFor`); para los
 * controles de grupo (multiselect, intervalo) se publica su `id` y el control la referencia con
 * `aria-labelledby`, que es lo que el navegador admite sin inventar un `label` huérfano.
 */
export function Field({ labelId, htmlFor, label, help, error, hint, children }: FieldProps) {
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        {htmlFor === undefined ? (
          <span className={styles.label} id={labelId}>
            {label}
          </span>
        ) : (
          <label className={styles.label} id={labelId} htmlFor={htmlFor}>
            {label}
          </label>
        )}
        {help === undefined ? null : <Tooltip label={`Ayuda: ${label}`} text={help} />}
      </div>
      {children}
      {error === undefined ? null : (
        <p className={styles.error} role="alert" id={`${labelId}-error`}>
          {/* La marca y la palabra «Error» son la señal visual que no depende del color; van
              ocultas a la tecnología de asistencia para que el texto del mensaje sea exactamente
              el que describe el control (`aria-describedby`). */}
          <span className={styles.errorMark} aria-hidden="true">
            !
          </span>
          <span>
            <strong className={styles.errorWord} aria-hidden="true">
              Error:{' '}
            </strong>
            {error}
          </span>
        </p>
      )}
      {hint === undefined ? null : <p className={styles.hint}>{hint}</p>}
    </div>
  );
}

import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Button } from '../Button/Button';
import { Icon } from '../Icon/Icon';
import styles from './ErrorMessage.module.css';

/** Forma de error que la página compona desde `ApiError` o desde cualquier fallo. */
export interface ErrorMessageDetail {
  message: string;
  /** Código estable del contrato (`csrf_invalid`, `validation_failed`, …). */
  code?: string;
  /** Campo → explicación. */
  fields?: Record<string, string>;
}

export interface ErrorMessageProps {
  error: string | ErrorMessageDetail;
  title?: string;
  /** Reintento explícito; si falta, no se ofrece acción. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Acción alternativa ya construida. */
  action?: ReactNode;
  className?: string;
}

function normalise(error: string | ErrorMessageDetail): ErrorMessageDetail {
  return typeof error === 'string' ? { message: error } : error;
}

/**
 * Mensaje de error legible: texto accionable, código estable y campos
 * afectados. No decide qué hacer con el error ni vuelve a consultar por su
 * cuenta; solo comunica y, si se le pasa `onRetry`, ofrece el gesto.
 */
export function ErrorMessage({
  error,
  title = 'No se pudo completar la consulta',
  onRetry,
  retryLabel = 'Reintentar',
  action,
  className,
}: ErrorMessageProps) {
  const detail = normalise(error);
  const fields = detail.fields ? Object.entries(detail.fields) : [];
  return (
    <div className={cx(styles.error, className)} role="alert">
      <Icon name="ban" size="sm" className={styles.icon} />
      <div className={styles.content}>
        <p className={styles.title}>{title}</p>
        <p className={styles.message}>{detail.message}</p>
        {detail.code ? (
          <p className={styles.code}>
            código: <code>{detail.code}</code>
          </p>
        ) : null}
        {fields.length > 0 ? (
          <ul className={styles.fields} aria-label="Campos afectados">
            {fields.map(([field, explanation]) => (
              <li key={field}>
                <span className={styles.fieldName}>{field}</span>
                <span className={styles.fieldHint}>{explanation}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {onRetry || action ? (
          <div className={styles.actions}>
            {onRetry ? (
              <Button variant="secondary" size="sm" onClick={onRetry} icon="refresh">
                {retryLabel}
              </Button>
            ) : null}
            {action}
          </div>
        ) : null}
      </div>
    </div>
  );
}

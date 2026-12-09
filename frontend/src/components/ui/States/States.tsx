import { cx } from '../../../presentation/cx';
import { Icon } from '../Icon/Icon';
import styles from './States.module.css';

/**
 * Estados de aplicación de la consola.
 *
 * Corresponden a las superficies que el baseline usa para «no hay datos», «esto falló» y «esto
 * este entorno no lo ofrece» (`theme.empty` y `theme.callout` de `theme.py:150-205`). El estado
 * **no soportado** es obligatorio: una funcionalidad sin migrar se declara, no se simula.
 */
export interface NoticeProps {
  readonly title: string;
  readonly detail?: string;
}

/** Carga en curso. El baseline delega en el indicador de Streamlit; aquí es texto con `role`. */
export function LoadingState({ label }: { readonly label: string }) {
  return (
    <p className={styles.loading} role="status">
      {label}
    </p>
  );
}

/** Sin datos que mostrar (`.empty`): borde discontinuo, nunca una tabla vacía. */
export function EmptyState({ title, detail }: NoticeProps) {
  return (
    <div className={styles.empty}>
      <p className={styles.title}>{title}</p>
      {detail === undefined ? null : <p className={styles.detail}>{detail}</p>}
    </div>
  );
}

/** Error de una lectura del contrato (`callout fail`), con su código estable si lo hay. */
export function ErrorState({ title, detail, code }: NoticeProps & { readonly code?: string }) {
  return (
    <div className={cx(styles.callout, styles.fail)} role="alert">
      <Icon name="alert" size={16} />
      <div>
        <p className={styles.title}>{title}</p>
        {detail === undefined ? null : <p className={styles.detail}>{detail}</p>}
        {code === undefined ? null : (
          <p className={styles.code} data-code={code}>
            {code}
          </p>
        )}
      </div>
    </div>
  );
}

/** Funcionalidad todavía no disponible en esta entrega (`callout warn`). */
export function UnsupportedState({ title, detail }: NoticeProps) {
  return (
    <div className={cx(styles.callout, styles.warn)} role="status">
      <Icon name="ban" size={16} />
      <div>
        <p className={styles.title}>{title}</p>
        {detail === undefined ? null : <p className={styles.detail}>{detail}</p>}
      </div>
    </div>
  );
}

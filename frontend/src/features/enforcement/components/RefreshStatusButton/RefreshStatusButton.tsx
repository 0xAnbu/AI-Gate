import { Button } from '../../../../components/ui/Button/Button';
import { Tooltip } from '../../../../components/ui/Tooltip/Tooltip';
import { cx } from '../../../../lib/cx';
import styles from './RefreshStatusButton.module.css';

export interface RefreshStatusButtonProps {
  onRefresh: () => void;
  /** Petición en curso: el botón queda inerte mientras dura. */
  loading: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Consulta el helper ahora mismo.
 *
 * Es la única acción que reconcilia el estado conocido, y por eso es explícita:
 * leer la vista no la dispara. El texto visible dice exactamente qué hace para
 * que nadie confunda «ver el estado» con «preguntar al helper».
 */
export function RefreshStatusButton({
  onRefresh,
  loading,
  disabled = false,
  className,
}: RefreshStatusButtonProps) {
  return (
    <div className={cx(styles.wrapper, className)}>
      <Tooltip label="Consultar no refresca: este POST pregunta al helper en este instante.">
        <Button
          variant="primary"
          icon="refresh"
          loading={loading}
          disabled={disabled}
          onClick={onRefresh}
        >
          Refrescar estado del helper
        </Button>
      </Tooltip>
      <p className={styles.hint}>
        Consultar la página no actualiza nada: el estado mostrado es el último que registró una
        consulta explícita.
      </p>
    </div>
  );
}

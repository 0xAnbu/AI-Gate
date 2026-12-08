import { Alert } from '../../ui/Alert/Alert';
import { Badge } from '../../ui/Badge/Badge';
import styles from './MockBadge.module.css';

export interface MockBadgeProps {
  /** Escenario simulado activo; se nombra para que no haya duda de los datos. */
  scenario: string;
}

/**
 * Aviso permanente de que la consola habla con datos simulados.
 *
 * Es deliberadamente inconfundible y no se puede cerrar: mientras el modo
 * simulado esté activo, cada cifra de la interfaz es inventada y ninguna
 * operación se ejecuta. El texto y el icono acompañan al color, como en el resto
 * del sistema de diseño.
 */
export function MockBadge({ scenario }: MockBadgeProps) {
  return (
    <div className={styles.banner}>
      <Alert
        tone="warning"
        title={
          <span className={styles.title}>
            <span>Modo simulado (MSW)</span>
            <Badge tone="alert" icon="alert">
              escenario {scenario}
            </Badge>
          </span>
        }
      >
        Datos inventados: no hay backend detrás y no se ejecuta ninguna operación real. Para
        trabajar con datos reales usa <code>npm run dev</code> con la API local en marcha.
      </Alert>
    </div>
  );
}

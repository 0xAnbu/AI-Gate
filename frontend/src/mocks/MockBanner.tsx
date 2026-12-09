import styles from './MockBanner.module.css';

export interface MockBannerProps {
  /** Estado simulado activo; se nombra para que no haya duda de qué datos se ven. */
  readonly state: string;
}

/**
 * Aviso permanente de que la consola habla con datos simulados.
 *
 * Es deliberadamente inconfundible y no se puede cerrar: mientras el modo simulado esté activo,
 * cada cifra de la interfaz es inventada, ninguna operación se ejecuta y **nada de lo que se ve
 * acredita enforcement**. Vive fuera del enrutador para que no desaparezca al cambiar de pantalla.
 */
export function MockBanner({ state }: MockBannerProps) {
  return (
    <div className={styles.banner} data-testid="mock-banner" role="status">
      <span className={styles.title}>Modo simulado (MSW)</span>
      <span className={styles.state} data-testid="mock-state">
        {state}
      </span>
      <span className={styles.detail}>
        Datos inventados con la forma del contrato: no hay backend detrás, no se ejecuta ninguna
        operación y esto <strong>no acredita enforcement</strong>. Para datos reales, usa{' '}
        <code>npm run dev</code> con la API local en marcha.
      </span>
    </div>
  );
}

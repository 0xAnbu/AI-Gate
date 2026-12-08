import styles from './Absent.module.css';

/**
 * Celda sin dato (`theme.ABSENT` del baseline).
 *
 * La evidencia ausente se escribe —«sin dato», en cursiva tenue— y no se deja el hueco: un campo
 * vacío no distingue «no hay dato» de «no se pudo leer», y la consola nunca debe sugerir lo
 * segundo cuando ocurre lo primero.
 */
export function Absent({ text = 'sin dato' }: { readonly text?: string }) {
  return <span className={styles.absent}>{text}</span>;
}

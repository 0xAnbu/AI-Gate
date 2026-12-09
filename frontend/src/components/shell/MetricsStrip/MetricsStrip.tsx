import { Icon, type IconName } from '../../ui/Icon/Icon';
import styles from './MetricsStrip.module.css';

export interface MetricCard {
  readonly label: string;
  readonly icon: IconName;
  /** Cifra ya formateada; vacía nunca: si no hay dato, la tarjeta no se pinta. */
  readonly value: string;
  readonly trend?: string;
  readonly note: string;
}

export interface MetricsStripProps {
  readonly cards: readonly MetricCard[];
  /** Anclaje del tutorial; cada vista publica el suyo (`metrics-strip`, `rules-metrics`). */
  readonly tourId?: string;
}

/**
 * Tira de las tres tarjetas principales (`theme.metrics`).
 *
 * Es la misma pieza del baseline: PNG rojo original, distinto recorte y escala por tarjeta (la
 * segunda va volteada en horizontal), cifra de 37 px con tinta recortada sobre la textura y nota
 * de alcance al pie. La cifra solo se dibuja cuando hay cálculo real: no hay tarjeta con guiones.
 */
export function MetricsStrip({ cards, tourId = 'metrics-strip' }: MetricsStripProps) {
  return (
    <section className={styles.metrics} aria-label="Resumen" data-tour-id={tourId}>
      {cards.map((card) => (
        <article key={card.label} className={styles.metric}>
          <div className={styles.top}>
            <span>{card.label}</span>
            <span className={styles.icon}>
              <Icon name={card.icon} size={16} />
            </span>
          </div>
          <div className={styles.bottom}>
            <span className={`textcloth ${styles.number}`}>{card.value}</span>
            {card.trend === undefined ? null : <span className={styles.trend}>{card.trend}</span>}
          </div>
          <div className={styles.note}>{card.note}</div>
        </article>
      ))}
    </section>
  );
}

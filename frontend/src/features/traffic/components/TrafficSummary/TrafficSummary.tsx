import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { cx } from '../../../../lib/cx';
import type { CategoryCount, TrafficFacet } from '../../types';
import styles from './TrafficSummary.module.css';

export interface TrafficSummaryProps {
  /** Recuento por categoría tal como lo agregó el backend. */
  counts: CategoryCount[];
  /** Valores filtrables y sus opciones, calculados por el backend. */
  facets: TrafficFacet[];
  /** Sin monitorización no hay nada que resumir (distinto de «resumen vacío»). */
  available: boolean;
  className?: string;
}

/** Nombres legibles de las dimensiones que publica el backend. */
const DIMENSION_LABELS: Record<string, string> = {
  scope: 'Ámbito',
  category: 'Categoría',
  action: 'Acción',
  rule: 'Regla',
  protocol: 'Protocolo',
  direction: 'Dirección',
};

/**
 * Resumen de la monitorización.
 *
 * No agrega nada: pinta `counts` y `facets` resueltos por el backend. Si la
 * lista de recuentos está vacía, lo dice; si no hay monitorización, lo dice de
 * otra forma, para no confundir «sin tráfico» con «sin consultar».
 */
export function TrafficSummary({ counts, facets, available, className }: TrafficSummaryProps) {
  if (!available) {
    return (
      <EmptyState
        icon="grid"
        title="Todavía no hay resumen"
        description="Los recuentos y las facetas los calcula el backend al monitorizar una fuente."
        className={className}
      />
    );
  }

  const withValues = facets.filter((facet) => facet.values.length > 0);

  return (
    <div className={cx(styles.summary, className)}>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Eventos por categoría</h3>
        {counts.length === 0 ? (
          <p className={styles.empty}>
            El backend no agregó ninguna categoría porque no hubo decisiones.
          </p>
        ) : (
          <ul className={styles.counts} aria-label="Recuento de eventos por categoría">
            {counts.map((count) => (
              <li key={count.category} className={styles.countRow}>
                <span className={styles.countCategory}>{count.category}</span>
                <span className={styles.countTotal}>{count.total}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Facetas publicadas</h3>
        {withValues.length === 0 ? (
          <p className={styles.empty}>El backend no publicó facetas para esta fuente.</p>
        ) : (
          <dl className={styles.facets}>
            {withValues.map((facet) => (
              <div key={facet.dimension} className={styles.facetPair}>
                <dt>{DIMENSION_LABELS[facet.dimension] ?? facet.dimension}</dt>
                <dd>{facet.values.join(' · ')}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </div>
  );
}

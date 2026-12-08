import { Badge } from '../../../../components/ui/Badge/Badge';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import type { ErrorDescription } from '../../../../api/errors';
import { cx } from '../../../../lib/cx';
import type { EvidenceReport, TrafficDecision } from '../../types';
import styles from './EventDetail.module.css';

export interface EventDetailProps {
  /** Decisión elegida en la tabla; `null` mientras no se selecciona ninguna. */
  decision: TrafficDecision | null;
  evidence: EvidenceReport | null;
  evidenceLoading: boolean;
  evidenceError: ErrorDescription | null;
  onRetry: () => void;
  className?: string;
}

/** Marca temporal del evento en forma legible, sin deducir nada si falta. */
function describeTs(ts: number | null): string {
  if (ts === null) return 'sin marca temporal en la evidencia';
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(ts * 1000));
}

/**
 * Detalle de una decisión y las evidencias de clasificación que resuelve el
 * backend en `/traffic/evidence`.
 *
 * La ausencia de evidencias se muestra como ausencia («el backend no devolvió
 * evidencias»), nunca como una clasificación inventada.
 */
export function EventDetail({
  decision,
  evidence,
  evidenceLoading,
  evidenceError,
  onRetry,
  className,
}: EventDetailProps) {
  if (!decision) {
    return (
      <EmptyState
        icon="search"
        title="Ningún evento seleccionado"
        description="Selecciona una fila de la tabla de decisiones para ver su detalle y las evidencias de clasificación."
        className={className}
      />
    );
  }

  return (
    <div className={cx(styles.detail, className)}>
      <dl className={styles.kv}>
        <dt>evento</dt>
        <dd>
          <code className={styles.mono}>{decision.eventId}</code>
        </dd>
        <dt>flujo</dt>
        <dd>
          {decision.endpoint} · {decision.protocol} · {decision.direction}
        </dd>
        <dt>momento</dt>
        <dd>{describeTs(decision.ts)}</dd>
        <dt>categoría</dt>
        <dd>
          <Badge tone="info">{decision.category}</Badge>
        </dd>
        <dt>acción</dt>
        <dd>
          <Badge tone="neutral" icon="shield">
            {decision.action}
          </Badge>
        </dd>
        <dt>base</dt>
        <dd>
          {decision.basis}
          {decision.ruleId ? <code className={styles.mono}> · {decision.ruleId}</code> : null}
        </dd>
        <dt>procedencia</dt>
        <dd>
          {decision.scopeAgent ?? 'sin agente'} ({decision.scopeProvenance})
        </dd>
        <dt>clasificación ML</dt>
        <dd>{decision.mlStatus}</dd>
        <dt>motivo</dt>
        <dd>{decision.reason || 'el backend no declaró motivo'}</dd>
      </dl>

      <section>
        <h3 className={styles.sectionTitle}>Evidencias de clasificación</h3>
        {evidenceLoading ? (
          <Loading inline label="Consultando evidencias" detail="/api/v1/traffic/evidence" />
        ) : evidenceError ? (
          <ErrorMessage
            title="No se pudieron leer las evidencias"
            error={evidenceError}
            onRetry={onRetry}
            retryLabel="Volver a consultar"
          />
        ) : evidence === null || evidence.classes.length === 0 ? (
          <EmptyState
            icon="alert"
            title="Sin evidencias de clasificación"
            description="El backend no devolvió ninguna distinción para este evento. No se deduce ninguna por cuenta propia."
          />
        ) : (
          <ul className={styles.classes}>
            {evidence.classes.map((item) => (
              <li key={`${item.label}-${item.basis}`} className={styles.classItem}>
                <span className={styles.classLabel}>{item.label}</span>
                <span className={styles.classBasis}>
                  {item.basis || 'el backend no declaró la base'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { cx } from '../../../../lib/cx';
import { formatInstant } from '../../../../lib/format';
import type { ErrorDescription } from '../../../../api/errors';
import { presentVerdict, summariseEvidence } from '../../present';
import type { EvidenceSummary } from '../../types';
import styles from './VerificationPanel.module.css';

export interface VerificationPanelProps {
  onRun: () => void;
  running: boolean;
  error: ErrorDescription | null;
  /** Evidencia guardada por la última verificación de esta sesión. */
  evidence: EvidenceSummary | null;
  className?: string;
}

/**
 * Disparo de la verificación independiente.
 *
 * Lanzarla ejecuta las sondas del laboratorio y guarda evidencia. El resultado
 * se presenta con los veredictos que devolvió el backend: guardar la evidencia
 * no significa que la política funcione, y un veredicto negativo se ve como tal.
 */
export function VerificationPanel({
  onRun,
  running,
  error,
  evidence,
  className,
}: VerificationPanelProps) {
  const outcome = evidence ? summariseEvidence(evidence.verdicts) : null;

  return (
    <div className={cx(styles.panel, className)}>
      <p className={styles.intro}>
        La verificación ejecuta las sondas del laboratorio y guarda evidencia firmada por el
        backend. Es un acto explícito y su resultado es evidencia, no un código de éxito.
      </p>

      <Button variant="primary" icon="activity" loading={running} onClick={onRun}>
        Lanzar verificación
      </Button>

      {error ? <ErrorMessage title="No se pudo completar la verificación" error={error} /> : null}

      {evidence && outcome ? (
        <section className={styles.result} aria-label="Resultado de la verificación">
          <header className={styles.resultHead}>
            <Badge tone={outcome.tone} icon={outcome.icon}>
              {outcome.label}
            </Badge>
            <span className={styles.resultId}>
              evidencia <code>{evidence.id}</code>
            </span>
          </header>
          <ul className={styles.verdicts}>
            {evidence.verdicts.map((verdict) => {
              const presentation = presentVerdict(verdict);
              return (
                <li key={`${verdict.port}-${verdict.kind}`} className={styles.verdict}>
                  <Badge tone={presentation.tone} icon={presentation.icon}>
                    {verdict.verdict}
                  </Badge>
                  <span className={styles.verdictPort}>{verdict.port}</span>
                  {verdict.ruleId ? <code className={styles.rule}>{verdict.ruleId}</code> : null}
                  {verdict.missing.length > 0 ? (
                    <span className={styles.missing}>{verdict.missing.join('; ')}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className={styles.meta}>
            {evidence.finishedAt
              ? `terminada el ${formatInstant(evidence.finishedAt)}`
              : 'sin instante de fin'}
            {evidence.revision
              ? ` · revisión ${evidence.revision}`
              : ' · sin revisión correlacionada'}
          </p>
          {evidence.helperError ? (
            <Alert tone="warning" title="El helper no respondió durante la verificación">
              {evidence.helperError}
            </Alert>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

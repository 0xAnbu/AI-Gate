import { Alert } from '../../../../components/ui/Alert/Alert';
import { Button } from '../../../../components/ui/Button/Button';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Input } from '../../../../components/ui/Input/Input';
import { Loading } from '../../../../components/ui/Loading/Loading';
import type { ErrorDescription } from '../../../../api/errors';
import { cx } from '../../../../lib/cx';
import type { MonitorResult } from '../../types';
import styles from './MonitorPanel.module.css';

export interface MonitorPanelProps {
  refValue: string;
  onRefChange: (value: string) => void;
  onRun: () => void;
  /** Sin fuente elegida no hay nada que monitorizar: el botón queda inerte. */
  canRun: boolean;
  running: boolean;
  result: MonitorResult | null;
  error: ErrorDescription | null;
  onRetry: () => void;
  className?: string;
}

/**
 * Disparo de MONITOR y estado de la petición.
 *
 * La `ref` y la fuente viajan en el cuerpo de `POST /api/v1/traffic/monitor`: el
 * navegador no elige qué tráfico entra, solo pide al backend que evalúe esa
 * fuente con esa revisión. Carga, error y «tráfico ausente» se distinguen a
 * simple vista, porque significan cosas distintas.
 */
export function MonitorPanel({
  refValue,
  onRefChange,
  onRun,
  canRun,
  running,
  result,
  error,
  onRetry,
  className,
}: MonitorPanelProps) {
  const empty = result !== null && result.decisions.length === 0;

  return (
    <div className={cx(styles.panel, className)}>
      <div className={styles.form}>
        <Input
          className={styles.field}
          label="Referencia de revisión"
          value={refValue}
          onChange={(event) => onRefChange(event.target.value)}
          hint="`head`, un identificador de revisión publicado o `draft`: el backend resuelve qué significa."
          spellCheck={false}
        />
        <Button
          variant="primary"
          icon="activity"
          onClick={onRun}
          loading={running}
          disabled={!canRun}
        >
          Monitorizar
        </Button>
      </div>

      {running ? (
        <Loading label="Evaluando el tráfico con el motor" detail="/api/v1/traffic/monitor" />
      ) : error ? (
        <ErrorMessage
          title="La monitorización no se completó"
          error={error}
          onRetry={onRetry}
          retryLabel="Volver a monitorizar"
        />
      ) : result === null ? (
        <p className={styles.hint}>
          Elige una fuente y pulsa «Monitorizar» para que el backend evalúe sus eventos.
        </p>
      ) : empty ? (
        <EmptyState
          icon="activity"
          title="Tráfico ausente: la fuente no produjo ninguna decisión"
          description="El backend cargó la fuente pero el motor no evaluó ningún evento. Revisa las notas de la carga antes de dar el tráfico por bueno."
        />
      ) : (
        <p className={styles.identity}>
          <span>
            huella <code>{result.sourceFingerprint}</code>
          </span>
          <span>
            ref <code>{result.refLabel}</code>
            {result.refDigest ? <code> · {result.refDigest}</code> : null}
          </span>
          {result.provenanceKind ? <span>procedencia {result.provenanceKind}</span> : null}
        </p>
      )}

      {result !== null && result.notes.length > 0 ? (
        <Alert tone="info" title="Notas de la carga">
          <ul className={styles.notes}>
            {result.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
    </div>
  );
}

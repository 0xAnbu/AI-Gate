import { Badge } from '../../../../components/ui/Badge/Badge';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Select } from '../../../../components/ui/Select/Select';
import type { ErrorDescription } from '../../../../api/errors';
import { cx } from '../../../../lib/cx';
import type { ReplayView } from '../../types';
import styles from './ReplayControls.module.css';

export interface ReplayControlsProps {
  offset: number;
  speed: number;
  onOffset: (offset: number) => void;
  onSpeed: (speed: number) => void;
  view: ReplayView | null;
  loading: boolean;
  error: ErrorDescription | null;
  onRetry: () => void;
  /** Sin fuente elegida no hay reproducción posible. */
  available: boolean;
  className?: string;
}

const SPEEDS = ['0.5', '1', '2', '4'];

const SPEED_OPTIONS = SPEEDS.map((value) => ({ value, label: `${value}×` }));

/** Fracción 0..1 que publica el backend, en porcentaje legible. */
function percent(position: number): string {
  return `${Math.round(Math.max(0, Math.min(1, position)) * 100)} %`;
}

/**
 * Controles de reproducción temporal.
 *
 * La posición y la velocidad viajan a `GET /api/v1/traffic/replay`; el fotograma
 * visible lo decide el backend y aquí solo se representa (`revealed`, duración,
 * eventos sin marca temporal y fin de la línea temporal).
 */
export function ReplayControls({
  offset,
  speed,
  onOffset,
  onSpeed,
  view,
  loading,
  error,
  onRetry,
  available,
  className,
}: ReplayControlsProps) {
  return (
    <div className={cx(styles.replay, className)}>
      <div className={styles.controls}>
        <div className={styles.sliderField}>
          <label className={styles.sliderLabel} htmlFor="traffic-replay-offset">
            Posición de la reproducción
          </label>
          <input
            id="traffic-replay-offset"
            className={styles.slider}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={offset}
            disabled={!available}
            aria-label="Posición de la reproducción sobre la línea temporal"
            aria-valuetext={percent(offset)}
            onChange={(event) => onOffset(Number(event.target.value))}
          />
        </div>
        <Select
          className={styles.speed}
          label="Velocidad"
          options={SPEED_OPTIONS}
          value={String(speed)}
          onChange={(value) => onSpeed(Number(value))}
          disabled={!available}
        />
      </div>

      {!available ? (
        <EmptyState
          icon="activity"
          title="Elige una fuente para reproducir su línea temporal"
          description="La reproducción la resuelve el backend sobre la fuente monitorizada; sin fuente no hay fotograma."
        />
      ) : loading ? (
        <Loading inline label="Pidiendo el fotograma" detail="/api/v1/traffic/replay" />
      ) : error ? (
        <ErrorMessage
          title="No se pudo reproducir la línea temporal"
          error={error}
          onRetry={onRetry}
          retryLabel="Volver a pedir el fotograma"
        />
      ) : view ? (
        <>
          <dl className={styles.kv}>
            <dt>posición</dt>
            <dd>{percent(view.position)}</dd>
            <dt>revelados</dt>
            <dd>
              {view.revealed.length} de {view.total}
            </dd>
            <dt>duración de la fuente</dt>
            <dd>{view.duration.toFixed(2)} s</dd>
            <dt>sin marca temporal</dt>
            <dd>{view.untimed}</dd>
            <dt>estado</dt>
            <dd>
              {view.done ? (
                <Badge tone="allow" icon="check">
                  línea temporal completa
                </Badge>
              ) : (
                <Badge tone="info">en curso</Badge>
              )}
            </dd>
          </dl>
          {view.revealed.length === 0 ? (
            <p className={styles.revealed}>
              El backend no reveló ningún evento en esta posición todavía.
            </p>
          ) : (
            <ul className={styles.revealed} aria-label="Eventos revelados en esta posición">
              {view.revealed.map((decision) => (
                <li key={decision.eventId}>
                  <code>{decision.eventId}</code> · {decision.category} · {decision.action}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import type { Decision } from '../../api/decisions';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState } from '../../components/ui/States/States';
import {
  actionTone,
  COLUMNS,
  DEFAULT_SPEED,
  replayFrame,
  replayPosition,
  SPEEDS,
  when,
} from '../../presentation/traffic';
import { revisionLabel } from '../../presentation/execution';
import styles from './TraficoPage.module.css';

export interface ReplayPanelProps {
  /** Fuente cargada: el replay solo la presenta, nunca la aplica. */
  readonly sourceLabel: string;
  readonly sourceFingerprint: string | null;
  readonly decisions: readonly Decision[];
}

function cell(decision: Decision): ReactNode[] {
  return rowCells(
    when(decision.ts),
    decision.flow.origHost ?? <Absent />,
    decision.flow.respHost ?? <Absent />,
    decision.flow.proto ?? <Absent />,
    <Badge key={decision.eventId} tone={actionTone(decision.action)}>
      {decision.action}
    </Badge>,
    decision.ruleId ?? 'por defecto',
    decision.scope.agent ?? 'sin agente',
    decision.observed.domain ?? <Absent />,
    decision.observed.category ?? 'sin evidencia',
    decision.ml.score === null ? (
      <Absent text={decision.ml.status} />
    ) : (
      decision.ml.score.toFixed(3)
    ),
    decision.flow.direction ?? 'sin dato',
    revisionLabel(decision.revision),
  );
}

/**
 * Panel «Replay histórico» (`traffic._replay`).
 *
 * Reproduce el orden y las separaciones de los timestamps de la fuente cargada. Alimenta
 * MONITOR y nunca APPLY: los botones no envían ninguna petición de escritura, solo mueven el
 * reloj del fotograma. La velocidad se lee del selector y el estado (`reproduciendo`, `en pausa`,
 * `terminado`) se publica con texto además de color.
 */
export function ReplayPanel({ sourceLabel, sourceFingerprint, decisions }: ReplayPanelProps) {
  const [playing, setPlaying] = useState(false);
  const [offset, setOffset] = useState(0);
  const [started, setStarted] = useState<number | null>(null);
  const [speedLabel, setSpeedLabel] = useState(DEFAULT_SPEED);
  // Reloj del fotograma: se muestrea cada segundo mientras se reproduce (el `run_every=1.0`
  // del baseline) y en cada pulsación. Nunca es una fuente de verdad del dominio.
  const [now, setNow] = useState(() => performance.now());

  // Otra fuente es otro replay: se vuelve al instante 0, como al cambiar `rp_source`.
  useEffect(() => {
    setPlaying(false);
    setOffset(0);
    setStarted(null);
  }, [sourceFingerprint]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [playing]);

  const speed = SPEEDS[speedLabel] ?? 5;
  const position = replayPosition(started, offset, speed, now);
  const frame = useMemo(() => replayFrame(decisions, position), [decisions, position]);
  const finished = frame.done;

  useEffect(() => {
    if (playing && frame.done) {
      setPlaying(false);
      setOffset(frame.duration);
      setStarted(null);
    }
  }, [playing, frame.done, frame.duration]);

  const status = playing ? 'reproduciendo' : finished ? 'terminado' : 'en pausa';
  const revealed = frame.revealed.slice(-8).reverse();

  return (
    <Panel
      title="Replay histórico"
      subtitle="Reproduce el orden e intervalos de los timestamps; alimenta MONITOR, nunca APPLY"
      testId="panel-events-replay"
    >
      <div className={styles.replayRow}>
        <Button
          variant="primary"
          icon="activity"
          disabled={playing}
          onClick={() => {
            setPlaying(true);
            setStarted(performance.now());
            setNow(performance.now());
          }}
          testId="rp-start"
        >
          Iniciar
        </Button>
        <Button
          disabled={!playing}
          onClick={() => {
            setOffset(position);
            setPlaying(false);
            setStarted(null);
          }}
          testId="rp-pause"
        >
          Pausar
        </Button>
        <Button
          onClick={() => {
            setPlaying(false);
            setOffset(0);
            setStarted(null);
          }}
          testId="rp-reset"
        >
          Reiniciar
        </Button>
        <div className={styles.replaySpeed}>
          <Select
            label="Velocidad"
            testId="rp-speed"
            value={speedLabel}
            onChange={setSpeedLabel}
            options={Object.keys(SPEEDS).map((label) => ({ value: label, label }))}
          />
        </div>
      </div>
      <KeyValue
        testId="replay-summary"
        rows={[
          { label: 'Origen', value: `histórico · ${sourceLabel}` },
          {
            label: 'Estado',
            value: (
              <Badge tone={playing ? 'ok' : 'info'} dot={false}>
                {status}
              </Badge>
            ),
          },
          {
            label: 'Tiempo reproducido',
            value: `${Math.min(position, frame.duration).toFixed(1)} s de ${frame.duration.toFixed(
              1,
            )} s (velocidad ${speedLabel})`,
          },
          {
            label: 'Flujos reproducidos',
            value:
              `${frame.revealed.length} de ${decisions.length - frame.untimed}` +
              (frame.untimed === 0 ? '' : ` · ${frame.untimed} sin timestamp`),
          },
          { label: 'Modo', value: 'MONITOR sobre replay: sin cambios en el firewall' },
        ]}
      />
      {revealed.length === 0 ? (
        <EmptyState title="Replay en el instante 0: pulsa Iniciar para reproducir la fuente." />
      ) : (
        <DataTable
          label="Últimos flujos reproducidos"
          columns={COLUMNS}
          rows={revealed.map(cell)}
          maxHeight="none"
        />
      )}
    </Panel>
  );
}

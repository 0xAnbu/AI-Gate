import { useEffect, useState, type ReactNode } from 'react';

import type { Decision } from '../../api/decisions';
import type { MonitorSelection, SeenIdentity } from '../../api/traffic';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/States/States';
import { useReplayFrame } from '../../hooks/useTraffic';
import {
  actionTone,
  COLUMNS,
  DEFAULT_SPEED,
  replayPosition,
  SPEEDS,
  when,
} from '../../presentation/traffic';
import { revisionLabel } from '../../presentation/execution';
import { codeOf, messageOf } from '../../presentation/errorText';
import styles from './TraficoPage.module.css';

export interface ReplayPanelProps {
  /** Fuente cargada: el replay solo la presenta, nunca la aplica. */
  readonly sourceLabel: string;
  /** Selección vigente de la consola: con ella se pide el fotograma al servidor. */
  readonly selection: MonitorSelection | null;
  /** Eventos evaluados por MONITOR, solo para el total del pie. */
  readonly total: number;
  /**
   * Identidad del cálculo de MONITOR que el operador está viendo. Viaja con cada petición de
   * fotograma para que el servidor conteste `stale` si la fuente o la revisión cambiaron: la
   * vigencia la decide el backend, no una comparación del navegador.
   */
  readonly seen: SeenIdentity | null;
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
 * El **fotograma lo decide el servidor** (`GET /traffic/replay`): qué eventos son visibles en cada
 * instante, la duración de la fuente y los eventos sin `ts` llegan ya resueltos, y el cliente no
 * los reordena ni los reinterpreta. Aquí solo vive el reloj de pared de la reproducción —el
 * `offset` acumulado y la velocidad— que se muestrea cada segundo, como el `run_every=1.0` del
 * baseline. Alimenta MONITOR y nunca APPLY: ningún botón envía una petición de escritura.
 */
export function ReplayPanel({ sourceLabel, selection, total, seen }: ReplayPanelProps) {
  const [playing, setPlaying] = useState(false);
  const [offset, setOffset] = useState(0);
  const [started, setStarted] = useState<number | null>(null);
  const [speedLabel, setSpeedLabel] = useState(DEFAULT_SPEED);
  // Reloj del fotograma: se muestrea cada segundo mientras se reproduce (el `run_every=1.0` del
  // baseline) y en cada pulsación. Nunca es una fuente de verdad del dominio.
  const [now, setNow] = useState(() => performance.now());

  // Otra fuente es otro replay: se vuelve al instante 0, como al cambiar `rp_source`.
  useEffect(() => {
    setPlaying(false);
    setOffset(0);
    setStarted(null);
  }, [selection?.sourceId]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [playing]);

  const speed = SPEEDS[speedLabel] ?? 5;
  const position = Math.round(replayPosition(started, offset, speed, now) * 1000) / 1000;
  const replay = useReplayFrame(selection, position, speed, seen);
  const frame = replay.data ?? null;
  const finished = frame?.done === true;

  useEffect(() => {
    if (playing && frame?.done === true) {
      setPlaying(false);
      setOffset(frame.duration);
      setStarted(null);
    }
  }, [playing, frame]);

  const status = playing ? 'reproduciendo' : finished ? 'terminado' : 'en pausa';
  const revealed = (frame?.revealed ?? []).slice(-8).reverse();

  return (
    <Panel
      title="Replay histórico"
      subtitle="Reproduce el orden e intervalos de los timestamps; alimenta MONITOR, nunca APPLY"
      testId="panel-events-replay"
      tourId="replay-panel"
    >
      <div className={styles.replayRow} data-tour-id="replay-controls">
        <Button
          variant="primary"
          icon="play"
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
          icon="pause"
          disabled={!playing}
          onClick={() => {
            setOffset(position);
            setPlaying(false);
            setStarted(null);
            setNow(performance.now());
          }}
          testId="rp-pause"
        >
          Pausar
        </Button>
        <Button
          icon="replay"
          onClick={() => {
            setPlaying(false);
            setOffset(0);
            setStarted(null);
            setNow(performance.now());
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
            value: `${Math.min(position, frame?.duration ?? 0).toFixed(1)} s de ${(
              frame?.duration ?? 0
            ).toFixed(1)} s (velocidad ${speedLabel})`,
          },
          {
            label: 'Flujos reproducidos',
            value:
              `${frame?.revealed.length ?? 0} de ${total - (frame?.untimed ?? 0)}` +
              (frame === null || frame.untimed === 0 ? '' : ` · ${frame.untimed} sin timestamp`),
          },
          { label: 'Modo', value: 'MONITOR sobre replay: sin cambios en el firewall' },
        ]}
      />
      {replay.isError ? (
        <ErrorState
          title="No se pudo leer el fotograma del replay"
          detail={messageOf(replay.error)}
          code={codeOf(replay.error)}
        />
      ) : frame === null ? (
        <LoadingState label="Consultando el fotograma del replay…" />
      ) : revealed.length === 0 ? (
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

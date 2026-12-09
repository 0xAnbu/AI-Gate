import { useEffect, useRef } from 'react';

import type { MonitorSelection, SeenIdentity } from '../../api/traffic';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { Select } from '../../components/ui/Form/Select';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/States/States';
import { useReplay } from '../../hooks/useReplay';
import { useReplayFrame } from '../../hooks/useTraffic';
import { COLUMNS, SPEEDS } from '../../presentation/traffic';
import { codeOf, messageOf } from '../../presentation/errorText';
import { decisionRowCells } from './decisionRow';
import styles from './TraficoPage.module.css';

export interface ReplayPanelProps {
  /**
   * El servidor contestó `stale` al fotograma: el cálculo del que salió ya no es el vigente.
   *
   * Se avisa **una vez por instancia de error** (no en cada fotograma) para que la vista relea la
   * identidad vigente y el panel se recalcule contra la revisión nueva; si no, el aviso de
   * obsolescencia se queda clavado aunque el cálculo se pueda rehacer.
   */
  readonly onStale: () => void;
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

/**
 * Panel «Replay histórico» (`traffic._replay`).
 *
 * El **fotograma lo decide el servidor** (`GET /traffic/replay`): qué eventos son visibles en cada
 * instante, la duración de la fuente y los eventos sin `ts` llegan ya resueltos, y el cliente no
 * los reordena ni los reinterpreta. Aquí solo vive el reloj de pared de la reproducción —el
 * `offset` acumulado y la velocidad— que se muestrea cada segundo, como el `run_every=1.0` del
 * baseline. Alimenta MONITOR y nunca APPLY: ningún botón envía una petición de escritura.
 */
export function ReplayPanel({ sourceLabel, selection, total, seen, onStale }: ReplayPanelProps) {
  const replayClock = useReplay({ sourceKey: selection?.sourceId ?? null });
  const { playing, position, speed, speedLabel } = replayClock;
  const replay = useReplayFrame(selection, position, speed, seen);
  const frame = replay.data ?? null;
  const finished = frame?.done === true;

  // Un `stale` se avisa **una vez por identidad de cálculo**: la clave es la del cálculo que se
  // está pidiendo, no el fotograma. Sin esta guarda, cada fotograma nuevo vuelve a entrar en error
  // y volvería a invalidar la identidad del cálculo en cada segundo de reproducción.
  const staleKey =
    replay.isError && codeOf(replay.error) === 'stale'
      ? `${seen?.sourceFingerprint ?? ''}|${seen?.refDigest ?? ''}`
      : null;
  const reportedStale = useRef<string | null>(null);
  useEffect(() => {
    if (staleKey === null || reportedStale.current === staleKey) return;
    reportedStale.current = staleKey;
    onStale();
  }, [staleKey, onStale]);

  // El fotograma servido marca el final: el reloj se detiene en la duración de la fuente.
  const finish = replayClock.finish;
  useEffect(() => {
    if (playing && frame?.done === true) finish(frame.duration);
  }, [playing, frame, finish]);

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
          onClick={replayClock.start}
          testId="rp-start"
        >
          Iniciar
        </Button>
        <Button icon="pause" disabled={!playing} onClick={replayClock.pause} testId="rp-pause">
          Pausar
        </Button>
        <Button icon="replay" onClick={replayClock.reset} testId="rp-reset">
          Reiniciar
        </Button>
        <div className={styles.replaySpeed}>
          <Select
            label="Velocidad"
            testId="rp-speed"
            value={speedLabel}
            onChange={replayClock.setSpeed}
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
          rows={revealed.map(decisionRowCells)}
          maxHeight="none"
        />
      )}
    </Panel>
  );
}

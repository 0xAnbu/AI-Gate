import { useState } from 'react';

import { Card } from '../../components/ui/Card/Card';
import { describeError } from '../../api/errors';
import type { MonitorRequest } from '../../features/traffic/api';
import { DecisionsTable } from '../../features/traffic/components/DecisionsTable/DecisionsTable';
import { EventDetail } from '../../features/traffic/components/EventDetail/EventDetail';
import { MonitorPanel } from '../../features/traffic/components/MonitorPanel/MonitorPanel';
import { ReplayControls } from '../../features/traffic/components/ReplayControls/ReplayControls';
import { SourcePicker } from '../../features/traffic/components/SourcePicker/SourcePicker';
import { TrafficSummary } from '../../features/traffic/components/TrafficSummary/TrafficSummary';
import {
  useSources,
  useTrafficEvidence,
  useTrafficMonitor,
  useTrafficReplay,
  useUploadSource,
} from '../../features/traffic/hooks/useTraffic';
import styles from './TrafficPage.module.css';

/**
 * Vista de tráfico: fuentes publicadas, MONITOR de una fuente, decisiones con su
 * detalle y reproducción temporal.
 *
 * Solo compone: cada dato llega por el hook que habla con el contrato y cada
 * componente del kit se limita a presentarlo. Ningún filtro, recuento ni faceta
 * se calcula aquí; cuando el backend publica uno, se pinta tal cual.
 */
export function TrafficPage() {
  const sources = useSources();
  const upload = useUploadSource();
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [ref, setRef] = useState('head');
  const [request, setRequest] = useState<MonitorRequest | null>(null);
  const [eventId, setEventId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [speed, setSpeed] = useState(1);

  const monitor = useTrafficMonitor(request);
  const result = monitor.data ?? null;
  const decisions = result?.decisions ?? [];
  const selected = decisions.find((decision) => decision.eventId === eventId) ?? null;
  const evidence = useTrafficEvidence(
    selected && request ? request.sourceId : null,
    selected ? selected.eventId : null,
  );
  const replay = useTrafficReplay(sourceId ? { sourceId, offset, speed } : null);

  const selectSource = (id: string) => {
    setSourceId(id);
    setRequest(null);
    setEventId(null);
  };

  const runMonitor = () => {
    if (!sourceId) return;
    const next: MonitorRequest = { sourceId, ref: ref.trim() || 'head' };
    setEventId(null);
    if (request && request.sourceId === next.sourceId && request.ref === next.ref) {
      void monitor.refetch();
      return;
    }
    setRequest(next);
  };

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className="eyebrow">Tráfico</p>
        <h1 className={styles.heroTitle}>Monitorización de tráfico</h1>
        <p className={styles.heroSub}>
          Fuentes que el servidor declara, evaluación de sus eventos y evidencias de clasificación.
          El backend resuelve la semántica —filtros, agregación, procedencia y vigencia— y esta
          pantalla solo representa lo que publica.
        </p>
      </header>

      <div className={styles.grid}>
        <Card
          title="Fuentes"
          subtitle="GET /api/v1/sources · POST /api/v1/sources/upload"
          surface="panel-side"
        >
          <SourcePicker
            sources={sources.data ?? []}
            selectedId={sourceId}
            onSelect={selectSource}
            loading={sources.isPending}
            error={sources.isError ? describeError(sources.error) : null}
            onRetry={() => void sources.refetch()}
            onUpload={(file) => upload.mutate(file)}
            uploading={upload.isPending}
            uploadError={upload.isError ? describeError(upload.error) : null}
            accepted={upload.data ?? null}
          />
        </Card>

        <Card title="Monitorización" subtitle="POST /api/v1/traffic/monitor" surface="panel-side">
          <MonitorPanel
            refValue={ref}
            onRefChange={setRef}
            onRun={runMonitor}
            canRun={sourceId !== null}
            running={monitor.isFetching}
            result={result}
            error={monitor.isError ? describeError(monitor.error) : null}
            onRetry={runMonitor}
          />
        </Card>
      </div>

      <Card
        title="Resumen"
        subtitle="Recuentos por categoría y facetas tal como los calcula el backend"
      >
        <TrafficSummary
          counts={result?.counts ?? []}
          facets={result?.facets ?? []}
          available={result !== null}
        />
      </Card>

      <Card
        title="Decisiones"
        subtitle="Cada evento con la acción del motor, la procedencia del ámbito y sus motivos"
      >
        <DecisionsTable
          decisions={decisions}
          selectedEventId={eventId}
          onSelect={setEventId}
          loading={monitor.isFetching}
          error={monitor.isError ? describeError(monitor.error) : null}
          onRetry={runMonitor}
          available={result !== null}
        />
      </Card>

      <Card title="Detalle del evento" subtitle="GET /api/v1/traffic/evidence">
        <EventDetail
          decision={selected}
          evidence={evidence.data ?? null}
          evidenceLoading={evidence.isFetching}
          evidenceError={evidence.isError ? describeError(evidence.error) : null}
          onRetry={() => void evidence.refetch()}
        />
      </Card>

      <Card title="Reproducción" subtitle="GET /api/v1/traffic/replay">
        <ReplayControls
          offset={offset}
          speed={speed}
          onOffset={setOffset}
          onSpeed={setSpeed}
          view={replay.data ?? null}
          loading={replay.isFetching}
          error={replay.isError ? describeError(replay.error) : null}
          onRetry={() => void replay.refetch()}
          available={sourceId !== null}
        />
      </Card>
    </div>
  );
}

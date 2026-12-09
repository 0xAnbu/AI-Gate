import type { Decision } from '../../api/decisions';
import type { MonitorSelection, SeenIdentity } from '../../api/traffic';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { Expander } from '../../components/ui/Expander/Expander';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { ErrorState, LoadingState } from '../../components/ui/States/States';
import { useEvidence } from '../../hooks/useTraffic';
import { codeOf, messageOf } from '../../presentation/errorText';
import { actionTone, classThreshold, endpoint, when } from '../../presentation/traffic';
import { revisionLabel } from '../../presentation/execution';
import styles from './TraficoPage.module.css';

export interface DetailPanelProps {
  readonly decision: Decision;
  /** Selección con la que se evaluó el evento: con ella se piden sus distinciones al servidor. */
  readonly selection: MonitorSelection | null;
  /** Identidad del cálculo que el operador está viendo (`stale` si ya no vale). */
  readonly seen: SeenIdentity | null;
}

/**
 * Panel «Detalle del evento» (`traffic._detail`).
 *
 * Dos columnas: a la izquierda la evidencia determinista (evento, flujo, ámbito, ML, clases de
 * evidencia) y a la derecha la decisión (base, regla ganadora, motivo, desplazadas, evidencia
 * ausente, traducibilidad) y la traza completa en un desplegable. Nada de esto escribe en la red:
 * un evento histórico nunca se asocia a un filtro instalado después.
 */
export function DetailPanel({ decision, selection, seen }: DetailPanelProps) {
  const evidence = useEvidence(selection, decision.eventId, seen);
  const flow = decision.flow;
  const observed = decision.observed;
  const enforcement = decision.enforcement;
  const sessionIds = [flow.sessionId, flow.flowIndex, flow.uid].filter(
    (value): value is string | number => value !== null,
  );

  return (
    <Panel
      title="Detalle del evento"
      subtitle="Evidencia, regla, revisión y motivo"
      testId="panel-events-detail"
      tourId="detail-panel"
    >
      <div className={styles.detailGrid}>
        <div className={styles.detailColumn}>
          <SectionTitle>Evidencia determinista</SectionTitle>
          <KeyValue
            rows={[
              { label: 'Evento', value: <code className={styles.code}>{decision.eventId}</code> },
              {
                label: 'Fuente',
                value: `${decision.origin.kind}: ${decision.origin.source}`,
              },
              { label: 'Momento', value: when(decision.ts) },
              { label: 'Origen', value: endpoint(flow.origHost, flow.origPort) ?? <Absent /> },
              { label: 'Destino', value: endpoint(flow.respHost, flow.respPort) ?? <Absent /> },
              { label: 'Transporte', value: flow.proto ?? <Absent /> },
              { label: 'Dirección', value: flow.direction ?? <Absent /> },
              {
                label: 'SNI / Host',
                // Texto del baseline: un nombre ausente se escribe «—», no se deja en blanco.
                value: `${observed.sni ?? '—'} / ${observed.httpHost ?? '—'}`,
              },
              { label: 'Servicio Zeek', value: observed.service.join(', ') || <Absent /> },
              // `theme.cell` del baseline: la categoría ausente se declara «sin dato», igual que el
              // resto de huecos de evidencia del detalle.
              { label: 'Categoría', value: observed.category ?? 'sin dato' },
              {
                label: 'Ámbito',
                value: `${decision.scope.agent ?? 'sin agente'} · ${decision.scope.provenance}`,
              },
              { label: 'Evidencia de ámbito', value: decision.scope.evidence || <Absent /> },
              {
                label: 'Sesión / flujo / uid',
                value: sessionIds.length === 0 ? <Absent /> : sessionIds.join(' · '),
              },
            ]}
          />
          <SectionTitle>Evidencia ML</SectionTitle>
          <KeyValue
            testId="detail-ml"
            rows={[
              { label: 'Estado', value: decision.ml.status },
              {
                label: 'Score',
                value: decision.ml.score === null ? <Absent /> : decision.ml.score.toFixed(4),
              },
              { label: 'Clase / umbral', value: classThreshold(decision) ?? <Absent /> },
              { label: 'Modelo', value: decision.ml.modelVersion ?? <Absent /> },
              { label: 'Motivo', value: decision.ml.reason ?? <Absent /> },
            ]}
          />
          <SectionTitle>Clasificación de la evidencia</SectionTitle>
          {/*
            Las distinciones del maestro §2 las resuelve el servidor para este evento y esta
            selección (`GET /traffic/evidence`): la consola las pinta, no las deduce. Sin resultado
            todavía se dice que se está consultando; si la lectura falla se declara con su código.
          */}
          {evidence.isError ? (
            <>
              <ErrorState
                title="No se pudo leer la evidencia del evento"
                detail={messageOf(evidence.error)}
                code={codeOf(evidence.error)}
              />
              {/*
                Reintento **explícito**: la consola no repite lecturas a ciegas, pero un fallo
                transitorio de esta lectura dejaría el detalle incompleto hasta volver a
                inspeccionar el evento. El botón repite solo esta petición, con la misma selección
                y el mismo evento.
              */}
              <Button
                icon="refresh"
                testId="evidence-retry"
                disabled={evidence.isFetching}
                onClick={() => void evidence.refetch()}
              >
                {evidence.isFetching ? 'Reintentando…' : 'Reintentar evidencia'}
              </Button>
            </>
          ) : evidence.data === undefined ? (
            <LoadingState label="Consultando la evidencia del evento…" />
          ) : evidence.data.classes.length === 0 ? (
            <Absent text="sin distinciones publicadas" />
          ) : (
            <DataTable
              testId="detail-evidence"
              label="Clasificación de la evidencia"
              columns={['Distinción', 'Procedencia']}
              rows={evidence.data.classes.map((item) => [item.className, item.basis])}
              wrap
              maxHeight="none"
            />
          )}
        </div>
        <div className={styles.detailColumn}>
          <SectionTitle>Decisión</SectionTitle>
          <KeyValue
            rows={[
              {
                label: 'Decisión',
                value: <Badge tone={actionTone(decision.action)}>{decision.action}</Badge>,
              },
              { label: 'Base', value: decision.basis },
              { label: 'Regla ganadora', value: decision.ruleId ?? <Absent /> },
              { label: 'Revisión', value: revisionLabel(decision.revision) },
              { label: 'Motivo', value: decision.reason },
              {
                label: 'Sería sin la duda',
                value:
                  decision.wouldBe === null ? (
                    <Absent />
                  ) : (
                    `${decision.wouldBe.action} (${decision.wouldBe.ruleId ?? 'por defecto'})`
                  ),
              },
            ]}
          />
          {decision.overridden.length === 0 ? null : (
            <>
              <SectionTitle>Desplazadas por precedencia</SectionTitle>
              <DataTable
                label="Desplazadas por precedencia"
                columns={['Regla', 'Tipo', 'Acción', 'Prioridad', 'Perdió frente a']}
                rows={decision.overridden.map((entry) => [
                  entry.ruleId,
                  entry.kind,
                  <Badge key={entry.ruleId} tone={actionTone(entry.action)}>
                    {entry.action}
                  </Badge>,
                  entry.priority === null ? <Absent /> : `${entry.priority}`,
                  entry.lostTo,
                ])}
                maxHeight="none"
              />
            </>
          )}
          {decision.missingEvidence.length === 0 ? null : (
            <>
              <SectionTitle>Evidencia ausente</SectionTitle>
              <DataTable
                label="Evidencia ausente"
                columns={['Regla', 'Campos', 'Cambia la acción', 'Exige REVIEW']}
                rows={decision.missingEvidence.map((entry) => [
                  entry.ruleId,
                  entry.fields.join(', '),
                  entry.changesAction ? 'sí' : 'no',
                  entry.requiresReview ? 'sí' : 'no',
                ])}
                maxHeight="none"
              />
            </>
          )}
          <SectionTitle>Traducibilidad y aplicación</SectionTitle>
          <KeyValue
            rows={[
              {
                label: 'Traducible',
                value: (
                  <Badge tone={enforcement.translatable ? 'info' : 'warn'} dot={false}>
                    {enforcement.translatable ? 'sí' : 'no'}
                  </Badge>
                ),
              },
              { label: 'Significado', value: enforcement.meaning || <Absent /> },
              { label: 'Estado', value: `${enforcement.state} (sin efecto de red)` },
              {
                label: 'Resultado de aplicación',
                value:
                  'no correlacionable: evento histórico observado antes de cualquier filtro; la aplicación solo afecta a conexiones nuevas posteriores',
              },
            ]}
          />
          {enforcement.impediments.length === 0 ? null : (
            <DataTable
              label="Impedimentos y limitaciones"
              columns={['Impedimentos y limitaciones']}
              rows={enforcement.impediments.map((item) => [item])}
              wrap
              maxHeight="none"
            />
          )}
        </div>
      </div>
      <Expander
        summary="Traza de evaluación (resultado por regla hasta la ganadora)"
        testId="trace"
      >
        <pre className={styles.json}>{JSON.stringify(decision.trace, null, 2)}</pre>
      </Expander>
    </Panel>
  );
}

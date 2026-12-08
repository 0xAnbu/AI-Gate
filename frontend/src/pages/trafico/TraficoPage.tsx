import { summariseMonitor, type MonitorSummary } from '../../api/traffic';
import { Button } from '../../components/ui/Button/Button';
import { Chip } from '../../components/ui/Chip/Chip';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnsupportedState,
} from '../../components/ui/States/States';
import { MetricsStrip, type MetricCard } from '../../components/shell/MetricsStrip/MetricsStrip';
import { PageFooter } from '../../components/shell/PageFooter/PageFooter';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';
import { PageHero } from '../../components/shell/PageHero/PageHero';
import { useExecutionContext } from '../../hooks/useSystem';
import { useMonitor, useSources } from '../../hooks/useTraffic';
import { codeOf, messageOf } from '../../presentation/errorText';
import { executionTone, revisionLabel } from '../../presentation/execution';
import { pickSource, sourceChipLabel } from '../../presentation/source';

/** Las tres tarjetas de la tira de resumen, con las cifras que publica el motor. */
function metricCards(summary: MonitorSummary): MetricCard[] {
  return [
    {
      label: 'FLUJOS OBSERVADOS',
      icon: 'activity',
      value: `${summary.events}`,
      trend: `${summary.decisions} filtrados`,
      note: 'flujos completados',
    },
    {
      label: 'DECISIONES BLOCK',
      icon: 'ban',
      value: `${summary.actions.BLOCK ?? 0}`,
      trend: `${summary.actions.ALLOW ?? 0} ALLOW`,
      note: 'decisión de política, no bloqueo efectivo',
    },
    {
      label: 'REVIEW / ALERT',
      icon: 'alert',
      value: `${summary.actions.REVIEW ?? 0} / ${summary.actions.ALERT ?? 0}`,
      trend: `revisión ${revisionLabel(summary.revision)}`,
      note: 'requieren atención del operador',
    },
  ];
}

/**
 * Vista **Tráfico** (`traffic.render`).
 *
 * Entrega actual: cabecera con sus chips, resumen de MONITOR con cifras reales y los estados de
 * carga, vacío, error y «no disponible». La tabla de decisiones, los filtros por faceta, el
 * detalle del evento y el replay todavía no están migrados y **se declaran** como tales: no se
 * pinta ni una fila de mentira.
 */
export function TraficoPage() {
  const sources = useSources();
  const source = pickSource(sources.data ?? []);
  const monitor = useMonitor(source?.id ?? null);
  const execution = useExecutionContext();
  const summary = monitor.data === undefined ? null : summariseMonitor(monitor.data);

  const chips = (
    <>
      <Chip dot="ok">MODO MONITOR</Chip>
      <Chip>{sourceChipLabel(source)}</Chip>
      <Chip dot={execution.data === undefined ? null : executionTone(execution.data.status)}>
        {`CONTEXTO ${execution.data?.status ?? 'SIN CONSULTAR'}`}
      </Chip>
      <Chip>LOOPBACK · SIN PRIVILEGIOS</Chip>
    </>
  );

  function body() {
    if (sources.isPending) return <LoadingState label="Consultando las fuentes disponibles…" />;
    if (sources.isError) {
      return (
        <ErrorState
          title="No se pudo leer la lista de fuentes"
          detail={messageOf(sources.error)}
          code={codeOf(sources.error)}
        />
      );
    }
    if (source === null) {
      return (
        <EmptyState
          title="No hay ninguna fuente seleccionable"
          detail="Sin fixture, fichero cargado o replay disponible no se puede evaluar tráfico."
        />
      );
    }
    if (monitor.isPending) return <LoadingState label="Evaluando la fuente elegida…" />;
    if (monitor.isError) {
      return (
        <ErrorState
          title="No se pudo evaluar la fuente"
          detail={messageOf(monitor.error)}
          code={codeOf(monitor.error)}
        />
      );
    }
    if (summary === null) return null;
    if (summary.events === 0) {
      return <EmptyState title="La fuente no tiene eventos" detail="No hay flujos que evaluar." />;
    }
    return (
      <>
        <MetricsStrip cards={metricCards(summary)} />
        <UnsupportedState
          title="Conexiones analizadas"
          detail="La tabla de decisiones, los filtros por faceta, el detalle del evento y el replay todavía no están disponibles en esta entrega de la consola React."
        />
      </>
    );
  }

  return (
    <PageFrame view="Tráfico" chips={chips}>
      <PageHero
        eyebrow="Observación del perímetro"
        title="Tráfico observado"
        subtitle="Flujos completados de la fuente elegida, evaluados por el motor E6 sobre una revisión guardada. Decisión ≠ regla instalada ≠ conexión bloqueada."
        actions={
          <Button
            icon="refresh"
            onClick={() => {
              void monitor.refetch();
            }}
          >
            Recargar fuente
          </Button>
        }
      />
      {body()}
      <PageFooter
        left="AIGate · AI-aware Network Security Gateway"
        right={`Fuente ${source?.label ?? '—'}`}
      />
    </PageFrame>
  );
}

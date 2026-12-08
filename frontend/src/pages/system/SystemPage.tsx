import { Badge } from '../../components/ui/Badge/Badge';
import { Card } from '../../components/ui/Card/Card';
import { ErrorMessage } from '../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../components/ui/Loading/Loading';
import { Table, type TableColumn } from '../../components/ui/Table/Table';
import { describeError } from '../../api/errors';
import { useCapabilities, useHealth } from '../../hooks/useSystem';
import { presentState } from '../../lib/capabilities';
import { formatInstant, formatUptime } from '../../lib/format';
import type { CapabilityItem } from '../../api/types';
import styles from './SystemPage.module.css';

const CAPABILITY_COLUMNS: TableColumn<CapabilityItem>[] = [
  {
    key: 'name',
    header: 'Responsabilidad',
    render: (capability) => (
      <span className={styles.stack}>
        <span className={styles.name}>{capability.name}</span>
        <span className={styles.sub}>{capability.implementation}</span>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Estado declarado',
    render: (capability) => {
      const presentation = presentState(capability.state);
      return (
        <Badge tone={presentation.tone} icon={presentation.icon}>
          {presentation.label}
        </Badge>
      );
    },
  },
  {
    key: 'reason',
    header: 'Motivo',
    render: (capability) =>
      capability.reason ? (
        <span className={styles.reason}>{capability.reason}</span>
      ) : (
        <span className={styles.absent}>sin incidencias declaradas</span>
      ),
  },
];

/**
 * Vista de sistema: salud de la instancia y capacidades reales del backend.
 *
 * No hay datos simulados: mientras la consulta está en curso se muestra el
 * indicador de espera, y si falla se muestra el error del contrato con su código.
 */
export function SystemPage() {
  const health = useHealth();
  const capabilities = useCapabilities();
  const report = capabilities.data;

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className="eyebrow">Consola local</p>
        <h1 className={styles.heroTitle}>Estado del sistema</h1>
        <p className={styles.heroSub}>
          Identidad de la instancia y capacidades que esta máquina declara ahora mismo. El frontend
          no decide qué se puede hacer: lo muestra y deja que el backend compruebe cada operación.
        </p>
      </header>

      <div className={styles.grid}>
        <Card
          title="Instancia"
          subtitle="GET /api/v1/system/health"
          surface="panel-side"
          footer={health.data ? `Arrancada el ${formatInstant(health.data.started_at)}` : undefined}
        >
          {health.isPending ? (
            <Loading inline label="Consultando la salud de la instancia" />
          ) : health.isError ? (
            <ErrorMessage
              error={describeError(health.error)}
              onRetry={() => void health.refetch()}
            />
          ) : (
            <dl className={styles.kv}>
              <dt>servicio</dt>
              <dd>
                {health.data.service} · {health.data.status}
              </dd>
              <dt>versión</dt>
              <dd>{health.data.version}</dd>
              <dt>contrato</dt>
              <dd>api {health.data.api_version}</dd>
              <dt>instancia</dt>
              <dd>
                <code>{health.data.instance_id}</code>
              </dd>
              <dt>actividad</dt>
              <dd>{formatUptime(health.data.uptime_seconds)}</dd>
            </dl>
          )}
        </Card>

        <Card
          title="Plataforma y transporte"
          subtitle="GET /api/v1/system/capabilities"
          surface="panel-side"
        >
          {capabilities.isPending ? (
            <Loading inline label="Consultando capacidades" />
          ) : capabilities.isError ? (
            <ErrorMessage
              error={describeError(capabilities.error)}
              onRetry={() => void capabilities.refetch()}
            />
          ) : (
            <dl className={styles.kv}>
              <dt>plataforma</dt>
              <dd>
                <Badge tone="info">{report?.platform ?? '—'}</Badge>
              </dd>
              <dt>transporte</dt>
              <dd>
                <Badge tone="neutral">{report?.transport ?? '—'}</Badge>
              </dd>
              <dt>responsabilidades</dt>
              <dd>{report?.capabilities.length ?? 0}</dd>
            </dl>
          )}
        </Card>
      </div>

      <Card
        title="Capacidades"
        subtitle="Cada responsabilidad llega con su implementación y su estado normalizado"
        tools={
          report ? <Badge tone="info">{report.capabilities.length} declaradas</Badge> : undefined
        }
      >
        {capabilities.isPending ? (
          <Loading label="Consultando capacidades" detail="/api/v1/system/capabilities" />
        ) : capabilities.isError ? (
          <ErrorMessage
            title="No se pudieron leer las capacidades"
            error={describeError(capabilities.error)}
            onRetry={() => void capabilities.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : (
          <Table
            columns={CAPABILITY_COLUMNS}
            rows={report?.capabilities ?? []}
            rowKey={(capability) => capability.name}
            caption="Estado declarado por el backend para esta máquina"
            empty="El backend no declaró ninguna responsabilidad en esta plataforma."
          />
        )}
      </Card>
    </div>
  );
}

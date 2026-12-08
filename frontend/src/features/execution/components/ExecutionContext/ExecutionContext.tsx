import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge, type BadgeTone } from '../../../../components/ui/Badge/Badge';
import type { IconName } from '../../../../components/ui/Icon/Icon';
import { cx } from '../../../../lib/cx';
import { formatInstant } from '../../../../lib/format';
import type { ExecutionView } from '../../types';
import styles from './ExecutionContext.module.css';

export interface ExecutionContextProps {
  execution: ExecutionView;
  className?: string;
}

interface StatusPresentation {
  tone: BadgeTone;
  icon: IconName;
}

/**
 * Estados de ejecución → tono e icono. El texto que se pinta es siempre el que
 * declaró el backend (`VERIFIED`, `NOT_RUNNING`, `UNSUPPORTED`, …): aquí no se
 * deduce si el contexto está acreditado.
 */
const BY_STATUS: Record<string, StatusPresentation> = {
  VERIFIED: { tone: 'allow', icon: 'check' },
  RUNNING: { tone: 'info', icon: 'activity' },
  NOT_RUNNING: { tone: 'review', icon: 'alert' },
  UNSUPPORTED: { tone: 'neutral', icon: 'ban' },
  NEVER_VERIFIED: { tone: 'review', icon: 'alert' },
};

function presentStatus(status: string): StatusPresentation {
  return BY_STATUS[status] ?? { tone: 'neutral', icon: 'alert' };
}

/**
 * Contexto de ejecución del agente: identidad, backend de ejecución (cgroups v2
 * o Job Objects), namespace de red y verificación registrada.
 *
 * Se distinguen tres orígenes que el backend declara por separado: la
 * configuración, el registro del lanzador y la observación en vivo. Las
 * limitaciones que publica el backend se muestran literalmente.
 */
export function ExecutionContext({ execution, className }: ExecutionContextProps) {
  const record = execution.record;
  const observation = execution.observation;
  const declared = presentStatus(execution.status);
  const verification = record?.verification ?? null;
  const verificationPresentation = verification ? presentStatus(verification.status) : null;

  return (
    <div className={cx(styles.context, className)}>
      <dl className={styles.kv}>
        <dt>identidad del agente</dt>
        <dd>
          {execution.agent
            ? `${execution.agent.name} · ${execution.agent.provider} · ${execution.agent.route}`
            : 'sin identidad declarada'}
        </dd>
        <dt>estado declarado</dt>
        <dd>
          <Badge tone={declared.tone} icon={declared.icon}>
            {execution.status}
          </Badge>{' '}
          <span className={styles.reason}>{execution.reason}</span>
        </dd>
        <dt>soporte del backend</dt>
        <dd>
          {execution.supported ? 'soportado' : 'no soportado'} · {execution.supportReason}
        </dd>
        <dt>identificador de ejecución</dt>
        <dd>{execution.executionId ? <code>{execution.executionId}</code> : 'sin ejecución'}</dd>
        <dt>backend de ejecución</dt>
        <dd>
          {record?.cgroup ? (
            <span className={styles.stack}>
              <span>
                cgroup v{record.cgroup.version} · <code>{record.cgroup.identity}</code>
              </span>
              <span className={styles.mono}>{record.cgroup.path}</span>
            </span>
          ) : (
            <span className={styles.absent}>sin cgroup/Job Object registrado</span>
          )}
        </dd>
        <dt>namespace / SID</dt>
        <dd>
          {record?.networkNamespace ? (
            <span className={styles.stack}>
              <span>{record.networkNamespace.name}</span>
              <span className={styles.mono}>{record.networkNamespace.identity}</span>
            </span>
          ) : (
            <span className={styles.absent}>sin namespace registrado</span>
          )}
        </dd>
        <dt>proceso registrado</dt>
        <dd>
          {record?.process?.pid
            ? `pid ${record.process.pid} · arranque ${record.process.startTimeTicks ?? '?'}`
            : 'sin proceso registrado'}
        </dd>
        <dt>verificación registrada</dt>
        <dd>
          {verification && verificationPresentation ? (
            <span className={styles.stack}>
              <span>
                <Badge tone={verificationPresentation.tone} icon={verificationPresentation.icon}>
                  {verification.status}
                </Badge>{' '}
                {verification.reason}
              </span>
              <span className={styles.muted}>
                {verification.observedAt
                  ? `observada el ${formatInstant(verification.observedAt)}`
                  : 'sin instante de observación'}
              </span>
            </span>
          ) : (
            <span className={styles.absent}>sin verificación registrada</span>
          )}
        </dd>
        <dt>observación en vivo</dt>
        <dd>
          {observation ? (
            <span className={styles.stack}>
              <span>
                <Badge
                  tone={presentStatus(observation.status).tone}
                  icon={presentStatus(observation.status).icon}
                >
                  {observation.status}
                </Badge>{' '}
                {observation.reason}
              </span>
              <span className={styles.muted}>
                {observation.observedAt
                  ? `observada el ${formatInstant(observation.observedAt)}`
                  : 'sin instante de observación'}{' '}
                · {observation.processes} procesos
              </span>
            </span>
          ) : (
            <span className={styles.absent}>sin observación en vivo</span>
          )}
        </dd>
        <dt>registro del lanzador</dt>
        <dd className={styles.mono}>{execution.recordPath || 'sin ruta declarada'}</dd>
      </dl>

      {execution.observation && execution.observation.processes === 0 ? (
        <Alert tone="info" title="Sin procesos vivos en el contexto registrado">
          La observación no encontró procesos pertenecientes al cgroup/Job Object registrado. No
          implica que el filtro esté retirado: el estado del filtro lo declara enforcement.
        </Alert>
      ) : null}

      {execution.limitations.length > 0 ? (
        <section className={styles.limitations} aria-label="Limitaciones declaradas">
          <h3 className={styles.limitationsTitle}>Limitaciones declaradas</h3>
          <ul className={styles.limitationsList}>
            {execution.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

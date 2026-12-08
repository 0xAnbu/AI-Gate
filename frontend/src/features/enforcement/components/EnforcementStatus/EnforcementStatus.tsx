import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge } from '../../../../components/ui/Badge/Badge';
import { Table, type TableColumn } from '../../../../components/ui/Table/Table';
import { cx } from '../../../../lib/cx';
import { formatInstant } from '../../../../lib/format';
import { presentCorrelation, presentOperationState } from '../../present';
import type { ReadinessCheck, StatusView } from '../../types';
import styles from './EnforcementStatus.module.css';

export interface EnforcementStatusProps {
  status: StatusView;
  className?: string;
}

const CHECK_COLUMNS: TableColumn<ReadinessCheck>[] = [
  {
    key: 'check',
    header: 'Comprobación',
    render: (check) => <span className={styles.checkName}>{check.check}</span>,
  },
  {
    key: 'detail',
    header: 'Motivo declarado',
    render: (check) => <span className={styles.detail}>{check.detail}</span>,
  },
  {
    key: 'ok',
    header: 'Resultado',
    render: (check) => (
      <Badge tone={check.ok ? 'allow' : 'block'} icon={check.ok ? 'check' : 'ban'}>
        {check.ok ? 'cumple' : 'no cumple'}
      </Badge>
    ),
  },
];

/**
 * Último estado conocido del helper y las comprobaciones de disponibilidad.
 *
 * Es una fotografía, no una consulta: el aviso lo dice y el refresco es un
 * gesto aparte. Los resultados de cada check se pintan tal como los declaró el
 * backend, con su motivo; aquí no se deduce si una política bloquea o no.
 */
export function EnforcementStatus({ status, className }: EnforcementStatusProps) {
  const record = status.record;
  const correlation = presentCorrelation(status.correlation.state);

  return (
    <div className={cx(styles.status, className)}>
      <dl className={styles.kv}>
        <dt>última consulta</dt>
        <dd>{record?.at ? formatInstant(record.at) : 'sin consulta registrada'}</dd>
        <dt>correlación</dt>
        <dd>
          <Badge tone={correlation.tone} icon={correlation.icon}>
            {status.correlation.label}
          </Badge>
        </dd>
        <dt>disposición para aplicar</dt>
        <dd>
          <Badge
            tone={status.applyReady ? 'allow' : 'review'}
            icon={status.applyReady ? 'check' : 'alert'}
          >
            {status.applyReady ? 'declarada disponible' : 'no declarada disponible'}
          </Badge>
        </dd>
        <dt>operaciones sin resolver</dt>
        <dd>
          {status.unresolved.length === 0 ? (
            <span className={styles.absent}>ninguna</span>
          ) : (
            <span className={styles.unresolvedList}>
              {status.unresolved.map((operation) => {
                const presentation = presentOperationState(operation.state);
                return (
                  <Badge key={operation.id} tone={presentation.tone} icon={presentation.icon}>
                    {operation.kind}: {operation.label}
                  </Badge>
                );
              })}
            </span>
          )}
        </dd>
      </dl>

      {record?.error ? (
        <Alert tone="warning" title="La última consulta al helper no terminó bien">
          {record.error}
        </Alert>
      ) : null}

      {record && !record.answered ? (
        <Alert tone="info" title="El helper no respondió">
          Los checks de abajo describen el último intento de consulta, no una lectura en vivo.
        </Alert>
      ) : null}

      {record?.identityProblem ? (
        <Alert tone="info" title="Identidad del agente no acreditada">
          {record.identityProblem}
        </Alert>
      ) : null}

      <Table
        columns={CHECK_COLUMNS}
        rows={status.checks}
        rowKey={(check) => check.check}
        caption="Comprobaciones de disponibilidad declaradas por el backend"
        empty="El backend no declaró comprobaciones para esta consulta."
      />
    </div>
  );
}

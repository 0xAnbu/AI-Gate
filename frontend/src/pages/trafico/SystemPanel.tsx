import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { ErrorState, LoadingState } from '../../components/ui/States/States';
import { useCapabilities, useHealth, useSession } from '../../hooks/useSystem';
import { codeOf, messageOf } from '../../presentation/errorText';
import {
  capabilityRowsOf,
  capabilityStateTone,
  capabilitySummaryOf,
  identificationOf,
} from '../../presentation/system';
import styles from './TraficoPage.module.css';

const CAPABILITY_COLUMNS = ['Responsabilidad', 'Implementación', 'Estado', 'Motivo'] as const;

/**
 * Panel «Sistema y capacidades» (`_platform_node` del baseline, con lo que publica el contrato).
 *
 * Tres lecturas, ninguna inventada:
 *
 * - `GET /system/health`: qué instancia responde, con qué versión y contrato, desde cuándo y qué
 *   artefacto compilado se está sirviendo;
 * - `GET /system/capabilities`: cada responsabilidad dependiente del sistema con **uno** de los
 *   cinco estados del mandato y el motivo que el backend publica —un `unvalidated` como el de
 *   Windows se lee como lo que es: implementado y sin acreditar en esa plataforma—;
 * - `GET /session`: nombre de la cookie y de la cabecera del testigo CSRF **en uso**. El valor del
 *   testigo no se publica: es la credencial de las mutaciones.
 *
 * Los tres estados de cada lectura son visibles: carga, error con su código estable y valores
 * ausentes declarados. Consultar no muta nada ni reconcilia el helper.
 */
export function SystemPanel() {
  const health = useHealth();
  const capabilities = useCapabilities();
  const session = useSession();
  const rows = capabilityRowsOf(capabilities.data);
  const summary = capabilitySummaryOf(capabilities.data);

  return (
    <Panel
      title="Sistema y capacidades"
      subtitle="Qué instancia responde y qué puede hacer esta máquina ahora"
      testId="panel-system"
    >
      <SectionTitle>Identificación de la instancia</SectionTitle>
      {health.isError ? (
        <ErrorState
          title="No se pudo leer la identificación del sistema"
          detail={messageOf(health.error)}
          code={codeOf(health.error)}
        />
      ) : health.data === undefined ? (
        <LoadingState label="Consultando la identificación de la instancia…" />
      ) : (
        <KeyValue
          testId="system-identity"
          rows={identificationOf(health.data).map((fact) => ({
            label: fact.label,
            value: fact.value === null ? <Absent /> : <span>{fact.value}</span>,
          }))}
        />
      )}

      <SectionTitle>Capacidades del entorno</SectionTitle>
      {capabilities.isError ? (
        <ErrorState
          title="No se pudo leer el informe de capacidades"
          detail={messageOf(capabilities.error)}
          code={codeOf(capabilities.error)}
        />
      ) : capabilities.data === undefined ? (
        <LoadingState label="Consultando las capacidades de la plataforma…" />
      ) : (
        <>
          <p className={styles.caption}>
            {`Plataforma ${capabilities.data.platform} · transporte ${capabilities.data.transport}`}
            {summary === null ? '' : ` · ${summary}`}
          </p>
          <DataTable
            columns={CAPABILITY_COLUMNS}
            label="Capacidades del entorno"
            maxHeight="none"
            testId="capabilities-table"
            wrap
            rows={rows.map((row) =>
              rowCells(
                <span>
                  {row.label} <code>{row.name}</code>
                </span>,
                row.implementation,
                <Badge tone={capabilityStateTone(row.state) ?? 'neutral'} dot={false}>
                  {row.stateLabel}
                </Badge>,
                row.reason === null ? <Absent text="sin motivo publicado" /> : row.reason,
              ),
            )}
          />
        </>
      )}

      <SectionTitle>Sesión local</SectionTitle>
      {session.isError ? (
        <ErrorState
          title="No se pudo emitir la sesión local"
          detail={messageOf(session.error)}
          code={codeOf(session.error)}
        />
      ) : session.data === undefined ? (
        <LoadingState label="Consultando la sesión local…" />
      ) : (
        <KeyValue
          testId="system-session"
          rows={[
            { label: 'Cookie de sesión', value: <code>{session.data.cookie}</code> },
            { label: 'Cabecera del testigo', value: <code>{session.data.header}</code> },
            { label: 'Testigo CSRF', value: 'emitido (su valor no se publica)' },
          ]}
        />
      )}
    </Panel>
  );
}

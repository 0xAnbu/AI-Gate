import { Badge } from '../../../../components/ui/Badge/Badge';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Table, type TableColumn } from '../../../../components/ui/Table/Table';
import { cx } from '../../../../lib/cx';
import type { ErrorDescription } from '../../../../api/errors';
import { formatInstant } from '../../../../lib/format';
import { presentVerdict, summariseEvidence } from '../../present';
import type { EvidenceCollection, EvidenceEntry } from '../../types';
import styles from './EvidenceList.module.css';

export interface EvidenceListProps {
  collection: EvidenceCollection | null;
  loading: boolean;
  error: ErrorDescription | null;
  onRetry: () => void;
  className?: string;
}

const COLUMNS: TableColumn<EvidenceEntry>[] = [
  {
    key: 'id',
    header: 'Evidencia',
    render: ({ evidence }) => (
      <span className={styles.stack}>
        <code className={styles.id}>{evidence.id}</code>
        <span className={styles.date}>
          {evidence.createdAt ? formatInstant(evidence.createdAt) : 'sin fecha'}
        </span>
      </span>
    ),
  },
  {
    key: 'outcome',
    header: 'Conclusión declarada',
    render: ({ evidence }) => {
      const outcome = summariseEvidence(evidence.verdicts);
      return (
        <Badge tone={outcome.tone} icon={outcome.icon}>
          {outcome.label}
        </Badge>
      );
    },
  },
  {
    key: 'verdicts',
    header: 'Veredictos por puerto',
    render: ({ evidence }) =>
      evidence.verdicts.length === 0 ? (
        <span className={styles.absent}>sin veredictos</span>
      ) : (
        <span className={styles.verdicts}>
          {evidence.verdicts.map((verdict) => {
            const presentation = presentVerdict(verdict);
            return (
              <Badge
                key={`${verdict.port}-${verdict.kind}`}
                tone={presentation.tone}
                icon={presentation.icon}
              >
                {verdict.verdict} · {verdict.port}
              </Badge>
            );
          })}
        </span>
      ),
  },
  {
    key: 'revision',
    header: 'Revisión y correlación',
    render: ({ evidence }) => (
      <span className={styles.stack}>
        <span>
          {evidence.revision ? <code>{evidence.revision}</code> : 'sin revisión correlacionada'}
        </span>
        <span className={styles.muted}>{evidence.correlationLabel}</span>
      </span>
    ),
  },
];

/**
 * Evidencias registradas, separadas por su vigencia.
 *
 * «Vigente» significa que el backend comprobó que la evidencia describe el
 * estado efectivo actual (`current`); el resto es histórico y se queda a la
 * vista para no perder trazabilidad, sin mezclarse con lo vigente.
 */
export function EvidenceList({
  collection,
  loading,
  error,
  onRetry,
  className,
}: EvidenceListProps) {
  if (loading) {
    return (
      <Loading label="Leyendo evidencias registradas" detail="/api/v1/verification/evidence" />
    );
  }

  if (error) {
    return (
      <ErrorMessage
        title="No se pudieron leer las evidencias"
        error={error}
        onRetry={onRetry}
        retryLabel="Volver a leer las evidencias"
      />
    );
  }

  const evidences = collection?.evidences ?? [];
  if (evidences.length === 0) {
    return (
      <EmptyState
        icon="shield"
        title="Sin evidencias registradas"
        description="Todavía no se ha lanzado ninguna verificación independiente en esta consola."
      />
    );
  }

  const current = evidences.filter((entry) => entry.current);
  const historical = evidences.filter((entry) => !entry.current);

  return (
    <div className={cx(styles.list, className)}>
      <section className={styles.section} aria-label="Evidencias vigentes">
        <h3 className={styles.sectionTitle}>Vigentes</h3>
        <p className={styles.sectionText}>
          El backend comprobó que describen el estado efectivo actual
          {collection?.statusAt ? ` de la consulta del ${formatInstant(collection.statusAt)}` : ''}.
        </p>
        <Table
          columns={COLUMNS}
          rows={current}
          rowKey={(entry) => entry.evidence.id}
          caption="Evidencias que describen el estado efectivo actual"
          empty="Ninguna evidencia vigente: todas las registradas son históricas."
        />
      </section>

      <section className={styles.section} aria-label="Evidencias históricas">
        <h3 className={styles.sectionTitle}>Histórico</h3>
        <p className={styles.sectionText}>
          Evidencias de estados anteriores. Se conservan tal como se registraron; no describen el
          estado actual.
        </p>
        <Table
          columns={COLUMNS}
          rows={historical}
          rowKey={(entry) => entry.evidence.id}
          caption="Evidencias históricas, ya no vigentes"
          empty="No hay evidencias históricas."
        />
      </section>
    </div>
  );
}

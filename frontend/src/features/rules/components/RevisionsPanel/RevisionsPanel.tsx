import { useState } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { Card } from '../../../../components/ui/Card/Card';
import {
  ErrorMessage,
  type ErrorMessageDetail,
} from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { Input } from '../../../../components/ui/Input/Input';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Modal } from '../../../../components/ui/Modal/Modal';
import { Select } from '../../../../components/ui/Select/Select';
import { Table } from '../../../../components/ui/Table/Table';
import { describeError } from '../../../../api/errors';
import { formatInstant } from '../../../../lib/format';
import { useRuleDraft } from '../../hooks/useRules';
import {
  useRestoreRevision,
  useRevisionDiff,
  useRevisions,
  useSaveRevision,
} from '../../hooks/useRevisions';
import { describeSelectors, type RevisionSummary, type RuleFieldChange } from '../../types';
import styles from './RevisionsPanel.module.css';

/** Referencias que el contrato resuelve además de un `rNNNN` publicado. */
const BASE_REFS = [
  { value: 'draft', label: 'borrador' },
  { value: 'head', label: 'HEAD publicada' },
  { value: 'empty', label: 'sin reglas' },
];

function changeSummary(change: RuleFieldChange): string {
  const target = change.after ?? change.before;
  const selectors = target ? ` · ${describeSelectors(target.selectors)}` : '';
  return `${change.fields.join(', ')}${selectors}`;
}

/**
 * Historial de revisiones: publicar, comparar y restaurar.
 *
 * Guardar y restaurar publican o sustituyen el **borrador**; ninguna de las dos
 * cosas aplica nada en el sistema. Ambas mandan la `expected_version` del
 * borrador que el operador está viendo, y la diferencia entre dos referencias la
 * calcula el backend (`GET /revisions/diff`), nunca esta vista.
 */
export function RevisionsPanel() {
  const draft = useRuleDraft();
  const revisions = useRevisions();
  const save = useSaveRevision();
  const restore = useRestoreRevision();

  const [message, setMessage] = useState('');
  const [from, setFrom] = useState<string>('head');
  const [to, setTo] = useState<string>('draft');
  const [restoring, setRestoring] = useState<RevisionSummary | null>(null);
  const [restoreMessage, setRestoreMessage] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ErrorMessageDetail | null>(null);

  const version = draft.data?.version ?? 0;
  const diff = useRevisionDiff(from, to, version);
  const refOptions = [
    ...BASE_REFS,
    ...(revisions.data ?? []).map((revision) => ({
      value: revision.id,
      label: `${revision.id} · ${revision.message || 'sin mensaje'}`,
    })),
  ];

  const publish = () => {
    setError(null);
    setNotice(null);
    save.mutate(
      { message, expectedVersion: version },
      {
        onSuccess: (revision) => {
          setMessage('');
          setNotice(
            revision === null
              ? 'El backend aceptó la publicación.'
              : revision.created
                ? `Revisión ${revision.id} publicada. Guardar no aplica nada: el sistema sigue como estaba.`
                : `No hubo cambios que publicar: el borrador ya coincide con ${revision.id}.`,
          );
        },
        onError: (failure) => setError(describeError(failure)),
      },
    );
  };

  const confirmRestore = () => {
    if (!restoring) return;
    setError(null);
    restore.mutate(
      { revisionId: restoring.id, message: restoreMessage, expectedVersion: version },
      {
        onSuccess: (revision) => {
          setRestoring(null);
          setRestoreMessage('');
          setNotice(
            revision === null
              ? 'El backend aceptó la restauración del borrador.'
              : `Borrador sustituido por ${restoring.id}. Nada se aplicó en el sistema: aplicar sigue siendo una operación aparte.`,
          );
        },
        onError: (failure) => setError(describeError(failure)),
      },
    );
  };

  return (
    <div className={styles.panel}>
      <Card
        title="Publicar el borrador"
        subtitle="Publicar guarda una revisión del borrador. No aplica nada: el despliegue es una operación aparte y confirmada."
      >
        <div className={styles.publish}>
          <Input
            label="Mensaje de la revisión"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            hint="Hasta 200 caracteres; describe qué cambia y por qué"
          />
          <Button
            variant="primary"
            icon="check"
            onClick={publish}
            loading={save.isPending}
            disabled={draft.isPending}
          >
            Guardar revisión
          </Button>
        </div>
        {notice ? (
          <Alert tone="success" title="Resultado del backend">
            {notice}
          </Alert>
        ) : null}
        {error ? <ErrorMessage title="La operación no se aplicó" error={error} /> : null}
      </Card>

      <Card
        title="Historial"
        subtitle="Revisiones publicadas, de la más reciente a la más antigua."
        tools={
          <Button
            variant="ghost"
            size="sm"
            icon="refresh"
            onClick={() => void revisions.refetch()}
            loading={revisions.isFetching}
          >
            Refrescar
          </Button>
        }
      >
        {revisions.isPending ? (
          <Loading label="Consultando el historial" detail="/api/v1/revisions" />
        ) : null}
        {revisions.isError ? (
          <ErrorMessage
            title="No se pudo leer el historial"
            error={describeError(revisions.error)}
            onRetry={() => void revisions.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : null}
        {revisions.data && revisions.data.length === 0 ? (
          <EmptyState
            icon="log"
            title="Aún no se ha publicado ninguna revisión"
            description="El almacén no tiene historial. Guarda el borrador para crear la primera revisión."
          />
        ) : null}
        {revisions.data && revisions.data.length > 0 ? (
          <Table
            columns={[
              {
                key: 'id',
                header: 'Revisión',
                render: (row) => <code className={styles.id}>{row.id}</code>,
              },
              {
                key: 'created',
                header: 'Publicada',
                render: (row) => formatInstant(row.createdAt),
              },
              { key: 'message', header: 'Mensaje', render: (row) => row.message || '—' },
              {
                key: 'rules',
                header: 'Reglas',
                align: 'right',
                render: (row) => `${row.enabled}/${row.ruleCount}`,
              },
              {
                key: 'state',
                header: 'Estado',
                render: (row) => (
                  <span className={styles.states}>
                    {row.isHead ? <Badge tone="info">HEAD</Badge> : null}
                    {row.applied ? (
                      <Badge tone="allow" icon="check">
                        aplicada
                      </Badge>
                    ) : null}
                    {row.restoredFrom ? (
                      <Badge tone="neutral">desde {row.restoredFrom}</Badge>
                    ) : null}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Acciones',
                render: (row) => (
                  <div className={styles.actions}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="grid"
                      onClick={() => {
                        setFrom(row.id);
                        setTo('draft');
                      }}
                      aria-label={`Comparar ${row.id} con el borrador`}
                    >
                      Comparar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="refresh"
                      onClick={() => {
                        setRestoreMessage(`restaurar ${row.id}`);
                        setRestoring(row);
                      }}
                      aria-label={`Restaurar la revisión ${row.id}`}
                    >
                      Restaurar
                    </Button>
                  </div>
                ),
              },
            ]}
            rows={revisions.data}
            rowKey={(row) => row.id}
            caption="Revisiones publicadas"
          />
        ) : null}
      </Card>

      <Card
        title="Diferencia entre revisiones"
        subtitle="Calculada por el backend con las reglas de cada referencia: altas, bajas y campos cambiados."
      >
        <div className={styles.diffControls}>
          <Select label="Desde" value={from} options={refOptions} onChange={setFrom} />
          <Select label="Hasta" value={to} options={refOptions} onChange={setTo} />
        </div>
        {from === to ? (
          <Alert tone="info">Elige dos referencias distintas para ver la diferencia.</Alert>
        ) : null}
        {diff.isPending && from !== to ? (
          <Loading label="Calculando la diferencia" detail="/api/v1/revisions/diff" />
        ) : null}
        {diff.isError ? (
          <ErrorMessage
            title="No se pudo calcular la diferencia"
            error={describeError(diff.error)}
            onRetry={() => void diff.refetch()}
            retryLabel="Volver a calcular"
          />
        ) : null}
        {diff.data ? (
          <div className={styles.diff}>
            <p className={styles.diffHead}>
              <Badge tone="allow" icon="check">
                {diff.data.added.length} alta(s)
              </Badge>
              <Badge tone="block" icon="ban">
                {diff.data.removed.length} baja(s)
              </Badge>
              <Badge tone="review" icon="alert">
                {diff.data.changed.length} con cambios
              </Badge>
              <Badge tone="neutral">{diff.data.unchanged} sin cambios</Badge>
            </p>
            {diff.data.added.length > 0 ? (
              <div>
                <h4 className={styles.diffTitle}>Añadidas</h4>
                <ul className={styles.list}>
                  {diff.data.added.map((rule) => (
                    <li key={rule.id}>
                      <code className={styles.id}>{rule.id}</code> · {rule.kind} · {rule.action} ·{' '}
                      {rule.scope} · {describeSelectors(rule.selectors)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {diff.data.removed.length > 0 ? (
              <div>
                <h4 className={styles.diffTitle}>Retiradas</h4>
                <ul className={styles.list}>
                  {diff.data.removed.map((rule) => (
                    <li key={rule.id}>
                      <code className={styles.id}>{rule.id}</code> · {rule.kind} · {rule.action} ·{' '}
                      {rule.scope}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {diff.data.changed.length > 0 ? (
              <div>
                <h4 className={styles.diffTitle}>Modificadas</h4>
                <ul className={styles.list}>
                  {diff.data.changed.map((change) => (
                    <li key={change.ruleId}>
                      <code className={styles.id}>{change.ruleId}</code> · {changeSummary(change)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Modal
        open={restoring !== null}
        title="Restaurar una revisión en el borrador"
        onClose={() => {
          setRestoring(null);
          setError(null);
        }}
        footer={
          <div className={styles.actions}>
            <Button
              variant="ghost"
              onClick={() => {
                setRestoring(null);
                setError(null);
              }}
              disabled={restore.isPending}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              icon="refresh"
              onClick={confirmRestore}
              loading={restore.isPending}
            >
              Restaurar en el borrador
            </Button>
          </div>
        }
      >
        <p className={styles.text}>
          El borrador se sustituye por las reglas de{' '}
          <code className={styles.id}>{restoring?.id ?? ''}</code>. La revisión vigente y el estado
          del sistema no cambian: aplicar sigue siendo una operación aparte.
        </p>
        <Input
          label="Mensaje del borrador restaurado"
          value={restoreMessage}
          onChange={(event) => setRestoreMessage(event.target.value)}
        />
        {error ? <ErrorMessage title="El backend no aceptó la restauración" error={error} /> : null}
      </Modal>
    </div>
  );
}

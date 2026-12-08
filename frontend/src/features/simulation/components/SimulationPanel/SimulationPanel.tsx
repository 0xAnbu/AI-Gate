import { useState } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Badge } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { Card } from '../../../../components/ui/Card/Card';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Select } from '../../../../components/ui/Select/Select';
import { Table } from '../../../../components/ui/Table/Table';
import { describeError } from '../../../../api/errors';
import { formatInstant } from '../../../../lib/format';
import { useRuleDraft } from '../../../rules/hooks/useRules';
import { useRevisions } from '../../../rules/hooks/useRevisions';
import { useRunSimulation, useSimulationSources } from '../../hooks/useSimulation';
import { outdatedReasons, type PlanEntry, type SimulationOptions } from '../../types';
import styles from './SimulationPanel.module.css';

const BASE_REFS = [
  { value: 'head', label: 'HEAD publicada' },
  { value: 'empty', label: 'sin reglas' },
];

/**
 * Simulación del borrador: validación, plan e impacto.
 *
 * El backend ejecuta el mismo SIMULATE que la CLI y publica su identidad
 * (`key`), la validación del borrador, el plan de la revisión y —si se elige una
 * fuente— el impacto observado con sus limitaciones. Esta vista no calcula
 * garantías ni relee nada por su cuenta: simular es una acción explícita y un
 * resultado que dejó de describir el estado se marca como obsoleto, no se
 * presenta como vigente.
 */
export function SimulationPanel() {
  const draft = useRuleDraft();
  const revisions = useRevisions();
  const sources = useSimulationSources();
  const simulation = useRunSimulation();

  const [base, setBase] = useState('head');
  const [sourceId, setSourceId] = useState('');
  const [useModel, setUseModel] = useState(true);
  const [manifestAgent, setManifestAgent] = useState(true);

  const draftVersion = draft.data?.version ?? 0;
  const result = simulation.data ?? null;
  const stale = result ? outdatedReasons(result, draftVersion) : [];

  const baseOptions = [
    ...BASE_REFS,
    ...(revisions.data ?? []).map((revision) => ({
      value: revision.id,
      label: `${revision.id} · ${revision.message || 'sin mensaje'}`,
    })),
  ];
  const sourceOptions = (sources.data ?? []).map((source) => ({
    value: source.id,
    label: source.label,
  }));

  const run = () => {
    const options: SimulationOptions = {
      base,
      sourceId: sourceId === '' ? null : sourceId,
      useModel,
      manifestAgent,
    };
    // Tras simular se relee el borrador: si cambió mientras tanto, el resultado
    // aparece como obsoleto en vez de presentarse como vigente.
    simulation.mutate(options, { onSuccess: () => void draft.refetch() });
  };

  return (
    <div className={styles.panel}>
      <Card
        title="Simular el borrador"
        subtitle="Mismas funciones que la CLI. No aplica nada: el estado efectivo se declara en el resultado."
      >
        <div className={styles.controls}>
          <Select label="Revisión base" value={base} options={baseOptions} onChange={setBase} />
          <Select
            label="Fuente de datos"
            value={sourceId}
            options={sourceOptions}
            placeholder="sin fuente (solo plan)"
            onChange={setSourceId}
            hint="Sin fuente no hay impacto empírico, pero el plan sigue siendo válido."
          />
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={useModel}
              onChange={(event) => setUseModel(event.target.checked)}
            />
            <span>Usar el modelo ML configurado</span>
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={manifestAgent}
              onChange={(event) => setManifestAgent(event.target.checked)}
            />
            <span>Incluir los eventos del manifiesto del agente</span>
          </label>
          <Button variant="primary" icon="activity" onClick={run} loading={simulation.isPending}>
            Simular borrador
          </Button>
        </div>
        {draft.isError ? (
          <ErrorMessage
            title="No se pudo leer el borrador"
            error={describeError(draft.error)}
            onRetry={() => void draft.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : null}
        {sources.isError ? (
          <ErrorMessage
            title="No se pudo leer la lista de fuentes"
            error={describeError(sources.error)}
            onRetry={() => void sources.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : null}
        {simulation.isError ? (
          <ErrorMessage
            title="La simulación no se pudo ejecutar"
            error={describeError(simulation.error)}
            onRetry={run}
            retryLabel="Volver a simular"
          />
        ) : null}
      </Card>

      {simulation.isPending ? (
        <Card>
          <Loading label="Simulando el borrador" detail="/api/v1/simulation" />
        </Card>
      ) : null}

      {!simulation.isPending && result === null ? (
        <Card surface="plain">
          <EmptyState
            icon="activity"
            title="Todavía no hay ninguna simulación"
            description="Pulsa «Simular borrador» para comparar el borrador con la revisión base y ver su plan."
          />
        </Card>
      ) : null}

      {result ? (
        <>
          {stale.length > 0 ? (
            <Alert tone="warning" title="Resultado OBSOLETO">
              Cambió {stale.join(', ')}. Vuelve a simular antes de decidir sobre este resultado.
            </Alert>
          ) : null}

          <Card
            title="Identidad del cálculo"
            subtitle="Huellas que el backend asoció a este resultado."
          >
            <dl className={styles.kv}>
              <dt>Simulado</dt>
              <dd>{result.at === '' ? 'sin instante' : formatInstant(result.at)}</dd>
              <dt>Fuente</dt>
              <dd className={styles.mono}>{result.key.source ?? 'sin fuente'}</dd>
              <dt>Base</dt>
              <dd className={styles.mono}>
                {result.key.base.ref} · {result.key.base.digest ?? 'sin digest'}
              </dd>
              <dt>Borrador</dt>
              <dd className={styles.mono}>
                v{result.key.candidate.version ?? '?'} ·{' '}
                {result.key.candidate.digest ?? 'sin digest'}
              </dd>
              <dt>Modelo ML</dt>
              <dd className={styles.mono}>{result.key.model ?? 'desactivado'}</dd>
            </dl>
          </Card>

          {result.validation ? (
            <Card
              title="Validación del borrador"
              subtitle="Informe del dominio sobre las reglas del borrador; no es un veredicto de aplicación."
              tools={
                <Badge
                  tone={result.validation.ok ? 'allow' : 'block'}
                  icon={result.validation.ok ? 'check' : 'ban'}
                >
                  {result.validation.ok ? 'sin errores' : 'con errores'}
                </Badge>
              }
            >
              {result.validation.errors.length === 0 && result.validation.warnings.length === 0 ? (
                <p className={styles.muted}>El informe no declara errores ni advertencias.</p>
              ) : (
                <ul className={styles.issues}>
                  {[...result.validation.errors, ...result.validation.warnings].map((issue) => (
                    <li key={`${issue.ruleId}-${issue.field}-${issue.code}`}>
                      <code className={styles.code}>{issue.code}</code>{' '}
                      {issue.ruleId ? `${issue.ruleId}.` : ''}
                      {issue.field}: {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}

          {result.plan ? (
            <Card
              title="Plan de la revisión"
              subtitle={result.plan.summary.meaning || 'Sin significado declarado.'}
            >
              <div className={styles.blocks}>
                <section>
                  <h3 className={styles.blockTitle}>Traducibles a filtro de red</h3>
                  {result.plan.summary.translatable.length === 0 ? (
                    <p className={styles.muted}>El plan no declara reglas traducibles.</p>
                  ) : (
                    <p className={styles.mono}>{result.plan.summary.translatable.join(', ')}</p>
                  )}
                  {result.plan.installOrder.length > 0 ? (
                    <p className={styles.muted}>
                      Orden de instalación: {result.plan.installOrder.join(' → ')}
                    </p>
                  ) : null}
                </section>

                <section>
                  <h3 className={styles.blockTitle}>Solo monitorización</h3>
                  {result.plan.summary.monitorOnly.length === 0 ? (
                    <p className={styles.muted}>Ninguna regla queda solo en monitorización.</p>
                  ) : (
                    <ul className={styles.issues}>
                      {result.plan.summary.monitorOnly.map((blocker) => (
                        <li key={blocker.ruleId}>
                          <code className={styles.code}>{blocker.ruleId}</code>:{' '}
                          {blocker.why.join('; ')}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {result.plan.requiresLiveScopeCheck.length > 0 ? (
                  <section>
                    <h3 className={styles.blockTitle}>Ámbitos que exigen verificación en vivo</h3>
                    <p className={styles.mono}>{result.plan.requiresLiveScopeCheck.join(', ')}</p>
                  </section>
                ) : null}

                <section>
                  <h3 className={styles.blockTitle}>Detalle por regla</h3>
                  <Table
                    columns={[
                      {
                        key: 'rule',
                        header: 'Regla',
                        render: (row: PlanEntry) => (
                          <code className={styles.code}>{row.ruleId}</code>
                        ),
                      },
                      { key: 'action', header: 'Acción', render: (row: PlanEntry) => row.action },
                      { key: 'status', header: 'Estado', render: (row: PlanEntry) => row.status },
                      {
                        key: 'mechanism',
                        header: 'Mecanismo',
                        render: (row: PlanEntry) => row.mechanism,
                      },
                      {
                        key: 'limits',
                        header: 'Limitaciones',
                        render: (row: PlanEntry) =>
                          row.limitations.length === 0 ? '—' : row.limitations.join('; '),
                      },
                    ]}
                    rows={result.plan.rules}
                    rowKey={(row: PlanEntry) => row.ruleId}
                    caption="Aplicabilidad declarada por el backend"
                    empty="El plan no incluye reglas habilitadas."
                  />
                </section>
              </div>
            </Card>
          ) : null}

          <Card
            title="Impacto observado"
            subtitle="Decisiones antes → después sobre los eventos de la fuente elegida."
          >
            {result.impact === null ? (
              <EmptyState
                icon="log"
                title="Sin fuente de datos"
                description="El plan del borrador es válido, pero sin eventos no hay impacto empírico que medir."
              />
            ) : (
              <>
                <dl className={styles.kv}>
                  <dt>Eventos</dt>
                  <dd>{result.impact.totals.events}</dd>
                  <dt>Cambian de acción</dt>
                  <dd>{result.impact.totals.actionChanged}</dd>
                  <dt>Cambian de explicación</dt>
                  <dd>{result.impact.totals.explanationChanged}</dd>
                  <dt>Sin cambios</dt>
                  <dd>{result.impact.totals.unchanged}</dd>
                  <dt>Transiciones</dt>
                  <dd>
                    {result.impact.transitions.length === 0
                      ? '—'
                      : `${result.impact.transitions.map((item) => `${item.label}: ${item.total}`).join(', ')}`}
                  </dd>
                  <dt>Reglas responsables</dt>
                  <dd>
                    {result.impact.responsibleRules.length === 0
                      ? '—'
                      : `${result.impact.responsibleRules.map((item) => `${item.label}: ${item.total}`).join(', ')}`}
                  </dd>
                </dl>

                {result.impact.examples.length > 0 ? (
                  <Table
                    columns={[
                      {
                        key: 'event',
                        header: 'Evento',
                        render: (row) => <code className={styles.code}>{row.eventId}</code>,
                      },
                      { key: 'destination', header: 'Destino', render: (row) => row.destination },
                      {
                        key: 'before',
                        header: 'Antes',
                        render: (row) => `${row.beforeAction} · ${row.beforeRule}`,
                      },
                      {
                        key: 'after',
                        header: 'Después',
                        render: (row) => `${row.afterAction} · ${row.afterRule}`,
                      },
                      { key: 'change', header: 'Cambio', render: (row) => row.change },
                    ]}
                    rows={result.impact.examples}
                    rowKey={(row) => row.eventId}
                    caption="Ejemplos de cambio"
                  />
                ) : null}
              </>
            )}
          </Card>

          {result.limitations.length > 0 ? (
            <Card
              title="Limitaciones declaradas"
              subtitle="Lo que esta simulación no demuestra. No se aplica nada en el sistema."
            >
              <ul className={styles.issues}>
                {result.limitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

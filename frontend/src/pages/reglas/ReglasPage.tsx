import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { refreshHelperStatus } from '../../api/enforcement';
import { ApiError } from '../../api/errors';
import {
  createRule,
  deleteRule,
  restoreRevision,
  saveRevision,
  setRuleEnabled,
  updateRule,
  type Rule,
  type RuleInput,
} from '../../api/rules';
import { runSimulation, staleReasons, type Simulation } from '../../api/simulation';
import { RULES_TABS, paramForTab, tabFromParam } from '../../app/navigation';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { Chip } from '../../components/ui/Chip/Chip';
import { Panel } from '../../components/ui/Panel/Panel';
import { LoadingState } from '../../components/ui/States/States';
import { Tabs } from '../../components/ui/Tabs/Tabs';
import { MetricsStrip, type MetricCard } from '../../components/shell/MetricsStrip/MetricsStrip';
import { PageFooter } from '../../components/shell/PageFooter/PageFooter';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';
import { PageHero } from '../../components/shell/PageHero/PageHero';
import {
  rulesKeys,
  useDiff,
  useDraft,
  useEvidence,
  useHelperStatus,
  useOperations,
  useRevisions,
  useRulesSchema,
  useValidation,
} from '../../hooks/useRules';
import { useMonitor, useSources } from '../../hooks/useTraffic';
import { diffSummary, enabledCounts, shortDigest } from '../../presentation/rules';
import { pickSource } from '../../presentation/source';
import { ApplyTab } from './ApplyTab';
import { DraftTab } from './DraftTab';
import { HistoryTab } from './HistoryTab';
import { DeleteRuleDialog, RestoreRevisionDialog, SaveRevisionDialog } from './RuleDialogs';
import { RuleEditorDialog } from './RuleEditorDialog';
import { SimulationTab } from './SimulationTab';
import styles from './ReglasPage.module.css';

/** Qué diálogo está abierto: nunca más de uno, y cerrar siempre es posible. */
type DialogState =
  | { readonly kind: 'none' }
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly rule: Rule }
  | { readonly kind: 'delete'; readonly rule: Rule }
  | { readonly kind: 'save' }
  | { readonly kind: 'restore'; readonly revision: string };

interface Notice {
  readonly tone: 'ok' | 'warn' | 'fail' | 'info';
  readonly text: string;
}

/**
 * Vista **Reglas** (`rules.render`).
 *
 * Chips BORRADOR/HEAD/EFECTIVA, hero con las dos acciones que cambian el borrador, tira de
 * métricas y las cuatro pestañas del baseline con su contenido real: reglas y editor, simulación
 * con impacto y plan, aplicación al namespace (declarada no disponible sin helper) e historial
 * con comparación y restauración. La pestaña abierta vive en `?tab=<etiqueta>`, como la escribe
 * `st.tabs(key="tab", bind="query-params")`.
 */
export function ReglasPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabFromParam(params.get('tab'));
  const queryClient = useQueryClient();

  const draftQuery = useDraft();
  const schemaQuery = useRulesSchema();
  const revisionsQuery = useRevisions();
  const helper = useHelperStatus();
  const operations = useOperations();
  const evidence = useEvidence();
  const sources = useSources();
  const draft = draftQuery.data ?? null;
  const revisions = revisionsQuery.data ?? [];
  const revisionIds = revisions.map((revision) => revision.id);

  const diffDraft = useDiff('head', 'draft');
  const validation = useValidation(draft?.rules, draft?.version ?? 0);
  const diff = diffDraft.data ?? null;
  const pending =
    diff !== null && diff.added.length + diff.removed.length + diff.changed.length > 0;

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  // Como el baseline: se compara desde la revisión publicada más reciente (`index=min(1, len)`).
  const [oldRef, setOldRef] = useState('');
  const [newRef, setNewRef] = useState('draft');
  // Sin elección explícita se compara desde la revisión publicada más reciente, como el baseline
  // (`index=min(1, len(ids))` en `_history_tab`); la consulta usa esa misma referencia.
  const compareFrom = oldRef === '' ? (revisionIds[0] ?? '') : oldRef;
  const compare = useDiff(compareFrom, newRef);

  const [simSourceId, setSimSourceId] = useState<string | null>(null);
  const [simBase, setSimBase] = useState('head');
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [applyTarget, setApplyTarget] = useState('');

  const source = useMemo(() => {
    const published = sources.data ?? [];
    return published.find((item) => item.id === simSourceId) ?? pickSource(published);
  }, [sources.data, simSourceId]);

  // MONITOR solo aporta la huella de la fuente: sin ella no se puede decir si un resultado de
  // SIMULATE sigue describiendo los datos que el operador tiene delante.
  const monitor = useMonitor(
    source === null
      ? null
      : { sourceId: source.id, ref: 'head', manifestAgent: true, useModel: false },
  );

  const headDigest = revisions.find((revision) => revision.id === draft?.head)?.digest ?? null;
  const correlation = helper.data?.correlation ?? {
    state: 'unknown',
    label: 'Desconocida: sin consulta al helper',
    effectiveRevision: null,
    effectiveDigest: null,
  };

  const currentBasis = {
    source: monitor.data?.sourceFingerprint ?? null,
    baseDigest:
      simBase === 'empty'
        ? null
        : simBase === 'head'
          ? headDigest
          : (revisions.find((revision) => revision.id === simBase)?.digest ?? null),
    draftVersion: draft?.version ?? 0,
    model: null,
  };
  const stale = simulation === null ? [] : staleReasons(simulation, currentBasis);
  const counts = draft === null ? null : enabledCounts(draft.rules);

  function refreshRules(): void {
    void queryClient.invalidateQueries({ queryKey: rulesKeys.draft });
    void queryClient.invalidateQueries({ queryKey: rulesKeys.revisions });
    void queryClient.invalidateQueries({ queryKey: ['rules', 'diff'] });
    void queryClient.invalidateQueries({ queryKey: ['rules', 'validation'] });
  }

  function report(error: unknown, fallback: string): void {
    if (error instanceof ApiError) {
      if (error.code === 'revision_conflict') setConflict(error.message);
      setNotice({ tone: 'fail', text: error.message });
    } else {
      setNotice({ tone: 'fail', text: fallback });
    }
  }

  const submitRule = useMutation({
    mutationFn: async (payload: { input: RuleInput; acknowledge: boolean }) => {
      if (draft === null)
        throw new ApiError({ code: 'draft_missing', message: 'Sin borrador.' }, 0);
      const options = {
        expectedVersion: draft.version,
        acknowledgeEmptySelector: payload.acknowledge,
      };
      return dialog.kind === 'edit'
        ? updateRule(dialog.rule.id, payload.input, options)
        : createRule(payload.input, options);
    },
    onSuccess: () => {
      refreshRules();
      setNotice({ tone: 'ok', text: 'Regla guardada en el borrador: sin efecto de red.' });
    },
  });

  function select(next: string): void {
    const value = paramForTab(tabFromParam(next));
    setParams(value === null ? {} : { tab: value });
  }

  const metricCards: MetricCard[] = [
    {
      label: 'REGLAS EN EL BORRADOR',
      icon: 'rules',
      value: counts === null ? '—' : `${counts.enabled}/${counts.total}`,
      trend:
        counts === null
          ? '—'
          : `${counts.byKind.whitelist ?? 0} whitelist · ${counts.byKind.blacklist ?? 0} blacklist`,
      note:
        draft === null
          ? 'sin borrador'
          : `versión ${draft.version} · ${pending ? 'cambios sin guardar' : 'sin cambios pendientes'}`,
    },
    {
      label: 'REVISIÓN GUARDADA',
      icon: 'log',
      value: draft?.head ?? '—',
      trend: `digest ${shortDigest(headDigest)}`,
      note: 'guardar no aplica cambios de red',
    },
    {
      label: 'REVISIÓN EFECTIVA',
      icon: 'shield',
      value:
        correlation.effectiveRevision ??
        (helper.data?.record === null || helper.data?.record === undefined
          ? '?'
          : helper.data.record.ok
            ? 'ninguna'
            : '?'),
      trend: correlation.label.split(':')[0] ?? correlation.label,
      note:
        helper.data?.record === null || helper.data?.record === undefined
          ? 'helper sin consultar'
          : `helper consultado ${helper.data.record.at}`,
    },
  ];

  const chips = (
    <>
      <Chip dot={pending ? 'warn' : null}>
        {draft === null ? 'BORRADOR —' : `BORRADOR v${draft.version}`}
      </Chip>
      <Chip>{`HEAD ${draft?.head ?? '—'}`}</Chip>
      <Chip dot={correlation.state === 'reconciled' ? 'ok' : null}>
        {`EFECTIVA ${correlation.effectiveRevision ?? '—'}`}
      </Chip>
    </>
  );

  function body() {
    if (draftQuery.isError) {
      return (
        <Callout tone="fail" role="alert">
          No se pudo leer el borrador del almacén de políticas.
        </Callout>
      );
    }
    if (draft === null) return <LoadingState label="Consultando el borrador…" />;
    if (schemaQuery.data === undefined) {
      return <LoadingState label="Consultando el esquema de reglas…" />;
    }
    if (tab === 'Borrador y reglas') {
      return (
        <DraftTab
          draft={draft}
          pending={pending}
          diff={diff}
          validation={validation.data ?? null}
          correlation={correlation}
          effectiveRevision={correlation.effectiveRevision}
          consultedAt={helper.data?.record?.at ?? null}
          kernelConsistent={helper.data?.record?.kernelConsistent ?? null}
          monitorRef="head"
          onEdit={(rule) => setDialog({ kind: 'edit', rule })}
          onDelete={(rule) => setDialog({ kind: 'delete', rule })}
          onToggle={(rule) => {
            void setRuleEnabled(rule.id, !rule.enabled, draft.version)
              .then(() => {
                refreshRules();
                setNotice({
                  tone: 'ok',
                  text: `Regla ${rule.id} ${rule.enabled ? 'deshabilitada' : 'habilitada'} en el borrador.`,
                });
              })
              .catch((error: unknown) =>
                report(error, 'No se pudo cambiar el estado de la regla.'),
              );
          }}
          busy={submitRule.isPending}
        />
      );
    }
    if (tab === 'Simulación') {
      return (
        <SimulationTab
          sources={sources.data ?? []}
          sourceId={source?.id ?? ''}
          onSelectSource={setSimSourceId}
          bases={['head', 'empty', ...revisionIds]}
          base={simBase}
          onSelectBase={setSimBase}
          correlation={correlation}
          effectiveRevision={correlation.effectiveRevision}
          simulation={simulation}
          stale={stale}
          running={false}
          error={simError}
          onRun={() => {
            setSimError(null);
            void runSimulation(source?.id ?? null, simBase)
              .then((result) => setSimulation(result))
              .catch((error: unknown) =>
                setSimError(
                  error instanceof ApiError ? error.message : 'No se pudo simular el borrador.',
                ),
              );
          }}
        />
      );
    }
    if (tab === 'Aplicación') {
      return (
        <ApplyTab
          helper={
            helper.data ?? {
              record: null,
              checks: [],
              correlation,
              applyReady: false,
              unresolved: 0,
            }
          }
          revisions={revisionIds}
          target={applyTarget === '' ? (revisionIds[0] ?? '') : applyTarget}
          onSelectTarget={setApplyTarget}
          unresolved={operations.data?.unresolved ?? []}
          lastOperation={null}
          refreshing={false}
          onRefresh={() => {
            void refreshHelperStatus()
              .then(() => queryClient.invalidateQueries({ queryKey: rulesKeys.helper }))
              .catch((error: unknown) => report(error, 'El helper no respondió.'));
          }}
        />
      );
    }
    return (
      <HistoryTab
        revisions={revisions}
        oldRef={compareFrom}
        effectiveRevision={correlation.effectiveRevision}
        correlated={correlation.state === 'reconciled'}
        diff={compare.data ?? null}
        newRef={newRef}
        onCompare={(nextOld, nextNew) => {
          setOldRef(nextOld);
          setNewRef(nextNew);
        }}
        onRestore={(revisionId) => setDialog({ kind: 'restore', revision: revisionId })}
        operations={operations.data?.operations ?? []}
        evidences={evidence.data?.evidences ?? []}
      />
    );
  }

  const close = (): void => setDialog({ kind: 'none' });

  return (
    <PageFrame view="Reglas" chips={chips} chipsTourId="rules-chips">
      <PageHero
        eyebrow="Control del perímetro"
        title="Reglas y revisiones"
        subtitle="Whitelist y blacklist del agente aislado. Guardar crea una revisión sin efecto de red; aplicarla al namespace exige previsualizar y confirmar."
        actions={
          <div className={styles.heroActions} data-testid="hero-actions">
            <Button
              variant="primary"
              icon="add"
              onClick={() => setDialog({ kind: 'add' })}
              testId="new-rule"
              tourId="rule-editor-trigger"
            >
              Nueva regla
            </Button>
            <Button
              icon="save"
              disabled={!pending || draft === null}
              onClick={() => setDialog({ kind: 'save' })}
              testId="save-rev"
              tourId="save-revision-trigger"
              title="Guardar crea una revisión; no aplica cambios de red."
            >
              Guardar revisión
            </Button>
          </div>
        }
      />
      <MetricsStrip cards={metricCards} />
      {notice === null ? null : (
        <Callout tone={notice.tone} role={notice.tone === 'fail' ? 'alert' : 'status'}>
          {notice.text}
        </Callout>
      )}
      {conflict === null ? null : (
        <Panel
          title="Conflicto de edición"
          subtitle="Tu cambio se conserva; nada se sobrescribió"
          variant="policy"
          testId="panel-policy-conflict"
        >
          <Callout tone="warn">
            {`${conflict}. Viste la versión ${draft?.version ?? '—'} del borrador; el almacén ya está en otra versión (base ${draft?.base ?? 'vacía'}). Revisa la tabla y repite la operación sobre la versión actual.`}
          </Callout>
          <Button onClick={() => setConflict(null)} testId="conflict-drop">
            Descartar el aviso y seguir con la versión actual
          </Button>
        </Panel>
      )}
      <Tabs
        items={RULES_TABS}
        active={tab}
        onSelect={select}
        label="Secciones de Reglas"
        tourId="rules-tabs"
      />
      <div role="tabpanel" aria-label={tab}>
        {body()}
      </div>
      <PageFooter
        left="AIGate · AI-aware Network Security Gateway"
        right="Almacén local · laboratorio local"
      />
      {dialog.kind === 'add' || dialog.kind === 'edit' ? (
        <RuleEditorDialog
          key={dialog.kind === 'edit' ? dialog.rule.id : 'new'}
          rule={dialog.kind === 'edit' ? dialog.rule : null}
          schema={
            schemaQuery.data ?? {
              kinds: [],
              actions: [],
              allowedActions: {},
              protocols: [],
              directions: [],
              categories: [],
              defaultPriority: 100,
            }
          }
          onClose={close}
          onSubmit={(input, acknowledge) =>
            submitRule.mutateAsync({ input, acknowledge }).then(() => undefined)
          }
        />
      ) : null}
      {dialog.kind === 'delete' ? (
        <DeleteRuleDialog
          ruleId={dialog.rule.id}
          version={draft?.version ?? 0}
          onClose={close}
          onConfirm={() => {
            if (draft === null)
              return Promise.reject(
                new ApiError({ code: 'draft_missing', message: 'Sin borrador.' }, 0),
              );
            return deleteRule(dialog.rule.id, draft.version).then(() => {
              refreshRules();
              setNotice({ tone: 'ok', text: `Regla ${dialog.rule.id} eliminada del borrador.` });
            });
          }}
        />
      ) : null}
      {dialog.kind === 'save' ? (
        <SaveRevisionDialog
          base={draft?.base ?? null}
          version={draft?.version ?? 0}
          changes={diff === null ? '—' : diffSummary(diff)}
          onClose={close}
          onConfirm={(message) => {
            if (draft === null)
              return Promise.reject(
                new ApiError({ code: 'draft_missing', message: 'Sin borrador.' }, 0),
              );
            return saveRevision(message, draft.base, draft.version).then((saved) => {
              refreshRules();
              setNotice({
                tone: 'ok',
                text: `Revisión ${saved.revision.id} guardada; sin efecto de red.`,
              });
            });
          }}
        />
      ) : null}
      {dialog.kind === 'restore' ? (
        <RestoreRevisionDialog
          revision={dialog.revision}
          head={draft?.head ?? null}
          version={draft?.version ?? 0}
          pending={pending}
          changes={
            compare.data === null || compare.data === undefined ? '—' : diffSummary(compare.data)
          }
          onClose={close}
          onConfirm={() => {
            if (draft === null)
              return Promise.reject(
                new ApiError({ code: 'draft_missing', message: 'Sin borrador.' }, 0),
              );
            return restoreRevision(dialog.revision, draft.head, draft.version).then((restored) => {
              refreshRules();
              setNotice({
                tone: 'ok',
                text: `${restored.revision.id} publicada con las reglas de ${dialog.revision}.`,
              });
            });
          }}
        />
      ) : null}
    </PageFrame>
  );
}

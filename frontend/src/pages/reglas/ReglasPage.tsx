import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import {
  confirmOperation,
  fetchConfirmation,
  prepareOperation,
  refreshHelperStatus,
  resolveOperation,
  type Confirmation,
  type Operation,
} from '../../api/enforcement';
import { ApiError } from '../../api/errors';
import {
  createRule,
  deleteRule,
  fetchDraft,
  restoreRevision,
  saveRevision,
  setRuleEnabled,
  updateRule,
  type Rule,
  type RuleInput,
} from '../../api/rules';
import {
  modelBasis,
  runSimulation,
  staleReasons,
  type RecomputeCause,
  type Simulation,
} from '../../api/simulation';
import { RULES_TABS, paramForTab, tabFromParam, tabLabel } from '../../app/navigation';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { Chip } from '../../components/ui/Chip/Chip';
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
  useHelperStatus,
  useOperations,
  useRecoveries,
  useRevisions,
  useRulesSchema,
  useValidation,
} from '../../hooks/useRules';
import { useVerificationEvidence } from '../../hooks/useVerification';
import { useSourceUpload } from '../../hooks/useSourceUpload';
import { useMonitor, useSources } from '../../hooks/useTraffic';
import { TOUR_ACTION_EVENT, type TourActionDetail } from '../../features/tours/targets';
import { diffSummary, enabledCounts, shortDigest } from '../../presentation/rules';
import { pickSource } from '../../presentation/source';
import { ApplyTab, type OperationKind } from './ApplyTab';
import { VerificationPanel } from './VerificationPanel';
import { DraftTab } from './DraftTab';
import { HistoryTab } from './HistoryTab';
import {
  ConflictDialog,
  DeleteRuleDialog,
  RestoreRevisionDialog,
  SaveRevisionDialog,
  type ConflictState,
} from './RuleDialogs';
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
  const evidence = useVerificationEvidence();
  const recoveries = useRecoveries();
  const sources = useSources();
  const draft = draftQuery.data ?? null;
  const revisions = revisionsQuery.data ?? [];
  const revisionIds = revisions.map((revision) => revision.id);
  const sourceIds = (sources.data ?? []).map((item) => item.id);

  const diffDraft = useDiff('head', 'draft');
  const validation = useValidation(draft?.rules, draft?.version ?? 0);
  const diff = diffDraft.data ?? null;
  const pending =
    diff !== null && diff.added.length + diff.removed.length + diff.changed.length > 0;

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  useEffect(() => {
    /**
     * Un paso del tutorial pide abrir el editor (lo que el baseline hacía con `prepare`).
     * Es estado de vista: no crea nada, y el alta solo ocurre si el operador pulsa «Añadir al
     * borrador». La orden del motor nunca escribe en el almacén.
     */
    function onTourAction(event: Event): void {
      const detail = (event as CustomEvent<TourActionDetail>).detail;
      if (detail.action === 'open-rule-editor') setDialog({ kind: 'add' });
    }
    window.addEventListener(TOUR_ACTION_EVENT, onTourAction);
    return () => window.removeEventListener(TOUR_ACTION_EVENT, onTourAction);
  }, []);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  // Como el baseline: se compara desde la revisión publicada más reciente (`index=min(1, len)`).
  const [oldRef, setOldRef] = useState('');
  const [newRef, setNewRef] = useState('draft');
  // Sin elección explícita se compara desde la revisión publicada más reciente, como el baseline
  // (`index=min(1, len(ids))` en `_history_tab`); la consulta usa esa misma referencia.
  const compareFrom = oldRef === '' ? (revisionIds[0] ?? '') : oldRef;
  const compare = useDiff(compareFrom, newRef);

  const [simSourceId, setSimSourceId] = useState<string | null>(null);
  const [simBase, setSimBase] = useState('head');
  const [simUseModel, setSimUseModel] = useState(false);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [simCause, setSimCause] = useState<RecomputeCause | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  // Cargar eventos es un estado de la vista de simulación: la fuente creada pasa a ser la elegida.
  const upload = useSourceUpload(sourceIds, (created) => setSimSourceId(created.id));
  const [applyTarget, setApplyTarget] = useState('');
  // Cadena de aplicación: la confirmación preparada en el servidor y el reconocimiento explícito.
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [lastOperation, setLastOperation] = useState<Operation | null>(null);
  const [applyBusy, setApplyBusy] = useState<'prepare' | 'confirm' | 'resolve' | null>(null);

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
    model: modelBasis(simUseModel, simulation),
  };
  const stale = simulation === null ? [] : staleReasons(simulation, currentBasis);
  const counts = draft === null ? null : enabledCounts(draft.rules);

  /**
   * Recalcula la simulación. `cause` distingue la acción del operador del refresco explícito de un
   * resultado obsoleto, y la vista lo publica en «Origen del resultado». Ninguna de las dos ocurre
   * sola: no hay efecto que relance SIMULATE al cambiar fuente, base, borrador o modelo.
   */
  function runSim(cause: RecomputeCause): void {
    setSimError(null);
    void runSimulation(source?.id ?? null, simBase, simUseModel)
      .then((result) => {
        setSimulation(result);
        setSimCause(cause);
      })
      .catch((error: unknown) =>
        setSimError(error instanceof ApiError ? error.message : 'No se pudo simular el borrador.'),
      );
  }

  function refreshRules(): void {
    void queryClient.invalidateQueries({ queryKey: rulesKeys.draft });
    void queryClient.invalidateQueries({ queryKey: rulesKeys.revisions });
    void queryClient.invalidateQueries({ queryKey: ['rules', 'diff'] });
    void queryClient.invalidateQueries({ queryKey: ['rules', 'validation'] });
  }

  function report(error: unknown, fallback: string, conflict?: ConflictState): void {
    if (error instanceof ApiError) {
      // Un 409 no es un fallo del operador: el cambio se conserva y se le ofrece reaplicarlo.
      if (conflict !== undefined && error.code === 'revision_conflict') {
        setConflict(conflict);
        // Un solo modal a la vez: la confirmación que provocó el 409 se cierra y el cambio que el
        // operador confirmó sigue vivo en el diálogo de conflicto, listo para reaplicarse.
        setDialog({ kind: 'none' });
        setNotice({
          tone: 'warn',
          text: 'Otro escritor cambió el borrador: tu cambio se conserva abajo.',
        });
        // El diálogo de conflicto nombra la versión vigente: hay que releerla del almacén, no
        // ofrecer el reintento con la versión obsoleta que provocó el rechazo.
        refreshRules();
        return;
      }
      setNotice({ tone: 'fail', text: error.message });
    } else {
      setNotice({ tone: 'fail', text: fallback });
    }
  }

  /**
   * Reaplica un cambio que quedó en conflicto, solo cuando el operador lo confirma.
   *
   * La versión con la que se reintenta se lee del almacén **en este momento**, no de la que tenía
   * la vista al abrir el diálogo: reintentar con la versión que ya provocó el 409 volvería a
   * fallar, y la confirmación del operador merece la versión vigente.
   */
  async function reapply(conflict: ConflictState): Promise<void> {
    if (draft === null) return;
    const latest = await fetchDraft();
    if (conflict.op === 'add' || conflict.op === 'update') {
      const options = {
        expectedVersion: latest.version,
        acknowledgeEmptySelector: conflict.acknowledge,
      };
      const exists = latest.rules.some((rule) => rule.id === conflict.rule.id);
      if (exists) await updateRule(conflict.rule.id, conflict.rule, options);
      else await createRule(conflict.rule, options);
    } else if (conflict.op === 'delete') {
      await deleteRule(conflict.ruleId, latest.version);
    } else if (conflict.op === 'enable') {
      await setRuleEnabled(conflict.ruleId, conflict.enabled, latest.version);
    } else if (conflict.op === 'save') {
      await saveRevision(conflict.text, latest.head, latest.version);
    } else if (conflict.op === 'restore') {
      await restoreRevision(conflict.revision, latest.head, latest.version);
    }
    refreshRules();
    setNotice({ tone: 'ok', text: 'Cambio aplicado conscientemente sobre la versión actual.' });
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
      return schemaQuery.isError ? (
        <Callout tone="fail" role="alert">
          No se pudo leer el esquema de reglas del dominio: el editor no puede ofrecer tipos ni
          acciones sin él.
        </Callout>
      ) : (
        <LoadingState label="Consultando el esquema de reglas…" />
      );
    }
    if (tab === 'borrador') {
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
                report(error, 'No se pudo cambiar el estado de la regla.', {
                  op: 'enable',
                  ruleId: rule.id,
                  enabled: !rule.enabled,
                  seenVersion: draft.version,
                  message: error instanceof ApiError ? error.message : 'conflicto de versión',
                }),
              );
          }}
          busy={submitRule.isPending}
        />
      );
    }
    if (tab === 'simulacion') {
      return (
        <SimulationTab
          sources={sources.data ?? []}
          sourceId={source?.id ?? ''}
          onSelectSource={setSimSourceId}
          bases={['head', 'empty', ...revisionIds]}
          revisions={revisions}
          head={draft.head}
          onUpload={upload.upload}
          uploading={upload.uploading}
          uploadNotice={upload.notice}
          base={simBase}
          onSelectBase={setSimBase}
          correlation={correlation}
          effectiveRevision={correlation.effectiveRevision}
          simulation={simulation}
          stale={stale}
          useModel={simUseModel}
          onUseModel={setSimUseModel}
          recomputed={simCause}
          onRefresh={() => runSim('refresh')}
          running={false}
          error={simError}
          onRun={() => runSim('operator')}
        />
      );
    }
    if (tab === 'aplicacion') {
      return (
        <div className={styles.gridHistory}>
          <div className={styles.column}>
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
              lastOperation={lastOperation}
              confirmation={confirmation}
              preparing={applyBusy === 'prepare'}
              confirming={applyBusy === 'confirm'}
              resolving={applyBusy === 'resolve'}
              onPrepare={prepare}
              onConfirm={confirm}
              onResolve={resolve}
              refreshing={false}
              onRefresh={() => {
                void refreshHelperStatus()
                  .then(() => queryClient.invalidateQueries({ queryKey: rulesKeys.helper }))
                  .catch((error: unknown) => report(error, 'El helper no respondió.'));
              }}
              acknowledged={acknowledged}
              onAcknowledge={setAcknowledged}
            />
          </div>
          <div className={styles.columnNarrow}>
            <VerificationPanel />
          </div>
        </div>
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
        recoveries={recoveries.data?.recoveries ?? []}
        recoveriesUnreadable={recoveries.data?.unreadable ?? false}
        resolving={applyBusy === 'resolve'}
        onResolve={resolve}
      />
    );
  }

  /**
   * Prepara una operación de red. El servidor persiste la petición exacta y devuelve el contexto
   * que el operador aprueba; nada se envía todavía. El reconocimiento se reinicia porque pertenece
   * a *esa* confirmación, no a la anterior.
   */
  function prepare(kind: OperationKind, ref?: string): void {
    setApplyBusy('prepare');
    void prepareOperation(kind, ref)
      .then((prepared) => {
        setConfirmation(prepared);
        setAcknowledged(false);
        setNotice({
          tone: 'info',
          text: `${prepared.label} preparada: revisa el contexto y confirma. No se ha enviado nada.`,
        });
      })
      .catch((error: unknown) =>
        report(error, 'No se pudo preparar la operación: el helper no está disponible.'),
      )
      .finally(() => setApplyBusy(null));
  }

  /** Confirma la preparación vigente: una sola petición, con el id de esa confirmación. */
  function confirm(): void {
    if (confirmation === null) return;
    const id = confirmation.id;
    setApplyBusy('confirm');
    void confirmOperation(id, acknowledged)
      .then((operation) => {
        setLastOperation(operation);
        setConfirmation(null);
        setAcknowledged(false);
        refreshOperations();
        setNotice({
          tone: operation.state === 'success' ? 'ok' : 'warn',
          text: `Operación ${operation.id}: ${operation.label}.${
            operation.resolved ? '' : ' Su resultado es desconocido: resuélvela.'
          }`,
        });
      })
      .catch((error: unknown) => {
        // Un rechazo no se reintenta solo: la confirmación puede haber quedado invalidada.
        report(error, 'La operación no se pudo confirmar.');
        void refreshConfirmation(id);
      })
      .finally(() => setApplyBusy(null));
  }

  /**
   * Resuelve una operación de resultado desconocido reenviando **la misma** petición persistida.
   * Ningún botón crea otra operación ni cambia el identificador: eso lo garantiza el servidor.
   */
  function resolve(id: string): void {
    setApplyBusy('resolve');
    void resolveOperation(id)
      .then((operation) => {
        setLastOperation(operation);
        refreshOperations();
        setNotice({ tone: operation.resolved ? 'ok' : 'warn', text: operation.label });
      })
      .catch((error: unknown) => report(error, 'La operación no se pudo resolver.'))
      .finally(() => setApplyBusy(null));
  }

  function refreshOperations(): void {
    void queryClient.invalidateQueries({ queryKey: rulesKeys.operations });
    void queryClient.invalidateQueries({ queryKey: rulesKeys.helper });
    void queryClient.invalidateQueries({ queryKey: rulesKeys.recoveries });
  }

  /** Relee el estado de la confirmación emitida (lectura pura) para mostrar por qué no vale. */
  async function refreshConfirmation(id: string): Promise<void> {
    try {
      setConfirmation(await fetchConfirmation(id));
    } catch {
      setConfirmation(null);
    }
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
      <MetricsStrip cards={metricCards} tourId="rules-metrics" />
      {notice === null ? null : (
        <Callout tone={notice.tone} role={notice.tone === 'fail' ? 'alert' : 'status'}>
          {notice.text}
        </Callout>
      )}
      <Tabs
        items={RULES_TABS}
        active={tab}
        onSelect={select}
        label="Secciones de Reglas"
        tourId="rules-tabs"
      />
      <div role="tabpanel" aria-label={tabLabel(tab)}>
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
          onSubmit={async (input, acknowledge) => {
            try {
              await submitRule.mutateAsync({ input, acknowledge });
            } catch (error: unknown) {
              if (
                error instanceof ApiError &&
                error.code === 'revision_conflict' &&
                draft !== null
              ) {
                setConflict({
                  op: dialog.kind === 'edit' ? 'update' : 'add',
                  rule: input,
                  acknowledge,
                  seenVersion: draft.version,
                  message: error.message,
                });
                setNotice({
                  tone: 'warn',
                  text: 'Otro escritor cambió el borrador: tu regla se conserva justo aquí.',
                });
                refreshRules();
              }
              throw error;
            }
          }}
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
            const ruleId = dialog.rule.id;
            return deleteRule(ruleId, draft.version).then(
              () => {
                refreshRules();
                setNotice({ tone: 'ok', text: `Regla ${ruleId} eliminada del borrador.` });
              },
              (error: unknown) => {
                report(error, 'No se pudo eliminar la regla.', {
                  op: 'delete',
                  ruleId,
                  seenVersion: draft.version,
                  message: error instanceof ApiError ? error.message : 'conflicto de versión',
                });
                throw error;
              },
            );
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
            return saveRevision(message, draft.head, draft.version).then(
              (saved) => {
                refreshRules();
                setNotice({
                  tone: 'ok',
                  text: `Revisión ${saved.revision.id} guardada; sin efecto de red.`,
                });
              },
              (error: unknown) => {
                report(error, 'No se guardó la revisión.', {
                  op: 'save',
                  text: message,
                  seenVersion: draft.version,
                  message: error instanceof ApiError ? error.message : 'conflicto de versión',
                });
                throw error;
              },
            );
          }}
        />
      ) : null}
      {conflict === null || draft === null ? null : (
        <ConflictDialog
          conflict={conflict}
          draft={draft}
          onClose={() => setConflict(null)}
          onReapply={() => reapply(conflict)}
        />
      )}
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
            const revision = dialog.revision;
            return restoreRevision(revision, draft.head, draft.version).then(
              (restored) => {
                refreshRules();
                setNotice({
                  tone: 'ok',
                  text: `${restored.revision.id} publicada con las reglas de ${revision}.`,
                });
              },
              (error: unknown) => {
                report(error, 'No se restauró la revisión.', {
                  op: 'restore',
                  revision,
                  seenVersion: draft.version,
                  message: error instanceof ApiError ? error.message : 'conflicto de versión',
                });
                throw error;
              },
            );
          }}
        />
      ) : null}
    </PageFrame>
  );
}

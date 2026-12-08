import { useState } from 'react';

import { Badge } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { Card } from '../../../../components/ui/Card/Card';
import {
  ErrorMessage,
  type ErrorMessageDetail,
} from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { Loading } from '../../../../components/ui/Loading/Loading';
import { Table } from '../../../../components/ui/Table/Table';
import { describeError } from '../../../../api/errors';
import {
  useCreateRule,
  useDeleteRule,
  useRuleDraft,
  useRuleSchema,
  useSetRuleEnabled,
  useUpdateRule,
  useValidateRules,
} from '../../hooks/useRules';
import {
  EMPTY_FILTERS,
  RULE_ERROR_CODES,
  distinctScopes,
  filterRules,
  type PolicyRule,
  type RuleFiltersValue,
  type RulePayload,
  type RuleValidationReport,
} from '../../types';
import { DeleteRuleDialog } from '../DeleteRuleDialog/DeleteRuleDialog';
import { RuleConflictDialog } from '../RuleConflictDialog/RuleConflictDialog';
import { RuleEditor } from '../RuleEditor/RuleEditor';
import { RuleFilters } from '../RuleFilters/RuleFilters';
import { RulesTable } from '../RulesTable/RulesTable';
import styles from './RulesBoard.module.css';

/**
 * Tablero del borrador: tabla, filtros, editor y diálogos.
 *
 * La vista no decide nada sobre la política. Toda mutación viaja con la
 * `expected_version` del borrador que el operador ve, y el backend responde o
 * rechaza con su código: `409 revision_conflict` abre el diálogo de conflicto y
 * `422 rule_invalid` se presenta con su `code` y sus `fields`.
 */
export function RulesBoard() {
  const schema = useRuleSchema();
  const draft = useRuleDraft();
  const create = useCreateRule();
  const update = useUpdateRule();
  const remove = useDeleteRule();
  const toggle = useSetRuleEnabled();
  const validation = useValidateRules();

  const [filters, setFilters] = useState<RuleFiltersValue>(EMPTY_FILTERS);
  const [editing, setEditing] = useState<PolicyRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PolicyRule | null>(null);
  const [conflict, setConflict] = useState<ErrorMessageDetail | null>(null);
  const [editorError, setEditorError] = useState<ErrorMessageDetail | null>(null);
  const [deleteError, setDeleteError] = useState<ErrorMessageDetail | null>(null);
  const [boardError, setBoardError] = useState<ErrorMessageDetail | null>(null);
  const [report, setReport] = useState<RuleValidationReport | null>(null);

  const rules = draft.data?.rules ?? [];
  const version = draft.data?.version ?? 0;
  const visible = filterRules(rules, filters);
  const busyId = toggle.isPending && toggle.variables ? toggle.variables.ruleId : null;

  const openEditor = (target: PolicyRule | 'new') => {
    setEditorError(null);
    setEditing(target);
  };

  const closeEditor = () => {
    setEditing(null);
    setEditorError(null);
  };

  const submitRule = (payload: RulePayload, acknowledgeEmptySelector: boolean) => {
    const options = { payload, expectedVersion: version, acknowledgeEmptySelector };
    const onError = (error: unknown) => {
      const description = describeError(error);
      if (description.code === RULE_ERROR_CODES.conflict) {
        setConflict(description);
        return;
      }
      setEditorError(description);
    };
    if (editing === 'new') {
      create.mutate(options, { onSuccess: closeEditor, onError });
      return;
    }
    if (editing) {
      update.mutate({ ...options, ruleId: editing.id }, { onSuccess: closeEditor, onError });
    }
  };

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(
      { ruleId: deleting.id, expectedVersion: version },
      {
        onSuccess: () => {
          setDeleting(null);
          setDeleteError(null);
        },
        onError: (error) => {
          const description = describeError(error);
          if (description.code === RULE_ERROR_CODES.conflict) {
            setDeleting(null);
            setConflict(description);
            return;
          }
          setDeleteError(description);
        },
      },
    );
  };

  const toggleEnabled = (rule: PolicyRule) => {
    setBoardError(null);
    toggle.mutate(
      { ruleId: rule.id, enabled: !rule.enabled, expectedVersion: version },
      {
        onError: (error) => {
          const description = describeError(error);
          if (description.code === RULE_ERROR_CODES.conflict) setConflict(description);
          else setBoardError(description);
        },
      },
    );
  };

  const runValidation = () => {
    setReport(null);
    validation.mutate(rules, {
      onSuccess: setReport,
      onError: (error) => setBoardError(describeError(error)),
    });
  };

  const schemaError = schema.isError ? describeError(schema.error) : null;
  const draftError = draft.isError ? describeError(draft.error) : null;

  return (
    <div className={styles.board}>
      <Card
        title="Borrador vigente"
        subtitle="Las reglas se editan aquí. Publicar una revisión es un paso aparte y nunca aplica nada."
        tools={
          <div className={styles.tools}>
            <Badge tone="neutral">versión {version}</Badge>
            {draft.data?.head ? <Badge tone="info">head {draft.data.head}</Badge> : null}
            <Button
              variant="ghost"
              size="sm"
              icon="check"
              onClick={runValidation}
              loading={validation.isPending}
              disabled={rules.length === 0}
            >
              Validar borrador
            </Button>
            <Button variant="primary" size="sm" icon="rules" onClick={() => openEditor('new')}>
              Nueva regla
            </Button>
          </div>
        }
      >
        {boardError ? (
          <ErrorMessage
            title="La operación no se aplicó"
            error={boardError}
            className={styles.spaced}
          />
        ) : null}

        {schemaError ? (
          <ErrorMessage
            title="No se pudo leer el contrato del editor"
            error={schemaError}
            onRetry={() => void schema.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : null}

        {draftError ? (
          <ErrorMessage
            title="No se pudo leer el borrador"
            error={draftError}
            onRetry={() => void draft.refetch()}
            retryLabel="Volver a consultar"
          />
        ) : null}

        {schema.isPending || draft.isPending ? (
          <Loading label="Consultando el borrador" detail="/api/v1/rules/draft" />
        ) : null}

        {draft.data && schema.data ? (
          <>
            <RuleFilters
              value={filters}
              onChange={setFilters}
              kinds={schema.data.kinds}
              actions={schema.data.actions}
              scopes={distinctScopes(rules)}
              shown={visible.length}
              total={rules.length}
            />
            <RulesTable
              rules={visible}
              selectedId={editing && editing !== 'new' ? editing.id : null}
              onSelect={(rule) => openEditor(rule)}
              onToggleEnabled={toggleEnabled}
              onDelete={(rule) => {
                setDeleteError(null);
                setDeleting(rule);
              }}
              busyId={busyId}
              empty={
                rules.length === 0
                  ? 'El borrador no tiene reglas: añade la primera para que una revisión pueda publicarse.'
                  : 'Ninguna regla coincide con los filtros.'
              }
            />
          </>
        ) : null}

        {report ? (
          <div className={styles.report} aria-live="polite">
            <p className={styles.reportHead}>
              <Badge tone={report.ok ? 'allow' : 'block'} icon={report.ok ? 'check' : 'ban'}>
                {report.ok ? 'sin errores' : 'con errores'}
              </Badge>
              <span>
                {report.errors.length} errores · {report.warnings.length} advertencias
              </span>
            </p>
            {[...report.errors, ...report.warnings].map((issue) => (
              <p key={`${issue.ruleId}-${issue.field}-${issue.code}`} className={styles.issue}>
                <code>{issue.code}</code> {issue.ruleId ? `${issue.ruleId}.` : ''}
                {issue.field}: {issue.message}
              </p>
            ))}
          </div>
        ) : null}
      </Card>

      {editing && schema.data ? (
        <Card surface="panel-side" title="Editor de regla">
          <RuleEditor
            key={editing === 'new' ? `new-${version}` : `${editing.id}-${version}`}
            schema={schema.data}
            rule={editing === 'new' ? null : editing}
            draftVersion={version}
            error={editorError}
            submitting={create.isPending || update.isPending}
            onSubmit={submitRule}
            onCancel={closeEditor}
          />
        </Card>
      ) : null}

      {editing === null && rules.length === 0 && draft.data ? (
        <Card surface="plain">
          <EmptyState
            icon="rules"
            title="Todavía no hay reglas en el borrador"
            description="Una revisión puede guardarse sin reglas, pero solo las reglas declaradas se traducen a filtro de red."
            action={
              <Button variant="primary" icon="rules" onClick={() => openEditor('new')}>
                Crear la primera regla
              </Button>
            }
          />
        </Card>
      ) : null}

      {schema.data ? (
        <Card
          title="Límites de los selectores"
          subtitle="Publicado por el backend en /api/v1/rules/schema: qué se puede traducir a filtro de red y con qué mecanismo."
        >
          <Table
            columns={[
              { key: 'selector', header: 'Selector', render: (row) => <code>{row.selector}</code> },
              { key: 'decision', header: 'Decisión', render: (row) => row.decision },
              { key: 'mechanism', header: 'Mecanismo', render: (row) => row.mechanism },
              { key: 'limitation', header: 'Limitación', render: (row) => row.limitation },
            ]}
            rows={schema.data.selectorTable}
            rowKey={(row) => row.selector}
            caption="Tabla de límites de selectores"
            empty="El contrato no publica límites por selector."
          />
        </Card>
      ) : null}

      <RuleConflictDialog
        open={conflict !== null}
        conflict={conflict}
        onClose={() => setConflict(null)}
        onReload={() => {
          setConflict(null);
          setEditorError(null);
          setDeleteError(null);
          void draft.refetch();
        }}
      />

      <DeleteRuleDialog
        open={deleting !== null}
        rule={deleting}
        error={deleteError}
        loading={remove.isPending}
        onConfirm={confirmDelete}
        onClose={() => {
          setDeleting(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}

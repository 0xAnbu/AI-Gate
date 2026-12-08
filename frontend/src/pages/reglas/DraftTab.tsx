import { useState } from 'react';

import type { Diff, Draft, Rule, Validation } from '../../api/rules';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { MultiSelect } from '../../components/ui/Form/MultiSelect';
import { Select } from '../../components/ui/Form/Select';
import { TextInput } from '../../components/ui/Form/TextInput';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState, LoadingState } from '../../components/ui/States/States';
import {
  KIND_LABELS,
  kindBadge,
  issuesByRule,
  selectorRows,
  shortDigest,
} from '../../presentation/rules';
import styles from './ReglasPage.module.css';

export interface DraftTabProps {
  readonly draft: Draft;
  /** Digest del HEAD guardado; `null` cuando todavía no hay revisión publicada. */
  readonly headDigest: string | null;
  /** `true` cuando el borrador difiere del HEAD guardado. */
  readonly pending: boolean;
  readonly diff: Diff | null;
  readonly validation: Validation | null;
  /** Estado de la revisión efectiva correlacionada, tal como lo publica el helper. */
  readonly correlation: { readonly state: string; readonly label: string };
  readonly effectiveRevision: string | null;
  readonly consultedAt: string | null;
  readonly kernelConsistent: boolean | null;
  /** Revisión que evalúa Tráfico (`monitor_ref`), informativa. */
  readonly monitorRef: string;
  readonly onEdit: (rule: Rule) => void;
  readonly onDelete: (rule: Rule) => void;
  readonly onToggle: (rule: Rule) => void;
  readonly busy: boolean;
}

/**
 * Pestaña «Borrador y reglas» (`rules._draft_tab`).
 *
 * Tabla de reglas con buscador y filtro por tipo, insignias de tipo/acción, selectores por
 * dimensión, estado (habilitada/deshabilitada y válida o con avisos), y las acciones de editar,
 * habilitar/deshabilitar y eliminar. A la derecha, las revisiones (guardada, borrador y efectiva),
 * la validación por campo y los cambios HEAD → borrador.
 */
export function DraftTab({
  draft,
  headDigest,
  pending,
  diff,
  validation,
  correlation,
  effectiveRevision,
  consultedAt,
  kernelConsistent,
  monitorRef,
  onEdit,
  onDelete,
  onToggle,
  busy,
}: DraftTabProps) {
  const [query, setQuery] = useState('');
  const [kinds, setKinds] = useState<readonly string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const shown = draft.rules.filter((rule) => {
    if (kinds.length > 0 && !kinds.includes(rule.kind)) return false;
    if (query === '') return true;
    return JSON.stringify(rule).toLowerCase().includes(query.toLowerCase());
  });
  const issues = validation === null ? new Map<string, number>() : issuesByRule(validation);
  const selected = draft.rules.find((rule) => rule.id === selectedId) ?? shown[0] ?? null;

  return (
    <div className={styles.grid}>
      <div className={styles.column}>
        <Panel
          title="Reglas del borrador"
          subtitle="Precedencia: whitelist → blacklist → determinista → ML → por defecto"
          testId="panel-rules"
        >
          <div className={styles.row}>
            <TextInput
              label="Buscar regla, destino o motivo"
              value={query}
              onChange={setQuery}
              placeholder="id, IP, puerto, dominio…"
              testId="r-query"
            />
            <MultiSelect
              label="Tipo"
              testId="r-kinds"
              options={Object.keys(KIND_LABELS)}
              values={kinds}
              onChange={setKinds}
              placeholder="Todos"
            />
          </div>
          {draft.rules.length === 0 ? (
            <EmptyState title="El borrador no tiene reglas. Crea una whitelist o una blacklist." />
          ) : shown.length === 0 ? (
            <EmptyState title="Ninguna regla coincide con la búsqueda." />
          ) : (
            <>
              <DataTable
                testId="rules-table"
                label="Reglas del borrador"
                columns={[
                  'Regla y motivo',
                  'Tipo · acción',
                  'Ámbito',
                  'Selectores (Y entre filas)',
                  'Estado',
                ]}
                rows={shown.map((rule) =>
                  rowCells(
                    <>
                      <div className={styles.name}>{rule.id}</div>
                      <div className={styles.sub}>{rule.reason}</div>
                    </>,
                    <div className={styles.stack}>
                      <Badge kind={kindBadge(rule.kind)} dot={false}>
                        {rule.kind}
                      </Badge>
                      <Badge
                        tone={
                          rule.action === 'ALLOW'
                            ? 'allow'
                            : rule.action === 'BLOCK'
                              ? 'block'
                              : 'alert'
                        }
                      >
                        {rule.action}
                      </Badge>
                    </div>,
                    <>
                      {rule.scope}
                      <div className={styles.sub}>{`prioridad ${rule.priority}`}</div>
                    </>,
                    selectorRows(rule.match).length === 0 ? (
                      <Badge tone="warn" dot={false}>
                        sin selectores: todo el ámbito
                      </Badge>
                    ) : (
                      <div className={styles.stack}>
                        {selectorRows(rule.match).map((row) => (
                          <span key={row.key}>
                            {`${row.key}=`}
                            <code className={styles.code}>{row.value}</code>
                          </span>
                        ))}
                      </div>
                    ),
                    <div className={styles.stack}>
                      <Badge tone={rule.enabled ? 'ok' : 'info'} dot={false}>
                        {rule.enabled ? 'habilitada' : 'deshabilitada'}
                      </Badge>
                      {issues.has(rule.id) ? (
                        <Badge tone="warn" dot={false}>
                          {`${issues.get(rule.id) ?? 0} aviso(s)`}
                        </Badge>
                      ) : (
                        <Badge tone="ok" dot={false}>
                          válida
                        </Badge>
                      )}
                    </div>,
                  ),
                )}
                wrap
              />
              <div className={styles.rowActions}>
                <Select
                  label="Regla seleccionada"
                  testId="r-selected"
                  value={selected?.id ?? ''}
                  onChange={(value) => setSelectedId(value)}
                  options={shown.map((rule) => ({ value: rule.id, label: rule.id }))}
                />
                <Button
                  icon="chevron"
                  disabled={busy || selected === null}
                  onClick={() => (selected === null ? undefined : onEdit(selected))}
                  testId="r-edit"
                  block
                >
                  Editar
                </Button>
                <Button
                  disabled={busy || selected === null}
                  onClick={() => (selected === null ? undefined : onToggle(selected))}
                  testId="r-toggle"
                  block
                >
                  {selected === null || selected.enabled ? 'Deshabilitar' : 'Habilitar'}
                </Button>
                <Button
                  icon="ban"
                  disabled={busy || selected === null}
                  onClick={() => (selected === null ? undefined : onDelete(selected))}
                  testId="r-delete"
                  block
                >
                  Eliminar
                </Button>
              </div>
            </>
          )}
        </Panel>
      </div>
      <div className={styles.columnNarrow}>
        <Panel
          title="Revisiones"
          subtitle="Guardada, borrador y efectiva"
          variant="side"
          testId="panel-side-revisions"
        >
          <KeyValue
            testId="revisions-summary"
            rows={[
              { label: 'HEAD guardado', value: draft.head ?? 'vacía' },
              { label: 'Base del borrador', value: draft.base ?? 'vacía' },
              { label: 'Versión del borrador', value: `${draft.version}` },
              {
                label: 'Cambios pendientes',
                value: (
                  <Badge tone={pending ? 'warn' : 'ok'} dot={false}>
                    {pending ? 'sí' : 'no'}
                  </Badge>
                ),
              },
              {
                label: 'Borrador obsoleto',
                value: (
                  <Badge tone={draft.head !== draft.base ? 'fail' : 'ok'} dot={false}>
                    {draft.head !== draft.base ? 'sí' : 'no'}
                  </Badge>
                ),
              },
              { label: 'Evaluada en Tráfico', value: monitorRef === 'head' ? 'head' : monitorRef },
              { label: 'Efectiva (helper)', value: effectiveRevision ?? <Absent /> },
              { label: 'Correlación', value: correlation.label },
              {
                label: 'Kernel coherente',
                value: kernelConsistent === null ? <Absent /> : kernelConsistent ? 'sí' : 'no',
              },
              { label: 'Consultado', value: consultedAt ?? <Absent /> },
            ]}
          />
          <SectionTitle>Digest del HEAD</SectionTitle>
          <code className={styles.code}>{shortDigest(headDigest)}</code>
        </Panel>
        <Panel
          title="Validación"
          subtitle="Errores por campo y solapamientos"
          testId="panel-policy-validation"
        >
          {validation === null ? (
            <LoadingState label="Validando el borrador…" />
          ) : validation.errors.length + validation.warnings.length === 0 ? (
            <EmptyState title="Sin errores ni advertencias de solapamiento." />
          ) : (
            <DataTable
              label="Validación del borrador"
              columns={['Nivel', 'Regla', 'Código', 'Detalle']}
              rows={[
                ...validation.errors.map((issue) =>
                  rowCells(
                    <Badge tone="fail" dot={false}>
                      error
                    </Badge>,
                    issue.rule_id ?? '—',
                    issue.code,
                    issue.message,
                  ),
                ),
                ...validation.warnings.map((issue) =>
                  rowCells(
                    <Badge tone="warn" dot={false}>
                      aviso
                    </Badge>,
                    issue.rule_id ?? '—',
                    issue.code,
                    issue.message,
                  ),
                ),
              ]}
              wrap
            />
          )}
          <SectionTitle>Cambios HEAD → borrador</SectionTitle>
          {diff === null ? null : diff.added.length + diff.removed.length + diff.changed.length ===
            0 ? (
            <p className={styles.muted}>Sin cambios pendientes</p>
          ) : (
            <DataTable
              label="Cambios HEAD → borrador"
              columns={['', 'Regla']}
              rows={[
                ...diff.added.map((rule) =>
                  rowCells(
                    <Badge tone="ok" dot={false}>
                      +
                    </Badge>,
                    rule.id,
                  ),
                ),
                ...diff.removed.map((rule) =>
                  rowCells(
                    <Badge tone="fail" dot={false}>
                      −
                    </Badge>,
                    rule.id,
                  ),
                ),
                ...diff.changed.map((change) =>
                  rowCells(
                    <Badge tone="warn" dot={false}>
                      ~
                    </Badge>,
                    `${change.ruleId}: ${change.fields.join(', ')}`,
                  ),
                ),
              ]}
            />
          )}
          {pending ? null : (
            <Callout tone="info">
              El borrador coincide con el HEAD guardado: no hay nada que guardar.
            </Callout>
          )}
        </Panel>
      </div>
    </div>
  );
}

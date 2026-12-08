import { useState } from 'react';

import { Alert } from '../../../../components/ui/Alert/Alert';
import { Button } from '../../../../components/ui/Button/Button';
import {
  ErrorMessage,
  type ErrorMessageDetail,
} from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Input } from '../../../../components/ui/Input/Input';
import { MultiSelect } from '../../../../components/ui/MultiSelect/MultiSelect';
import { Select } from '../../../../components/ui/Select/Select';
import { cx } from '../../../../lib/cx';
import {
  emptyRule,
  selectorsAreEmpty,
  toRulePayload,
  type PolicyRule,
  type RulePayload,
  type RuleSchema,
} from '../../types';
import { EmptySelectorAck } from '../EmptySelectorAck/EmptySelectorAck';
import styles from './RuleEditor.module.css';

export interface RuleEditorProps {
  /** Contrato del editor publicado por el backend. */
  schema: RuleSchema;
  /** Regla a editar; `null` para dar de alta una nueva. */
  rule: PolicyRule | null;
  /** Versión del borrador sobre la que se guardaría el cambio. */
  draftVersion: number;
  /** Rechazo del backend con su `code` (422 `rule_invalid`, 409 `revision_conflict`…). */
  error: ErrorMessageDetail | null;
  submitting: boolean;
  onSubmit: (payload: RulePayload, acknowledgeEmptySelector: boolean) => void;
  onCancel: () => void;
  className?: string;
}

/** Validación del contrato asociada a un campo (`r-web.match.dst_net` → `match.dst_net`). */
function fieldError(fields: Record<string, string> | undefined, path: string): string | undefined {
  if (!fields) return undefined;
  for (const [key, message] of Object.entries(fields)) {
    if (key === path || key.endsWith(`.${path}`)) return message;
  }
  return undefined;
}

/** Mensaje del rechazo `no_selectors` tal como lo publicó el backend, si lo hay. */
function emptySelectorMessage(fields: Record<string, string> | undefined): string | undefined {
  if (!fields) return undefined;
  for (const message of Object.values(fields)) {
    if (message.startsWith('no_selectors:')) return message;
  }
  return undefined;
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

type ListField = 'dstNet' | 'dstPort' | 'domain';

/**
 * Editor de una regla del borrador.
 *
 * Las enumeraciones (tipos, acciones permitidas, protocolos, direcciones y
 * categorías) se leen de `GET /rules/schema`: aquí no se duplica la tabla de
 * reglas ni se decide qué es válido. El formulario solo describe lo que el
 * operador quiere, lo envía y presenta el veredicto del backend con su código y
 * sus campos. Una regla sin selectores exige reconocimiento explícito, que
 * viaja como `acknowledge_empty_selector`.
 */
export function RuleEditor({
  schema,
  rule,
  draftVersion,
  error,
  submitting,
  onSubmit,
  onCancel,
  className,
}: RuleEditorProps) {
  const [form, setForm] = useState<PolicyRule>(() => rule ?? emptyRule(schema.defaultPriority));
  const [listText, setListText] = useState<Record<ListField, string>>(() => ({
    dstNet: form.selectors.dstNet.join(', '),
    dstPort: form.selectors.dstPort.join(', '),
    domain: form.selectors.domain.join(', '),
  }));
  const [mlText, setMlText] = useState<string>(
    form.selectors.mlScoreMin === null ? '' : String(form.selectors.mlScoreMin),
  );
  const [acknowledged, setAcknowledged] = useState(false);

  const fields = error?.fields;
  const allowedActions = schema.allowedActions[form.kind] ?? [];
  const requiresAck = schema.requiresEmptySelectorAck && selectorsAreEmpty(form.selectors);
  const noSelectorsError = emptySelectorMessage(fields);

  const patch = (values: Partial<PolicyRule>) => setForm((current) => ({ ...current, ...values }));

  const patchSelectors = (values: Partial<PolicyRule['selectors']>) =>
    setForm((current) => ({
      ...current,
      selectors: { ...current.selectors, ...values },
    }));

  const changeKind = (kind: string) => {
    const actions = schema.allowedActions[kind] ?? [];
    const action = actions.includes(form.action) ? form.action : (actions[0] ?? '');
    patch({ kind, action });
  };

  const changeList = (key: ListField, raw: string) => {
    setListText((current) => ({ ...current, [key]: raw }));
    patchSelectors({ [key]: splitList(raw) });
  };

  const changeMlScore = (raw: string) => {
    setMlText(raw);
    const value = raw.trim() === '' ? null : Number(raw);
    patchSelectors({ mlScoreMin: value !== null && Number.isFinite(value) ? value : null });
  };

  const submit = () => onSubmit(toRulePayload(form), acknowledged);

  return (
    <form
      className={cx(styles.editor, className)}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-label={rule ? `Editar la regla ${rule.id}` : 'Nueva regla'}
    >
      <div className={styles.head}>
        <h3 className={styles.title}>{rule ? `Editar ${rule.id}` : 'Nueva regla'}</h3>
        <p className={styles.subtitle}>
          Se guarda en el borrador (versión {draftVersion}). Publicar una revisión es un paso aparte
          y no aplica nada en el sistema.
        </p>
      </div>

      {error ? (
        <ErrorMessage
          title={
            error.code === 'revision_conflict'
              ? 'Otra escritura cambió el borrador'
              : 'El backend rechazó la regla'
          }
          error={error}
        />
      ) : null}

      <div className={styles.grid}>
        <Input
          label="Id"
          value={form.id}
          onChange={(event) => patch({ id: event.target.value })}
          hint="[a-z0-9][a-z0-9._-]{0,63}; no se puede cambiar después"
          error={fieldError(fields, 'id')}
          disabled={rule !== null}
          required
        />
        <Select
          label="Tipo"
          placeholder="elige un tipo"
          value={form.kind}
          options={schema.kinds.map((kind) => ({ value: kind, label: kind }))}
          onChange={changeKind}
          error={fieldError(fields, 'kind')}
        />
        <Select
          label="Acción"
          placeholder={allowedActions.length === 0 ? 'elige antes un tipo' : 'elige una acción'}
          value={form.action}
          options={allowedActions.map((action) => ({ value: action, label: action }))}
          onChange={(action) => patch({ action })}
          hint={`Permitidas para ${form.kind || 'el tipo elegido'}: ${allowedActions.join(', ') || '—'}`}
          error={fieldError(fields, 'action')}
          disabled={allowedActions.length === 0}
        />
        <Input
          label="Prioridad"
          type="number"
          min={0}
          max={10000}
          value={String(form.priority)}
          onChange={(event) => patch({ priority: Number(event.target.value) })}
          hint="entera, 0-10000; menor gana dentro de su nivel"
          error={fieldError(fields, 'priority')}
        />
        <Input
          label="Ámbito"
          value={form.scope}
          onChange={(event) => patch({ scope: event.target.value })}
          placeholder="agent:nombre o any"
          hint="perímetro del agente local o todo lo observado (solo monitorización)"
          error={fieldError(fields, 'scope')}
        />
        <Input
          label="Motivo"
          value={form.reason}
          onChange={(event) => patch({ reason: event.target.value })}
          hint="obligatorio: toda regla explica por qué existe"
          error={fieldError(fields, 'reason')}
        />
      </div>

      <fieldset className={styles.selectors}>
        <legend className={styles.legend}>Selectores</legend>
        <p className={styles.legendHint}>
          Dimensiones combinadas con Y; dentro de una dimensión, la lista es O. Una dimensión vacía
          no restringe.
        </p>
        <div className={styles.grid}>
          <MultiSelect
            label="Protocolo"
            options={schema.protocols.map((value) => ({ value, label: value }))}
            values={form.selectors.protocol}
            onChange={(protocol) => patchSelectors({ protocol })}
            error={fieldError(fields, 'match.protocol')}
          />
          <MultiSelect
            label="Dirección"
            options={schema.directions.map((value) => ({ value, label: value }))}
            values={form.selectors.direction}
            onChange={(direction) => patchSelectors({ direction })}
            error={fieldError(fields, 'match.direction')}
          />
          <MultiSelect
            label="Categoría"
            options={schema.categories.map((value) => ({ value, label: value }))}
            values={form.selectors.category}
            onChange={(category) => patchSelectors({ category })}
            error={fieldError(fields, 'match.category')}
          />
          <Input
            label="Redes destino"
            value={listText.dstNet}
            onChange={(event) => changeList('dstNet', event.target.value)}
            hint="IP o CIDR separados por comas"
            error={fieldError(fields, 'match.dst_net')}
          />
          <Input
            label="Puertos destino"
            value={listText.dstPort}
            onChange={(event) => changeList('dstPort', event.target.value)}
            hint="80, 443 o 8000-8100 (exige protocolo tcp/udp)"
            error={fieldError(fields, 'match.dst_port')}
          />
          <Input
            label="Dominios"
            value={listText.domain}
            onChange={(event) => changeList('domain', event.target.value)}
            hint="nombre exacto o *.dominio (solo subdominios)"
            error={fieldError(fields, 'match.domain')}
          />
          <Input
            label="Umbral ML"
            type="number"
            step="0.01"
            min={0}
            max={1}
            value={mlText}
            onChange={(event) => changeMlScore(event.target.value)}
            hint="solo reglas kind ml; una regla dependiente de ML da ALERT o REVIEW"
            error={fieldError(fields, 'match.ml_score_min')}
          />
        </div>
        <label className={styles.enabled}>
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(event) => patch({ enabled: event.target.checked })}
          />
          <span>Habilitada en el borrador</span>
        </label>
      </fieldset>

      {requiresAck ? (
        <EmptySelectorAck
          scope={form.scope}
          acknowledged={acknowledged}
          onChange={setAcknowledged}
          error={noSelectorsError}
          code={noSelectorsError ? 'no_selectors' : undefined}
          disabled={submitting}
        />
      ) : null}

      <Alert tone="info" title="Quién decide">
        El navegador no valida la regla: el backend comprueba el dominio y, si la rechaza, devuelve
        el código y el campo afectado. Los límites por selector están en la tabla del contrato.
      </Alert>

      <div className={styles.footer}>
        <Button variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" icon="check" loading={submitting}>
          {rule ? 'Guardar cambios en el borrador' : 'Añadir al borrador'}
        </Button>
      </div>
    </form>
  );
}

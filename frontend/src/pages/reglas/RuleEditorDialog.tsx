import { useState } from 'react';

import { ApiError } from '../../api/errors';
import type { Rule, RuleInput, RulesSchema } from '../../api/rules';
import { Button } from '../../components/ui/Button/Button';
import { Checkbox } from '../../components/ui/Form/Checkbox';
import { Dialog } from '../../components/ui/Dialog/Dialog';
import { MultiSelect } from '../../components/ui/Form/MultiSelect';
import { NumberInput } from '../../components/ui/Form/NumberInput';
import { Radio } from '../../components/ui/Form/Radio';
import { Select } from '../../components/ui/Form/Select';
import { TextInput } from '../../components/ui/Form/TextInput';
import { Toggle } from '../../components/ui/Form/Toggle';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { KIND_LABELS, SELECTOR_HELP, fieldErrors } from '../../presentation/rules';
import styles from './RuleEditorDialog.module.css';

export interface RuleEditorDialogProps {
  /** `null` crea una regla; una regla existente la actualiza. */
  readonly rule: Rule | null;
  readonly schema: RulesSchema;
  readonly onClose: () => void;
  /** Persiste el cambio; lanza `ApiError` con los errores por campo del contrato. */
  readonly onSubmit: (input: RuleInput, acknowledgeEmptySelector: boolean) => Promise<void>;
}

const SCOPE_MODES = ['agent:lab-agent', 'any', 'otro'] as const;

/** Separa una lista escrita a mano por comas o espacios (`rules._split`). */
function listOf(value: string): string[] {
  return value
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/**
 * Diálogo «Regla del borrador» (`rules.rule_editor`).
 *
 * Reproduce el formulario del baseline en su orden exacto: el párrafo de alcance, el campo Tipo
 * suelto, y dentro de la caja de `st.form` el identificador junto a la acción, la fila
 * Ámbito — Prioridad — Habilitada (con «Otro agente» bajo el ámbito), el motivo a todo el ancho,
 * los siete selectores en su rejilla de dos columnas, el reconocimiento de selectores vacíos y el
 * botón primario alineado a la izquierda. La ayuda de cada campo es la del `help=` del baseline
 * (un `?` en el extremo de la fila de la etiqueta), nunca un texto de ayuda inventado; el diálogo
 * se cierra con la ✕ o Escape. Guardar aquí solo cambia el borrador: no instala nada en la red.
 */
export function RuleEditorDialog({ rule, schema, onClose, onSubmit }: RuleEditorDialogProps) {
  const adding = rule === null;
  const scope = rule?.scope ?? 'agent:lab-agent';
  const [id, setId] = useState(rule?.id ?? '');
  const [kind, setKind] = useState(rule?.kind ?? 'blacklist');
  const actions = schema.allowedActions[kind] ?? schema.actions;
  const [action, setAction] = useState(rule?.action ?? actions[0] ?? 'BLOCK');
  const [scopeMode, setScopeMode] = useState<string>(
    (SCOPE_MODES as readonly string[]).includes(scope) ? scope : 'otro',
  );
  const [scopeOther, setScopeOther] = useState(scope.startsWith('agent:') ? scope.slice(6) : '');
  const [priority, setPriority] = useState(rule?.priority ?? schema.defaultPriority);
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [reason, setReason] = useState(rule?.reason ?? '');
  const [dstNet, setDstNet] = useState((rule?.match.dst_net ?? []).join(', '));
  const [dstPort, setDstPort] = useState((rule?.match.dst_port ?? []).join(', '));
  const [protocol, setProtocol] = useState<readonly string[]>(
    (rule?.match.protocol ?? []).map(String),
  );
  const [direction, setDirection] = useState<readonly string[]>(
    (rule?.match.direction ?? []).map(String),
  );
  const [domain, setDomain] = useState((rule?.match.domain ?? []).map(String).join(', '));
  const [category, setCategory] = useState<readonly string[]>(
    (rule?.match.category ?? []).map(String),
  );
  const [threshold, setThreshold] = useState(Number((rule?.match.ml_score_min ?? [0.5])[0] ?? 0.5));
  const [acknowledge, setAcknowledge] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const effectiveScope = scopeMode === 'otro' ? `agent:${scopeOther}` : scopeMode;
  const chosenActions = schema.allowedActions[kind] ?? schema.actions;
  const currentAction = chosenActions.includes(action) ? action : (chosenActions[0] ?? 'BLOCK');

  function input(): RuleInput {
    const match: Record<string, readonly (string | number)[]> = {};
    if (listOf(dstNet).length > 0) match.dst_net = listOf(dstNet);
    if (listOf(dstPort).length > 0) {
      match.dst_port = listOf(dstPort).map((item) => (/^\d+$/.test(item) ? Number(item) : item));
    }
    if (protocol.length > 0) match.protocol = protocol;
    if (direction.length > 0) match.direction = direction;
    if (listOf(domain).length > 0) match.domain = listOf(domain);
    if (category.length > 0) match.category = category;
    if (kind === 'ml') match.ml_score_min = [threshold];
    return {
      id,
      kind,
      action: currentAction,
      scope: effectiveScope,
      priority,
      enabled,
      reason,
      match,
    };
  }

  async function submit(): Promise<void> {
    setBusy(true);
    setErrors({});
    try {
      await onSubmit(input(), acknowledge);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'revision_conflict') {
        // La versión cambió bajo los pies: el padre guarda el cambio y abre el diálogo de
        // conflicto. Aquí no se pinta nada como error de campo ni se pierde lo escrito.
        onClose();
        return;
      }
      if (error instanceof ApiError) {
        setErrors(
          Object.keys(error.fields).length > 0
            ? fieldErrors(error.fields, id)
            : { _general: error.message },
        );
      } else {
        setErrors({ _general: 'No se pudo guardar la regla.' });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Regla del borrador" onClose={onClose} testId="rule-editor" tourId="rule-editor">
      <p className={styles.intro}>
        Los selectores se combinan con <strong>Y</strong> entre dimensiones y con <strong>O</strong>{' '}
        dentro de una lista; un selector vacío no restringe. Guardar aquí solo cambia el borrador:
        no instala nada en la red.
      </p>
      {errors._general === undefined ? null : (
        <p className={styles.generalError} role="alert">
          {errors._general}
        </p>
      )}
      <div className={styles.standalone}>
        <Select
          label="Tipo (nivel de precedencia)"
          testId="ed-kind"
          tourId="rule-editor-kind"
          value={kind}
          onChange={setKind}
          options={schema.kinds.map((item) => ({ value: item, label: KIND_LABELS[item] ?? item }))}
          help="Precedencia: whitelist → blacklist → determinista → ML → política por defecto. El nivel manda sobre la prioridad (D-041)."
          error={errors.kind}
        />
      </div>
      <div className={styles.form} data-testid="rule-form">
        <div className={styles.cols2}>
          <TextInput
            label="Identificador estable"
            testId="ed-id"
            value={id}
            onChange={setId}
            disabled={!adding}
            error={errors.id}
            help="[a-z0-9][a-z0-9._-]{0,63}; único en la revisión."
          />
          {chosenActions.length === 1 ? (
            // `rules.rule_editor`: con una sola acción posible no hay elección que hacer, así que
            // el campo muestra el valor fijo y queda deshabilitado (`text_input(disabled=True)`).
            <TextInput
              label="Acción"
              testId="ed-action"
              value={currentAction}
              onChange={() => undefined}
              disabled
              error={errors.action}
            />
          ) : (
            <Select
              label="Acción"
              testId="ed-action"
              value={currentAction}
              onChange={setAction}
              options={chosenActions.map((item) => ({ value: item, label: item }))}
              help="Las reglas ML solo pueden producir ALERT o REVIEW (D-039)."
              error={errors.action}
            />
          )}
        </div>
        <div className={styles.cols3}>
          <div className={styles.scope} data-tour-id="rule-editor-scope">
            <Radio
              legend="Ámbito"
              name="ed-scope"
              options={[...SCOPE_MODES]}
              value={scopeMode}
              onChange={setScopeMode}
              help="agent:<nombre> se aplica en el namespace acreditado de ese agente; any solo monitoriza (sin punto de aplicación)."
            />
            <TextInput
              label="Otro agente (si «otro»)"
              testId="ed-scope-other"
              value={scopeOther}
              onChange={setScopeOther}
              error={errors.scope}
            />
          </div>
          <NumberInput
            label="Prioridad (menor gana dentro del nivel)"
            testId="ed-priority"
            value={priority}
            onChange={setPriority}
            min={0}
            max={10000}
            error={errors.priority}
          />
          <Toggle label="Habilitada" checked={enabled} onChange={setEnabled} testId="ed-enabled" />
        </div>
        <TextInput
          label="Motivo (obligatorio, visible en cada decisión)"
          testId="ed-reason"
          value={reason}
          onChange={setReason}
          error={errors.reason}
        />
        <SectionTitle tourId="rule-editor-selectors">Selectores</SectionTitle>
        <div className={styles.cols2}>
          <TextInput
            label="Destino IP/CIDR"
            testId="ed-dst-net"
            value={dstNet}
            onChange={setDstNet}
            help={SELECTOR_HELP.dst_net}
            placeholder="10.203.7.1, 192.0.2.0/24"
            error={errors.dst_net}
          />
          <TextInput
            label="Puertos de destino"
            testId="ed-dst-port"
            value={dstPort}
            onChange={setDstPort}
            help={SELECTOR_HELP.dst_port}
            placeholder="18080, 9000-9010"
            error={errors.dst_port}
          />
        </div>
        <div className={styles.cols2}>
          <MultiSelect
            label="Protocolo"
            testId="ed-protocol"
            options={schema.protocols}
            values={protocol}
            onChange={setProtocol}
            placeholder="cualquiera"
            help={SELECTOR_HELP.protocol}
            error={errors.protocol}
          />
          <MultiSelect
            label="Dirección"
            testId="ed-direction"
            options={schema.directions}
            values={direction}
            onChange={setDirection}
            placeholder="cualquiera"
            help={SELECTOR_HELP.direction}
            error={errors.direction}
          />
        </div>
        <div className={styles.cols2}>
          <TextInput
            label="Dominio (SNI o HTTP Host)"
            testId="ed-domain"
            value={domain}
            onChange={setDomain}
            help={SELECTOR_HELP.domain}
            placeholder="api.example.com, *.example.org"
            error={errors.domain}
          />
          <MultiSelect
            label="Categoría"
            testId="ed-category"
            options={schema.categories}
            values={category}
            onChange={setCategory}
            placeholder="cualquiera"
            help={SELECTOR_HELP.category}
            error={errors.category}
          />
        </div>
        {kind === 'ml' ? (
          <NumberInput
            label="Umbral ML de la regla (score ≥)"
            testId="ed-ml"
            value={threshold}
            onChange={setThreshold}
            min={0}
            max={1}
            step={0.05}
            help={SELECTOR_HELP.ml_score_min}
            error={errors.ml_score_min}
          />
        ) : null}
        <Checkbox
          label="Confirmo que, si dejo todos los selectores vacíos, la regla cubre todo su ámbito"
          checked={acknowledge}
          onChange={setAcknowledge}
          testId="ed-ack"
        />
        <div className={styles.submit}>
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={busy}
            testId="ed-submit"
            tourId="rule-editor-submit"
          >
            {adding ? 'Añadir al borrador' : 'Guardar cambios en el borrador'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

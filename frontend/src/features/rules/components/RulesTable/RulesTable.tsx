import { Badge, type BadgeTone } from '../../../../components/ui/Badge/Badge';
import { Button } from '../../../../components/ui/Button/Button';
import { Table, type TableColumn } from '../../../../components/ui/Table/Table';
import { describeSelectors, type PolicyRule } from '../../types';
import styles from './RulesTable.module.css';

/** El tono conserva el significado de seguridad de la acción; nunca solo color. */
const ACTION_TONE: Record<string, BadgeTone> = {
  ALLOW: 'allow',
  BLOCK: 'block',
  ALERT: 'alert',
  REVIEW: 'review',
};

export interface RulesTableProps {
  rules: PolicyRule[];
  selectedId: string | null;
  onSelect: (rule: PolicyRule) => void;
  onToggleEnabled: (rule: PolicyRule) => void;
  onDelete: (rule: PolicyRule) => void;
  /** Regla con una mutación en curso: sus acciones se bloquean. */
  busyId?: string | null;
  /** Texto del estado vacío, ya redactado por quien conoce el contexto. */
  empty?: string;
}

/**
 * Tabla del borrador.
 *
 * Muestra las reglas tal como las publica el backend —tipo, acción, ámbito,
 * prioridad y selectores declarados— y ofrece seleccionar, habilitar o borrar.
 * No ordena por precedencia propia: el orden es el que devolvió el contrato.
 */
export function RulesTable({
  rules,
  selectedId,
  onSelect,
  onToggleEnabled,
  onDelete,
  busyId = null,
  empty = 'El borrador no tiene reglas.',
}: RulesTableProps) {
  const columns: TableColumn<PolicyRule>[] = [
    {
      key: 'id',
      header: 'Regla',
      render: (rule) => <code className={styles.id}>{rule.id}</code>,
    },
    {
      key: 'kind',
      header: 'Tipo',
      render: (rule) => <span className={styles.kind}>{rule.kind}</span>,
    },
    {
      key: 'action',
      header: 'Acción',
      render: (rule) => <Badge tone={ACTION_TONE[rule.action] ?? 'neutral'}>{rule.action}</Badge>,
    },
    {
      key: 'scope',
      header: 'Ámbito',
      render: (rule) => <span className={styles.scope}>{rule.scope}</span>,
    },
    {
      key: 'priority',
      header: 'Prioridad',
      align: 'right',
      render: (rule) => <span className={styles.priority}>{rule.priority}</span>,
    },
    {
      key: 'match',
      header: 'Selectores',
      render: (rule) => (
        <span className={styles.selectors}>{describeSelectors(rule.selectors)}</span>
      ),
    },
    {
      key: 'enabled',
      header: 'Estado',
      render: (rule) => (
        <Badge tone={rule.enabled ? 'allow' : 'neutral'} icon={rule.enabled ? 'check' : 'ban'}>
          {rule.enabled ? 'habilitada' : 'deshabilitada'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Acciones',
      render: (rule) => {
        const busy = busyId === rule.id;
        return (
          <div
            className={styles.actions}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Button
              variant="ghost"
              size="sm"
              icon="rules"
              onClick={() => onSelect(rule)}
              aria-label={`Editar la regla ${rule.id}`}
            >
              Editar
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={rule.enabled ? 'ban' : 'check'}
              onClick={() => onToggleEnabled(rule)}
              loading={busy}
              aria-label={`${rule.enabled ? 'Deshabilitar' : 'Habilitar'} la regla ${rule.id}`}
            >
              {rule.enabled ? 'Deshabilitar' : 'Habilitar'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon="close"
              onClick={() => onDelete(rule)}
              aria-label={`Borrar la regla ${rule.id}`}
            >
              Borrar
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <Table
      columns={columns}
      rows={rules}
      rowKey={(rule) => rule.id}
      caption="Reglas del borrador"
      empty={empty}
      onRowSelect={onSelect}
      selectedKey={selectedId ?? undefined}
    />
  );
}

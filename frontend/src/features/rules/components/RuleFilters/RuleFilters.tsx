import { Button } from '../../../../components/ui/Button/Button';
import { Input } from '../../../../components/ui/Input/Input';
import { Select } from '../../../../components/ui/Select/Select';
import type { RuleFiltersValue } from '../../types';
import styles from './RuleFilters.module.css';

export interface RuleFiltersProps {
  value: RuleFiltersValue;
  onChange: (value: RuleFiltersValue) => void;
  /** Valores de filtro tomados del contrato (`/rules/schema`) o ya publicados. */
  kinds: string[];
  actions: string[];
  scopes: string[];
  /** Reglas visibles y total, sin calcular nada más. */
  shown: number;
  total: number;
  className?: string;
}

function options(values: string[]) {
  return values.map((item) => ({ value: item, label: item }));
}

/**
 * Filtros de la tabla del borrador.
 *
 * Filtran lo ya publicado por el backend para que el operador encuentre una
 * regla; no alteran ni reordenan la política ni deducen precedencias.
 */
export function RuleFilters({
  value,
  onChange,
  kinds,
  actions,
  scopes,
  shown,
  total,
  className,
}: RuleFiltersProps) {
  const update = (patch: Partial<RuleFiltersValue>) => onChange({ ...value, ...patch });
  const dirty =
    value.query !== '' || value.kind !== '' || value.action !== '' || value.scope !== '';

  return (
    <div className={className}>
      <div className={styles.fields}>
        <Input
          label="Buscar"
          type="search"
          value={value.query}
          placeholder="id, motivo o selector"
          onChange={(event) => update({ query: event.target.value })}
        />
        <Select
          label="Tipo"
          placeholder="cualquiera"
          value={value.kind}
          options={options(kinds)}
          onChange={(kind) => update({ kind })}
        />
        <Select
          label="Acción"
          placeholder="cualquiera"
          value={value.action}
          options={options(actions)}
          onChange={(action) => update({ action })}
        />
        <Select
          label="Ámbito"
          placeholder="cualquiera"
          value={value.scope}
          options={options(scopes)}
          onChange={(scope) => update({ scope })}
        />
      </div>
      <div className={styles.footer}>
        <p className={styles.count} role="status">
          {shown} de {total} reglas en el borrador
        </p>
        {dirty ? (
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            onClick={() => onChange({ query: '', kind: '', action: '', scope: '' })}
          >
            Quitar filtros
          </Button>
        ) : null}
      </div>
    </div>
  );
}

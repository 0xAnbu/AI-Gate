import { useSearchParams } from 'react-router-dom';

import { DEFAULT_RULES_TAB, RULES_TABS, paramForTab, tabFromParam } from '../../app/navigation';
import { Tabs } from '../../components/ui/Tabs/Tabs';
import { UnsupportedState } from '../../components/ui/States/States';
import { PageFooter } from '../../components/shell/PageFooter/PageFooter';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';
import { PageHero } from '../../components/shell/PageHero/PageHero';

/** Qué falta en cada pestaña, dicho con precisión: nada se simula. */
const PENDING: Readonly<Record<string, string>> = {
  'Borrador y reglas':
    'El listado de reglas del borrador, el buscador por tipo y el editor de reglas todavía no están disponibles en esta entrega de la consola React.',
  Simulación:
    'La simulación del borrador y su plan de impacto todavía no están disponibles en esta entrega de la consola React.',
  Aplicación:
    'La previsualización, la confirmación, la verificación y el rollback de la aplicación al namespace todavía no están disponibles en esta entrega de la consola React.',
  Historial:
    'El historial de revisiones, la comparación entre revisiones y la restauración todavía no están disponibles en esta entrega de la consola React.',
};

/**
 * Vista **Reglas** (`rules.render`).
 *
 * La pestaña abierta vive en la URL (`?tab=<etiqueta>`), exactamente como la escribe
 * `st.tabs(key="tab", bind="query-params")` en el baseline: recargar conserva la pestaña y la
 * primera no lleva parámetro. El contenido de cada pestaña se declara pendiente.
 */
export function ReglasPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabFromParam(params.get('tab'));

  function select(next: string): void {
    const value = paramForTab(tabFromParam(next));
    setParams(value === null ? {} : { tab: value });
  }

  return (
    <PageFrame view="Reglas">
      <PageHero
        eyebrow="Control del perímetro"
        title="Reglas y revisiones"
        subtitle="Whitelist y blacklist del agente aislado. Guardar crea una revisión sin efecto de red; aplicarla al namespace exige previsualizar y confirmar."
      />
      <Tabs items={RULES_TABS} active={tab} onSelect={select} label="Secciones de Reglas" />
      <div role="tabpanel" aria-label={tab}>
        <UnsupportedState title={tab} detail={PENDING[tab] ?? PENDING[DEFAULT_RULES_TAB]} />
      </div>
      <PageFooter left="AIGate · AI-aware Network Security Gateway" right="Laboratorio local" />
    </PageFrame>
  );
}

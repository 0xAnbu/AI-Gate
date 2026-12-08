/**
 * Navegación de la consola: la estructura de información del baseline, no la del candidato.
 *
 * `src/aigate/dashboard/app.py` declara exactamente dos vistas con `st.navigation`:
 * **Tráfico** (`url_path="trafico"`, servida en `/`) y **Reglas** (`url_path="reglas"`). La PR
 * #29 fragmentó esto en siete rutas (REG04) y perdió la pestaña en la URL, así que aquí se
 * declara una sola vez y la consumen el router y el menú lateral.
 */

/** Una vista de primer nivel. */
export interface NavigationPage {
  /** Ruta del router. El baseline sirve Tráfico en la raíz. */
  readonly path: string;
  readonly label: string;
  readonly icon: 'monitoring' | 'rules';
  /** `NavLink` casa la raíz solo con coincidencia exacta. */
  readonly end: boolean;
}

export const PAGES: readonly NavigationPage[] = [
  { path: '/', label: 'Tráfico', icon: 'monitoring', end: true },
  { path: '/reglas', label: 'Reglas', icon: 'rules', end: false },
];

/**
 * Pestañas de Reglas, en el orden del baseline (`rules.TABS`).
 *
 * La pestaña abierta vive en la URL como `?tab=<etiqueta>`, que es lo que escribe
 * `st.tabs(key="tab", bind="query-params")`: las capturas del T00 lo confirman
 * (`/reglas?tab=Simulaci%C3%B3n`, `?tab=Aplicaci%C3%B3n`, `?tab=Historial`). La primera
 * pestaña no lleva parámetro.
 */
export const RULES_TABS = ['Borrador y reglas', 'Simulación', 'Aplicación', 'Historial'] as const;

export type RulesTab = (typeof RULES_TABS)[number];

export const DEFAULT_RULES_TAB: RulesTab = 'Borrador y reglas';

/** Pestaña que nombra el parámetro `?tab=`; una etiqueta desconocida cae en la primera. */
export function tabFromParam(value: string | null): RulesTab {
  const match = RULES_TABS.find((tab) => tab === value);
  return match ?? DEFAULT_RULES_TAB;
}

/** Valor de `?tab=` para una pestaña: la primera no ensucia la URL. */
export function paramForTab(tab: RulesTab): string | null {
  return tab === DEFAULT_RULES_TAB ? null : tab;
}

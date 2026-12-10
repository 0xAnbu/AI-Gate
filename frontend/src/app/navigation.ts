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

/** Una pestaña de Reglas: `id` viaja en la URL, `label` es lo que se lee. */
export interface RulesTabSpec {
  /** Identificador de navegación: ASCII, sin tildes ni espacios. */
  readonly id: string;
  /** Texto visible, con la ortografía correcta. */
  readonly label: string;
}

/**
 * Pestañas de Reglas, en el orden del baseline (`rules.TABS`).
 *
 * La pestaña abierta vive en la URL como `?tab=<id>`. El valor es **ASCII** —`simulacion`,
 * `aplicacion`— porque una URL con tildes obliga a codificarlas (`%C3%B3`) y se rompe al copiarla;
 * la etiqueta visible conserva su ortografía. La primera pestaña no lleva parámetro.
 */
export const RULES_TABS: readonly RulesTabSpec[] = [
  { id: 'borrador', label: 'Borrador y reglas' },
  { id: 'simulacion', label: 'Simulación' },
  { id: 'aplicacion', label: 'Aplicación' },
  { id: 'historial', label: 'Historial' },
];

export type RulesTab = (typeof RULES_TABS)[number]['id'];

export const DEFAULT_RULES_TAB: RulesTab = 'borrador';

/** Pestaña que nombra el parámetro `?tab=`; un valor desconocido cae en la primera. */
export function tabFromParam(value: string | null): RulesTab {
  const match = RULES_TABS.find((tab) => tab.id === value);
  return match?.id ?? DEFAULT_RULES_TAB;
}

/** Valor de `?tab=` para una pestaña: la primera no ensucia la URL. */
export function paramForTab(tab: RulesTab): string | null {
  return tab === DEFAULT_RULES_TAB ? null : tab;
}

/** Texto visible de una pestaña; un id desconocido no inventa etiqueta. */
export function tabLabel(tab: RulesTab): string {
  return RULES_TABS.find((spec) => spec.id === tab)?.label ?? tab;
}

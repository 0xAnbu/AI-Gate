import { describe, expect, it } from 'vitest';

import { DEFAULT_RULES_TAB, RULES_TABS, paramForTab, tabFromParam } from './navigation';

describe('pestañas de Reglas en la URL', () => {
  it('toma la pestaña que nombra el parámetro, con la etiqueta del baseline', () => {
    // Las capturas del T00 piden `/reglas?tab=Simulaci%C3%B3n`, `?tab=Aplicaci%C3%B3n` y
    // `?tab=Historial`: la etiqueta viaja tal cual, sin índice ni slug.
    expect(tabFromParam('Simulación')).toBe('Simulación');
    expect(tabFromParam('Aplicación')).toBe('Aplicación');
    expect(tabFromParam('Historial')).toBe('Historial');
  });

  it('cae en la primera pestaña cuando no hay parámetro', () => {
    expect(tabFromParam(null)).toBe(DEFAULT_RULES_TAB);
  });

  it('cae en la primera pestaña ante una etiqueta desconocida', () => {
    expect(tabFromParam('Inventada')).toBe(DEFAULT_RULES_TAB);
    expect(tabFromParam('1')).toBe(DEFAULT_RULES_TAB);
  });

  it('no ensucia la URL con la primera pestaña', () => {
    expect(paramForTab(DEFAULT_RULES_TAB)).toBeNull();
    expect(paramForTab(RULES_TABS[1] ?? DEFAULT_RULES_TAB)).toBe('Simulación');
  });
});

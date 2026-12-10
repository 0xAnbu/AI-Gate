import { describe, expect, it } from 'vitest';

import { DEFAULT_RULES_TAB, RULES_TABS, paramForTab, tabFromParam, tabLabel } from './navigation';

describe('pestañas de Reglas en la URL', () => {
  it('toma la pestaña que nombra el parámetro, con un id ASCII', () => {
    // El valor de `?tab=` es ASCII: una URL con tildes obliga a codificarlas (`%C3%B3`) y se
    // rompe al copiarla. El texto visible sigue llevando su ortografía.
    expect(tabFromParam('simulacion')).toBe('simulacion');
    expect(tabFromParam('aplicacion')).toBe('aplicacion');
    expect(tabFromParam('historial')).toBe('historial');
    expect(tabLabel('simulacion')).toBe('Simulación');
    expect(tabLabel('aplicacion')).toBe('Aplicación');
  });

  it('no admite la etiqueta visible como valor de navegación', () => {
    expect(tabFromParam('Simulación')).toBe(DEFAULT_RULES_TAB);
    expect(tabFromParam('Aplicación')).toBe(DEFAULT_RULES_TAB);
  });

  it('cae en la primera pestaña cuando no hay parámetro', () => {
    expect(tabFromParam(null)).toBe(DEFAULT_RULES_TAB);
  });

  it('cae en la primera pestaña ante un id desconocido', () => {
    expect(tabFromParam('Inventada')).toBe(DEFAULT_RULES_TAB);
    expect(tabFromParam('1')).toBe(DEFAULT_RULES_TAB);
  });

  it('no ensucia la URL con la primera pestaña', () => {
    expect(paramForTab(DEFAULT_RULES_TAB)).toBeNull();
    expect(paramForTab('simulacion')).toBe('simulacion');
  });

  it('cada pestaña tiene un id sin tildes ni espacios y una etiqueta visible', () => {
    for (const tab of RULES_TABS) {
      expect(tab.id).toMatch(/^[a-z]+$/);
      expect(tab.label.normalize('NFD').length).toBeGreaterThan(0);
    }
  });
});

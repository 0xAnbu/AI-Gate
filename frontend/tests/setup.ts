import '@testing-library/jest-dom/vitest';

import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// jsdom no implementa `matchMedia` y la consola lo consulta para respetar el movimiento
// reducido; sin el doble, cualquier componente que lo lea revienta en las pruebas.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Tiempo de espera de las consultas asíncronas (`findBy*`, `waitFor`). El valor por defecto de
// Testing Library son 1000 ms, que con la suite completa en paralelo —cada fichero en su worker—
// no siempre alcanza para una lectura que pasa por varias consultas encadenadas; el aserto es el
// mismo, solo se le da el margen que necesita.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

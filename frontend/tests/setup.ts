import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Las pruebas de componentes trabajan sobre el DOM real de jsdom: cada caso se
// limpia para que no queden nodos, focos ni listeners de un caso a otro.
afterEach(() => {
  cleanup();
});

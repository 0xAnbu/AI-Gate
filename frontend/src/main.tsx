import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// El sistema visual va primero: tokens, tema, tipografía y reinicio antes de cualquier módulo
// de componente. Si se importaran después de `App`, el CSS de los componentes se emitiría
// antes y las utilidades globales (`.textcloth`, `.text-eyebrow`) ganarían a sus ajustes.
import './styles/tokens.css';
import './styles/themes/burgundy.css';
import './styles/typography.css';
import './styles/globals.css';

import { App } from './app/App';
import { resolveMockMode } from './mocks/mode';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('No existe el nodo #root en index.html');
}
const root = container;

/**
 * Arranque: primero se decide el modo simulado, después se pinta la consola.
 *
 * `resolveMockMode` falla si un build lleva `VITE_AIGATE_MOCK` puesta: el arranque se detiene con un
 * error explícito en lugar de mostrar datos inventados. MSW y el aviso de modo simulado se cargan
 * con `import()` dinámico y solo detrás de `import.meta.env.DEV`, así que el artefacto distribuido
 * no los incluye: importarlos de forma estática metería la librería de simulación —y su aviso— en
 * el bundle que sirve la API.
 */
async function bootstrap(): Promise<void> {
  const mode = resolveMockMode({
    flag: import.meta.env.VITE_AIGATE_MOCK,
    production: import.meta.env.PROD,
  });

  if (!import.meta.env.DEV || mode !== 'enabled') {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    return;
  }

  // Import estático aquí no puede usarse (excepción deliberada): `./mocks/browser` y
  // `./mocks/MockBanner` quedarían en el grafo del bundle distribuido, que es justo lo que la
  // exclusión de producción prohíbe.
  const [{ enableMocking }, { MockBanner }] = await Promise.all([
    import('./mocks/browser'),
    import('./mocks/MockBanner'),
  ]);
  const state = await enableMocking({
    flag: import.meta.env.VITE_AIGATE_MOCK,
    production: import.meta.env.PROD,
    state: import.meta.env.VITE_AIGATE_MOCK_STATE,
  });

  createRoot(root).render(
    <StrictMode>
      <MockBanner state={state} />
      <App />
    </StrictMode>,
  );
}

void bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const heading = document.createElement('h1');
  heading.textContent = 'No se pudo arrancar la consola';
  const detail = document.createElement('pre');
  detail.textContent = message;
  root.replaceChildren(heading, detail);
});

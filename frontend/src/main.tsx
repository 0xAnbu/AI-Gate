import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App';
import { MockBadge } from './components/feedback/MockBadge/MockBadge';
import { resolveMockMode } from './mocks/mode';
import './styles/tokens.css';
import './styles/themes/burgundy.css';
import './styles/typography.css';
import './styles/globals.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('No existe el nodo #root en index.html');
}
const root = container;

/**
 * Arranque: primero se decide el modo simulado, después se pinta la consola.
 *
 * `resolveMockMode` falla si un build de producción lleva `VITE_AIGATE_MOCK`
 * puesta: el arranque se detiene con un error explícito en lugar de mostrar datos
 * inventados. MSW se carga con `import()` dinámico y solo detrás de
 * `import.meta.env.DEV`, así que el artefacto distribuido no lo incluye.
 *
 * El `import()` no puede ser estático: un import normal de `./mocks/browser`
 * metería MSW en el bundle que sirve el backend, y el modo simulado no debe
 * estar disponible en el artefacto distribuido.
 */
async function bootstrap(): Promise<void> {
  const mode = resolveMockMode({
    flag: import.meta.env.VITE_AIGATE_MOCK,
    production: import.meta.env.PROD,
  });

  let scenario: string | null = null;
  if (import.meta.env.DEV && mode === 'enabled') {
    const { enableMocking } = await import('./mocks/browser');
    scenario = await enableMocking({
      flag: import.meta.env.VITE_AIGATE_MOCK,
      production: import.meta.env.PROD,
      scenario: import.meta.env.VITE_AIGATE_MOCK_SCENARIO,
    });
  }

  createRoot(root).render(
    <StrictMode>
      {scenario === null ? null : <MockBadge scenario={scenario} />}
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

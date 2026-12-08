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

const container = document.getElementById('root');
if (container === null) {
  throw new Error('No existe el nodo #root en index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

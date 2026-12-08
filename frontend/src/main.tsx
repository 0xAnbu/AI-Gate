import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App';
import './styles/tokens.css';
import './styles/themes/burgundy.css';
import './styles/typography.css';
import './styles/globals.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('No existe el nodo #root en index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import { MainLayout } from '../layouts/MainLayout';
import { EnforcementPage } from '../pages/enforcement/EnforcementPage';
import { ExecutionPage } from '../pages/enforcement/ExecutionPage';
import { HistoryPage } from '../pages/enforcement/HistoryPage';
import { VerificationPage } from '../pages/enforcement/VerificationPage';
import { NotFoundPage } from '../pages/not-found/NotFoundPage';
import { RulesPage } from '../pages/rules/RulesPage';
import { SystemPage } from '../pages/system/SystemPage';
import { TrafficPage } from '../pages/traffic/TrafficPage';

/**
 * Rutas de la consola. Cada funcionalidad añade su ruta aquí sin tocar el
 * layout: la navegación lateral declara los destinos que existen de verdad.
 */
export const routes: RouteObject[] = [
  {
    element: <MainLayout />,
    children: [
      { path: '/', element: <Navigate to="/system" replace /> },
      { path: 'system', element: <SystemPage /> },
      { path: 'trafico', element: <TrafficPage /> },
      { path: 'reglas', element: <RulesPage /> },
      { path: 'enforcement', element: <EnforcementPage /> },
      { path: 'execution', element: <ExecutionPage /> },
      { path: 'verification', element: <VerificationPage /> },
      { path: 'history', element: <HistoryPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);

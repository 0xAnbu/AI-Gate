import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import { MainLayout } from '../layouts/MainLayout';
import { NotFoundPage } from '../pages/not-found/NotFoundPage';
import { SystemPage } from '../pages/system/SystemPage';

/**
 * Rutas de la consola. De momento solo existe la vista real de sistema; las
 * funcionalidades que lleguen después (tráfico, reglas, enforcement…) añaden su
 * ruta aquí sin tocar el layout.
 */
export const routes: RouteObject[] = [
  {
    element: <MainLayout />,
    children: [
      { path: '/', element: <Navigate to="/system" replace /> },
      { path: 'system', element: <SystemPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);

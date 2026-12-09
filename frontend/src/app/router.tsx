import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom';

import { MainLayout } from '../layouts/MainLayout';
import { NotFoundPage } from '../pages/not-found/NotFoundPage';
import { ReglasPage } from '../pages/reglas/ReglasPage';
import { TraficoPage } from '../pages/trafico/TraficoPage';

/**
 * Rutas de la consola: **dos** vistas, las del baseline.
 *
 * `src/aigate/dashboard/app.py:73-85` declara `st.Page(traffic.render, url_path="trafico")` y
 * `st.Page(rules.render, url_path="reglas")`; como la navegación es la única visible, Tráfico se
 * sirve en la raíz (así la captura del T00 es `http://127.0.0.1:PORT/`). La ruta `trafico`
 * redirige a la raíz en lugar de contestar «no encontrada», porque ese es el `url_path` que el
 * baseline documenta. No hay siete rutas: las funcionalidades técnicas no son pantallas.
 */
export const routes: RouteObject[] = [
  {
    element: <MainLayout />,
    children: [
      { index: true, element: <TraficoPage /> },
      { path: 'trafico', element: <Navigate to="/" replace /> },
      { path: 'reglas', element: <ReglasPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);

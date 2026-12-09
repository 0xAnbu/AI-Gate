import { Outlet } from 'react-router-dom';

import { TourHelp } from '../features/tours/TourHelp';
import { TourProvider } from '../features/tours/TourProvider';
import { Sidebar } from './Sidebar';
import styles from './MainLayout.module.css';

/**
 * Marco de la consola: menú lateral fijo a la izquierda y contenido de la vista a la derecha.
 *
 * El layout no conoce ninguna vista: cada página compone su cabecera con chips (`PageFrame`) y
 * su contenido. Así la navegación declara solo destinos que existen de verdad.
 *
 * El proveedor de tutoriales envuelve la consola entera porque un recorrido cruza vistas: navega,
 * resalta y mide por encima de la página, sin que las páginas sepan que hay un tutorial en curso.
 * El botón de ayuda (`.tour-help`) vive aquí, junto al proveedor, porque necesita el registro de
 * recorridos para ofrecerlos.
 */
export function MainLayout() {
  return (
    <TourProvider>
      <div className={styles.shell}>
        <Sidebar />
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
      <TourHelp />
    </TourProvider>
  );
}

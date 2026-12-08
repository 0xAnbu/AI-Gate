import { Outlet } from 'react-router-dom';

import { Sidebar } from './Sidebar';
import styles from './MainLayout.module.css';

/**
 * Marco de la consola: menú lateral fijo a la izquierda y contenido de la vista a la derecha.
 *
 * El layout no conoce ninguna vista: cada página compone su cabecera con chips (`PageFrame`) y
 * su contenido. Así la navegación declara solo destinos que existen de verdad.
 */
export function MainLayout() {
  return (
    <div className={styles.shell}>
      <Sidebar />
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}

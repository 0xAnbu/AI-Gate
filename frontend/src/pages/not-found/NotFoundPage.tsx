import { Link } from 'react-router-dom';

import { EmptyState } from '../../components/ui/EmptyState/EmptyState';
import styles from './NotFoundPage.module.css';

/** Destino inexistente: dice qué pasó y cómo volver, sin inventar contenido. */
export function NotFoundPage() {
  return (
    <div className={styles.page}>
      <EmptyState
        icon="search"
        title="Esta vista no existe"
        description="La dirección solicitada no corresponde a ninguna pantalla de la consola. Vuelve a la vista de sistema para continuar."
        action={<Link to="/system">Ir a Sistema</Link>}
      />
    </div>
  );
}

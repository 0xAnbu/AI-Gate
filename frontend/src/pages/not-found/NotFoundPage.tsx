import { Link } from 'react-router-dom';

import { EmptyState } from '../../components/ui/States/States';
import { PageFrame } from '../../components/shell/PageFrame/PageFrame';

/** Página inexistente: el baseline nunca la declara, así que no se inventa contenido. */
export function NotFoundPage() {
  return (
    <PageFrame view="No encontrada">
      <EmptyState
        title="Esta vista no existe en la consola"
        detail="La consola declara dos vistas: Tráfico y Reglas."
      />
      <p>
        <Link to="/">Volver a Tráfico</Link>
      </p>
    </PageFrame>
  );
}

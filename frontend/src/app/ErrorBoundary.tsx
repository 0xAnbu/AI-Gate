import { Component, type ErrorInfo, type ReactNode } from 'react';

import { ErrorState } from '../components/ui/States/States';
import styles from './ErrorBoundary.module.css';

interface ErrorBoundaryState {
  readonly error: Error | null;
}

/**
 * Red de seguridad de la interfaz: un fallo de render se muestra como estado de error con su
 * mensaje, en lugar de dejar la consola en blanco. No oculta el fallo ni lo reintenta sola.
 */
export class ErrorBoundary extends Component<{ readonly children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('La consola falló al pintar:', error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error === null) return this.props.children;
    return (
      <div className={styles.frame}>
        <ErrorState
          title="La consola falló al pintar esta vista"
          detail={this.state.error.message}
        />
      </div>
    );
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react';

import { Button } from '../components/ui/Button/Button';
import { Card } from '../components/ui/Card/Card';
import { ErrorMessage } from '../components/ui/ErrorMessage/ErrorMessage';
import styles from './ErrorBoundary.module.css';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Última red de seguridad de la interfaz. No captura errores de datos (eso lo
 * hacen las consultas y `ErrorMessage`): solo evita que un fallo de render deje
 * la consola en blanco, y ofrece recargar.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Fallo de render en la consola', error, info.componentStack);
  }

  private readonly reload = () => {
    window.location.reload();
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={styles.fallback}>
        <Card title="La consola no pudo dibujarse">
          <ErrorMessage
            title="Error de presentación"
            error={{ message: error.message, code: 'render_error' }}
            action={<Button onClick={this.reload}>Recargar la consola</Button>}
          />
        </Card>
      </div>
    );
  }
}

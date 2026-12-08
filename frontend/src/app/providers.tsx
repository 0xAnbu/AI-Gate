import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';

import { ensureSession } from '../api/client';
import { createQueryClient } from './queryClient';

/**
 * La consola abre la sesión local en cuanto arranca: así el token CSRF está
 * disponible antes de la primera mutación y la cookie `aigate_session` queda
 * emitida. Un fallo aquí no bloquea la navegación: las pantallas de lectura
 * siguen funcionando y el cliente renueva la sesión cuando haga falta.
 */
function SessionBootstrap() {
  useEffect(() => {
    void ensureSession().catch(() => {
      // Silencioso a propósito: el indicador global muestra el estado real de la
      // conexión y cualquier mutación reportará su propio error con código.
    });
  }, []);
  return null;
}

export interface AppProvidersProps {
  children: ReactNode;
  /** Cliente propio en pruebas; en la aplicación se crea uno por montaje. */
  client?: QueryClient;
}

export function AppProviders({ children, client }: AppProvidersProps) {
  const queryClient = client ?? createQueryClient();
  return (
    <QueryClientProvider client={queryClient}>
      <SessionBootstrap />
      {children}
    </QueryClientProvider>
  );
}

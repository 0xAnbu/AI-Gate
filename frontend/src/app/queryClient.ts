import { QueryClient } from '@tanstack/react-query';

/**
 * Política de consulta de la consola.
 *
 * - Un reintento: la API es local, así que un fallo suele ser transitorio.
 * - Sin refetch al recuperar el foco: la consola muestra estado del sistema y se
 *   refresca por acción explícita del operador, nunca por sorpresa.
 * - `retry: 1` y `staleTime` cortos: los datos de sistema cambian poco.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

/** Cliente único de la aplicación (las pruebas crean el suyo). */
export const queryClient = createQueryClient();

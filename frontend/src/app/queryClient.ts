import { QueryClient } from '@tanstack/react-query';

/**
 * Política de consulta de la consola.
 *
 * - Un reintento en lecturas: la API es local y un fallo suele ser transitorio.
 * - **Ningún reintento en mutaciones**: reintentar a ciegas una operación cuyo desenlace se
 *   desconoce es justo lo que el contrato prohíbe (operación «unknown»/«not_delivered»).
 * - Sin `refetch` al recuperar el foco: el operador ve el estado que pidió, no el que aparezca
 *   por sorpresa; el refresco es siempre una acción explícita.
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

import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { createQueryClient } from './queryClient';

export interface AppProvidersProps {
  readonly children: ReactNode;
  /** Cliente propio en las pruebas; en la aplicación se crea uno por montaje. */
  readonly client?: QueryClient;
}

export function AppProviders({ children, client }: AppProvidersProps) {
  const queryClient = client ?? createQueryClient();
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

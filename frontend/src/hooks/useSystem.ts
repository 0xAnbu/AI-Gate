import { useQuery } from '@tanstack/react-query';

import { fetchCapabilities, fetchExecutionStatus, fetchHelperStatus } from '../api/system';

/** Claves de consulta del estado del sistema (una por lectura del contrato). */
export const systemKeys = {
  capabilities: ['system', 'capabilities'] as const,
  execution: ['system', 'execution'] as const,
  helper: ['system', 'helper'] as const,
};

/** Backend activo por responsabilidad (plataforma, transporte, ejecución, enforcement, ámbito). */
export function useCapabilities() {
  return useQuery({ queryKey: systemKeys.capabilities, queryFn: fetchCapabilities });
}

/** Contexto de ejecución observado ahora (chip `CONTEXTO <estado>`). */
export function useExecutionContext() {
  return useQuery({ queryKey: systemKeys.execution, queryFn: fetchExecutionStatus });
}

/** Último estado conocido del helper: no ejecuta nada privilegiado. */
export function useHelperStatus() {
  return useQuery({ queryKey: systemKeys.helper, queryFn: fetchHelperStatus });
}

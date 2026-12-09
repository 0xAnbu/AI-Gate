import { useQuery } from '@tanstack/react-query';

import {
  fetchCapabilities,
  fetchExecutionStatus,
  fetchHealth,
  fetchHelperStatus,
  fetchSession,
} from '../api/system';

/**
 * Claves de consulta del estado del sistema (una por lectura del contrato).
 *
 * Ninguna lleva parámetros del navegador: son lecturas de proceso (`/system/*`, `/session`,
 * `/execution/status`, `/enforcement/status`), y su vigencia la fija la acción explícita de
 * recarga, no un reloj del cliente.
 */
export const systemKeys = {
  capabilities: ['system', 'capabilities'] as const,
  health: ['system', 'health'] as const,
  session: ['system', 'session'] as const,
  execution: ['system', 'execution'] as const,
  helper: ['system', 'helper'] as const,
};

/** Backend activo por responsabilidad (plataforma, transporte, ejecución, enforcement, ámbito). */
export function useCapabilities() {
  return useQuery({ queryKey: systemKeys.capabilities, queryFn: fetchCapabilities });
}

/** Identidad y vitalidad de la instancia: versión, contrato, arranque y artefacto servido. */
export function useHealth() {
  return useQuery({ queryKey: systemKeys.health, queryFn: fetchHealth, retry: 0 });
}

/** Sesión local y nombre del testigo CSRF **en uso**; el valor del testigo no se publica. */
export function useSession() {
  return useQuery({ queryKey: systemKeys.session, queryFn: fetchSession, retry: 0 });
}

/** Contexto de ejecución observado ahora (chip `CONTEXTO <estado>`). */
export function useExecutionContext() {
  return useQuery({ queryKey: systemKeys.execution, queryFn: fetchExecutionStatus });
}

/** Último estado conocido del helper: no ejecuta nada privilegiado. */
export function useHelperStatus() {
  return useQuery({ queryKey: systemKeys.helper, queryFn: fetchHelperStatus });
}

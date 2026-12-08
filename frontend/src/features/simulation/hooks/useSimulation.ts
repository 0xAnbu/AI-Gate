/**
 * Enlaces React Query con el contrato de simulación.
 *
 * Simular es un `POST` y consume CPU del backend: se dispara solo cuando el
 * operador lo pide (mutación), nunca al cambiar un desplegable. La versión del
 * borrador viaja en las consultas de apoyo para que un cambio del borrador
 * invalide lo que dependa de él.
 */

import { queryOptions, useMutation, useQuery } from '@tanstack/react-query';

import { fetchSimulationSources, runSimulation } from '../api';
import type { SimulationOptions, SimulationResult, SimulationSource } from '../types';

const SIMULATION_KEY = ['simulation'] as const;

/** Fuentes publicadas para elegir la base empírica de la simulación. */
export const simulationSourcesQueryOptions = () =>
  queryOptions({
    queryKey: [...SIMULATION_KEY, 'sources'],
    queryFn: ({ signal }) => fetchSimulationSources(signal),
    staleTime: 10_000,
  });

export function useSimulationSources() {
  return useQuery(simulationSourcesQueryOptions());
}

/**
 * Ejecuta la simulación. El resultado se queda en la mutación: no se cachea como
 * consulta porque describe un estado concreto del borrador y de la fuente.
 */
export function useRunSimulation() {
  return useMutation<SimulationResult, unknown, SimulationOptions>({
    mutationFn: (options) => runSimulation(options),
  });
}

export type { SimulationSource };

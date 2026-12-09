import type { CapabilitiesResponse, HelperStatusView } from '../api/system';
import type { Tone } from './tones';

/**
 * Modelo de los dos nodos del pie del menú lateral.
 *
 * Reproduce `_lab_node` y `_platform_node` de `src/aigate/dashboard/app.py:24-58`: solo hechos
 * del último estado real del helper, con su hora, y el backend activo de cada responsabilidad.
 * Nunca se rellena un estado que no se haya consultado.
 */
export interface SidebarNodeModel {
  readonly dot: Tone | null;
  readonly title: string;
  readonly lines: readonly string[];
}

/** Nodo del laboratorio: título, punto y líneas según el último estado publicado del helper. */
export function labNode(status: HelperStatusView | undefined): SidebarNodeModel {
  const record = status?.record ?? null;
  if (record === null) {
    return {
      dot: null,
      title: 'Helper sin consultar',
      lines: ['Estado del laboratorio desconocido', 'Consulta: —'],
    };
  }
  const response = record.response;
  const consulted = `Consulta: ${record.at ?? '—'}`;
  if (response === null || !response.ok) {
    return {
      dot: 'fail',
      title: 'Helper no disponible',
      lines: [record.reasonCode ?? 'sin dato', consulted],
    };
  }
  return {
    dot: response.kernelConsistent === true ? 'ok' : 'warn',
    title: response.scopeVerified ? 'Namespace acreditado' : 'Helper responde',
    lines: [`Efectiva: ${response.effectiveRevision ?? 'ninguna'}`, consulted],
  };
}

/** Nodo de plataforma: backend activo por responsabilidad dependiente del sistema. */
export function platformNode(capabilities: CapabilitiesResponse | undefined): SidebarNodeModel {
  if (capabilities === undefined) {
    return { dot: null, title: 'Backend activo', lines: ['Capacidades sin consultar'] };
  }
  const implementation = (name: string): string =>
    capabilities.capabilities.find((item) => item.name === name)?.implementation ?? 'sin dato';
  return {
    dot: null,
    title: 'Backend activo',
    lines: [
      `Plataforma ${capabilities.platform} · transporte ${capabilities.transport}`,
      `Ejecución: ${implementation('execution')}`,
      `Enforcement: ${implementation('enforcement')}`,
      `Ámbito: ${implementation('scope')}`,
    ],
  };
}

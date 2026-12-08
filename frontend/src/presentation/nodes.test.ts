import { describe, expect, it } from 'vitest';

import type { CapabilitiesResponse, HelperStatusView } from '../api/system';
import { labNode, platformNode } from './nodes';

const CAPABILITIES: CapabilitiesResponse = {
  platform: 'linux',
  transport: 'sudo',
  capabilities: [
    { name: 'execution', implementation: 'cgroup v2', state: 'available', reason: '' },
    { name: 'enforcement', implementation: 'nftables', state: 'available', reason: '' },
    { name: 'scope', implementation: 'network namespace', state: 'available', reason: '' },
  ],
};

describe('nodo del laboratorio', () => {
  it('declara que no se ha consultado cuando no hay registro', () => {
    expect(labNode(undefined).title).toBe('Helper sin consultar');
    const view: HelperStatusView = { record: null, correlationState: null, applyReady: false };
    expect(labNode(view).lines).toContain('Estado del laboratorio desconocido');
    expect(labNode(view).dot).toBeNull();
  });

  it('publica la causa y la hora cuando el helper no responde', () => {
    const view: HelperStatusView = {
      record: { at: '2026-01-02T03:04:05Z', reasonCode: 'helper_timeout', response: null },
      correlationState: 'unknown',
      applyReady: false,
    };
    expect(labNode(view)).toEqual({
      dot: 'fail',
      title: 'Helper no disponible',
      lines: ['helper_timeout', 'Consulta: 2026-01-02T03:04:05Z'],
    });
  });

  it('distingue namespace acreditado de helper que solo responde', () => {
    const base = {
      record: {
        at: '2026-01-02T03:04:05Z',
        reasonCode: null,
        response: {
          ok: true,
          scopeVerified: false,
          kernelConsistent: true,
          effectiveRevision: 'r0002',
          errorCode: null,
        },
      },
      correlationState: 'reconciled',
      applyReady: true,
    };
    expect(labNode(base)).toEqual({
      dot: 'ok',
      title: 'Helper responde',
      lines: ['Efectiva: r0002', 'Consulta: 2026-01-02T03:04:05Z'],
    });
    const verified = {
      ...base,
      record: {
        ...base.record,
        response: { ...base.record.response, scopeVerified: true, kernelConsistent: false },
      },
    };
    expect(labNode(verified).title).toBe('Namespace acreditado');
    // Kernel incoherente: el punto baja a aviso, no a error.
    expect(labNode(verified).dot).toBe('warn');
  });

  it('nombra la revisión ausente como el baseline', () => {
    const view: HelperStatusView = {
      record: {
        at: null,
        reasonCode: null,
        response: {
          ok: true,
          scopeVerified: true,
          kernelConsistent: true,
          effectiveRevision: null,
          errorCode: null,
        },
      },
      correlationState: 'none',
      applyReady: true,
    };
    expect(labNode(view).lines[0]).toBe('Efectiva: ninguna');
  });
});

describe('nodo de plataforma', () => {
  it('no inventa el backend activo mientras no hay capacidades', () => {
    expect(platformNode(undefined)).toEqual({
      dot: null,
      title: 'Backend activo',
      lines: ['Capacidades sin consultar'],
    });
  });

  it('publica plataforma, transporte y el backend de cada responsabilidad', () => {
    expect(platformNode(CAPABILITIES).lines).toEqual([
      'Plataforma linux · transporte sudo',
      'Ejecución: cgroup v2',
      'Enforcement: nftables',
      'Ámbito: network namespace',
    ]);
  });

  it('dice «sin dato» cuando la responsabilidad no viene en el informe', () => {
    const partial: CapabilitiesResponse = { ...CAPABILITIES, capabilities: [] };
    expect(platformNode(partial).lines).toContain('Ejecución: sin dato');
  });
});

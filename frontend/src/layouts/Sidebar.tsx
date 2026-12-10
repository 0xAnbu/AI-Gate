import { NavLink } from 'react-router-dom';

import { Dot } from '../components/ui/Dot/Dot';
import { Icon } from '../components/ui/Icon/Icon';
import { PAGES } from '../app/navigation';
import { useCapabilities, useHealth, useHelperStatus } from '../hooks/useSystem';
import { cx } from '../presentation/cx';
import { codeOf } from '../presentation/errorText';
import { labNode, platformNode } from '../presentation/nodes';
import styles from './Sidebar.module.css';

/**
 * Menú lateral del baseline (`app.py:88-104`).
 *
 * Tres bloques con el mismo orden y los mismos textos: marca y rótulo «Operaciones», los dos
 * enlaces de vista, y el pie con el nodo del laboratorio, el nodo de plataforma y la versión.
 * Los dos nodos solo publican hechos consultados: mientras no hay respuesta, dicen que no se
 * ha consultado.
 */
function SidebarNode({
  dot,
  title,
  lines,
}: {
  readonly dot: 'idle' | 'ok' | 'warn' | 'fail' | null;
  readonly title: string;
  readonly lines: readonly string[];
}) {
  return (
    <section className={styles.node}>
      <p className={styles.nodeTitle}>
        {dot === null ? null : <Dot tone={dot} />}
        <span>{title}</span>
      </p>
      <p className={styles.nodeBody}>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </p>
    </section>
  );
}

export function Sidebar() {
  const capabilities = useCapabilities();
  const helper = useHelperStatus();
  const health = useHealth();
  const lab = labNode(helper.data);
  const platform = platformNode(capabilities.data);
  // Identidad real de la instancia. Los tres estados se distinguen: consultando, no disponible
  // (con su código) y publicado.
  const versionLine =
    health.data !== undefined
      ? `v${health.data.version} · contrato ${health.data.api_version}`
      : health.isError
        ? `versión no disponible (${codeOf(health.error) ?? 'error'})`
        : 'versión sin consultar';

  return (
    <aside className={styles.sidebar}>
      <div className={styles.brand} data-tour-id="sidebar-brand">
        <span className={styles.brandmark}>
          <Icon name="shield" size={18} />
        </span>
        <div className={styles.brandText}>
          <span className={`textcloth ${styles.brandName}`}>
            AI<span className={styles.brandGate}>Gate</span>
          </span>
          <small className={styles.brandTagline}>NETWORK SECURITY</small>
        </div>
      </div>

      <p className={styles.navLabel}>Operaciones</p>

      <nav aria-label="Operaciones" data-tour-id="sidebar-nav">
        <ul className={styles.navList}>
          {PAGES.map((page) => (
            <li key={page.path}>
              <NavLink
                to={page.path}
                end={page.end}
                className={({ isActive }) => cx(styles.navLink, isActive && styles.navLinkActive)}
              >
                <Icon name={page.icon} size={19} />
                <span className={styles.navText}>{page.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className={styles.bottom} data-tour-id="sidebar-status">
        <SidebarNode dot={lab.dot} title={lab.title} lines={lab.lines} />
        <SidebarNode dot={platform.dot} title={platform.title} lines={platform.lines} />
        {/*
          Rótulo de versión del baseline más la identidad real que publica `GET /system/health`.
          Mientras no hay respuesta se declara «sin consultar»: la consola no rellena la versión
          con la que cree que corre.
        */}
        <p className={styles.version}>
          <span className={styles.versionLine}>AIGATE · CONSOLA · LABORATORIO LOCAL</span>
          <span className={styles.versionLine}>{versionLine}</span>
        </p>
      </div>
    </aside>
  );
}

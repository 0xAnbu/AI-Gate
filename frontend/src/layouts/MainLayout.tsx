import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { Badge } from '../components/ui/Badge/Badge';
import { Button } from '../components/ui/Button/Button';
import { Icon, type IconName } from '../components/ui/Icon/Icon';
import { Spinner } from '../components/ui/Spinner/Spinner';
import { Tooltip } from '../components/ui/Tooltip/Tooltip';
import { TourOverlay } from '../features/tours/components/TourOverlay/TourOverlay';
import { useTour } from '../features/tours/hooks/useTour';
import { useCapabilities, useHealth } from '../hooks/useSystem';
import { summarise, type CapabilityTone } from '../lib/capabilities';
import { cx } from '../lib/cx';
import styles from './MainLayout.module.css';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
}

/** Solo las vistas que existen de verdad: nada de menús con destinos ficticios. */
const NAV_ITEMS: NavItem[] = [
  { to: '/system', label: 'Sistema', icon: 'grid' },
  { to: '/trafico', label: 'Tráfico', icon: 'activity' },
  { to: '/reglas', label: 'Reglas', icon: 'rules' },
  { to: '/enforcement', label: 'Enforcement', icon: 'shield' },
  { to: '/execution', label: 'Ejecución', icon: 'network' },
  { to: '/verification', label: 'Verificación', icon: 'check' },
  { to: '/history', label: 'Historial', icon: 'log' },
];

const VIEW_TITLES: Record<string, string> = {
  '/system': 'Sistema',
  '/trafico': 'Tráfico',
  '/reglas': 'Reglas y revisiones',
  '/enforcement': 'Enforcement',
  '/execution': 'Contexto de ejecución',
  '/verification': 'Verificación y evidencias',
  '/history': 'Historial',
};

const TONE_BY_DOT: Record<CapabilityTone, string | undefined> = {
  allow: styles.dotOk,
  review: styles.dotWarn,
  block: styles.dotFail,
  neutral: styles.dotIdle,
  info: styles.dotIdle,
};

/**
 * Estructura común de la consola: menú lateral con marca, cabecera, navegación,
 * área de contenido e indicadores globales de estado. No contiene reglas de
 * negocio: los datos de estado llegan del contrato y se muestran tal cual.
 */
export function MainLayout() {
  const location = useLocation();
  const capabilities = useCapabilities();
  const health = useHealth();

  const report = capabilities.data;
  const summary = report ? summarise(report.capabilities) : null;
  const title = VIEW_TITLES[location.pathname] ?? 'Consola';

  const tour = useTour();

  const refresh = () => {
    void capabilities.refetch();
    void health.refetch();
  };

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="Navegación lateral">
        <div className={styles.brand}>
          <span className={styles.brandmark}>
            <Icon name="shield" size="sm" title="AIGate" />
          </span>
          <span className={styles.brandText}>
            <span className={styles.brandName}>AIGate</span>
            <small className={styles.brandTagline}>Consola local</small>
          </span>
        </div>

        <nav className={styles.nav} aria-label="Vistas de la consola">
          <span className={styles.navLabel}>Vistas</span>
          <ul className={styles.navList}>
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  data-tour-id={`nav-${item.to.replace('/', '')}`}
                  className={({ isActive }) => cx(styles.navLink, isActive && styles.navLinkActive)}
                >
                  <Icon name={item.icon} size="sm" />
                  <span>{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <section className={styles.status} aria-label="Estado global">
          <p className={styles.statusTitle}>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.statusTitleText}>
              {report ? `${report.platform} · ${report.transport}` : 'Backend sin respuesta'}
            </span>
          </p>

          {capabilities.isPending ? (
            <p className={styles.statusLine}>
              <Spinner size="sm" label="Consultando capacidades" />
              <span>Consultando capacidades…</span>
            </p>
          ) : null}

          {capabilities.isError ? (
            <p className={styles.statusLine}>
              <span className={cx(styles.dot, styles.dotFail)} aria-hidden="true" />
              <span>No se pudo leer el estado de la máquina.</span>
            </p>
          ) : null}

          {summary ? (
            <>
              <p className={styles.statusLine}>
                <span className={cx(styles.dot, TONE_BY_DOT[summary.tone])} aria-hidden="true" />
                <span>
                  {summary.available} de {summary.total} capacidades disponibles
                </span>
              </p>
              {summary.attention > 0 ? (
                <p className={styles.statusLine}>
                  <span className={cx(styles.dot, styles.dotWarn)} aria-hidden="true" />
                  <span>{summary.attention} requieren atención</span>
                </p>
              ) : null}
            </>
          ) : null}

          {health.data ? (
            <p className={styles.version}>
              versión {health.data.version} · api {health.data.api_version}
            </p>
          ) : null}
        </section>
      </aside>

      <div className={styles.main}>
        <header className={styles.topbar}>
          <p className={styles.crumb}>
            <span>AIGate</span>
            <Icon name="chevron" size="xs" />
            <strong>{title}</strong>
          </p>
          <div className={styles.actions}>
            {capabilities.isError ? (
              <Badge tone="block" icon="ban">
                API sin conexión
              </Badge>
            ) : capabilities.isPending ? (
              <Badge tone="info">consultando</Badge>
            ) : report ? (
              <Badge tone={summary?.tone ?? 'neutral'} dot>
                {report.platform}
              </Badge>
            ) : null}
            <Tooltip label="Vuelve a leer salud y capacidades del backend">
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                onClick={refresh}
                loading={capabilities.isFetching || health.isFetching}
              >
                Refrescar
              </Button>
            </Tooltip>
            <Tooltip label="Recorrido guiado de la consola: no crea, aplica ni borra nada">
              <Button
                variant="ghost"
                size="sm"
                icon="log"
                onClick={() => tour.start(tour.intro)}
                data-tour-id="tour-launcher"
              >
                Tutorial
              </Button>
            </Tooltip>
          </div>
        </header>
        <main className={styles.content}>
          <Outlet />
        </main>
        <TourOverlay
          view={tour.view}
          progress={tour.progress}
          onNext={tour.next}
          onPrev={tour.prev}
          onClose={tour.close}
        />
      </div>
    </div>
  );
}

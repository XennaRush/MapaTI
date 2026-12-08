import { useLocation } from 'react-router';

import { MODULES } from '../../app/modules.js';
import { UserMenu } from '../../features/auth/UserMenu.jsx';
import { useBackendHealth, useNeo4jHealth } from '../../features/dashboard/useHealth.js';
import styles from './layout.module.css';

/** Sección actual según la ruta: el módulo cuyo path es el prefijo más largo. */
export function currentModule(pathname) {
  return [...MODULES]
    .filter((m) => (m.path === '/' ? pathname === '/' : pathname === m.path || pathname.startsWith(`${m.path}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}

function Signal({ label, state }) {
  const dot = state === 'ok' ? styles.dotOk : state === 'error' ? styles.dotError : '';
  const text = state === 'ok' ? 'en línea' : state === 'error' ? 'sin conexión' : 'comprobando…';
  return (
    <span className={styles.signal} title={`${label}: ${text}`}>
      <span className={`${styles.dot} ${dot}`} aria-hidden="true" />
      <span className={styles.signalLabel}>{label}</span>
      <span className="visually-hidden">: {text}</span>
    </span>
  );
}

export function Topbar() {
  const { pathname } = useLocation();
  const module = currentModule(pathname);
  const backend = useBackendHealth();
  const neo4j = useNeo4jHealth();

  const backendState = backend.isSuccess ? 'ok' : backend.isError ? 'error' : 'pending';
  const neo4jState = neo4j.isSuccess ? (neo4j.data.connected ? 'ok' : 'error') : neo4j.isError ? 'error' : 'pending';

  return (
    <header className={styles.topbar}>
      <div className={styles.breadcrumb}>
        <span>MapaTI</span>
        <span aria-hidden="true">/</span>
        <span className={styles.breadcrumbCurrent}>{module?.label ?? 'Página no encontrada'}</span>
      </div>
      <div className={styles.topbarEnd}>
        <div className={styles.connection} role="group" aria-label="Estado de conexión">
          <Signal label="Backend" state={backendState} />
          {neo4j.allowed && <Signal label="Neo4j" state={neo4jState} />}
        </div>
        <UserMenu />
      </div>
    </header>
  );
}

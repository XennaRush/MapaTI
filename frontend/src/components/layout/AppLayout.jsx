import { Outlet, useNavigation } from 'react-router';

import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import styles from './layout.module.css';

/**
 * Estructura común. Durante una navegación que tiene que descargar el código
 * de una sección diferida (explorador gráfico, incidentes), el router
 * conserva la página actual y aquí se muestra una barra de progreso con un
 * aviso accesible; no hay pantalla en blanco ni salto de diseño. Las
 * navegaciones que no descargan nada no pasan por este estado.
 */
export function AppLayout() {
  const loading = useNavigation().state === 'loading';
  return (
    <div className={styles.shell}>
      <Sidebar />
      <div className={styles.main}>
        <Topbar />
        {loading && (
          <div className={styles.navProgress}>
            <span className={styles.navProgressBar} aria-hidden="true" />
            <span className="visually-hidden" role="status">Cargando la sección…</span>
          </div>
        )}
        <main className={styles.content} aria-busy={loading || undefined}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

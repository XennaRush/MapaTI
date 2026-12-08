import { Navigate, Outlet, useLocation } from 'react-router';

import { LogoMark } from '../../components/common/Icon.jsx';
import { ErrorState } from '../../components/common/ViewStates.jsx';
import styles from './auth.module.css';
import { useSession } from './useSession.js';

/**
 * Protección de rutas (visual). Toda página funcional va dentro: mientras se
 * consulta /api/me se muestra un estado de carga; sin sesión, se redirige a
 * /login conservando la ruta interna de regreso. La seguridad real está en el
 * backend: todas las rutas de /api exigen sesión.
 *
 * Este componente solo exige sesión. Las restricciones por rol (RBAC V1) las
 * aplica cada página con RequirePermission (RequirePermission.jsx), según los
 * permisos de /api/me; la autoridad sigue siendo el backend.
 */
export function RequireAuth() {
  const session = useSession();
  const location = useLocation();

  if (session.isPending) {
    return (
      <div className={styles.screen}>
        <div className={styles.checking} role="status" aria-live="polite">
          <LogoMark size={32} />
          <span>Comprobando la sesión…</span>
        </div>
      </div>
    );
  }

  if (session.isError) {
    return (
      <div className={styles.screen}>
        <div className={styles.panel}>
          <ErrorState title="No se pudo comprobar la sesión" error={session.error} onRetry={() => session.refetch()} retrying={session.isFetching} />
        </div>
      </div>
    );
  }

  if (!session.data) {
    const returnTo = `${location.pathname}${location.search}`;
    const search = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
    return <Navigate to={`/login${search}`} replace />;
  }

  return <Outlet />;
}

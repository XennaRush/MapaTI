import { Link, Outlet } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import common from '../../components/common/common.module.css';
import { useCan } from './permissions.js';

/**
 * Pantalla 403 dentro del layout: la cuenta no tiene permiso para esta página.
 * No muestra datos ni revela si el recurso existe.
 */
export function ForbiddenPage() {
  return (
    <section className={common.card} aria-labelledby="forbidden-title">
      <div className={common.stateBox} role="alert">
        <span className={common.stateIcon}><Icon name="alert" size={22} /></span>
        <h1 id="forbidden-title" className={common.stateTitle}>No tiene permiso para acceder a esta página</h1>
        <p>Su rol no incluye esta operación. Si la necesita, solicite el permiso a un administrador de MapaTI.</p>
        <div className={common.stateActions}>
          <Link to="/" className={common.button}>Ir al panel</Link>
        </div>
      </div>
    </section>
  );
}

/**
 * Protección de rutas por permiso (visual, RBAC V1). Si la sesión no incluye
 * `permission`, se muestra ForbiddenPage en lugar de la página (también al
 * escribir la URL a mano); la página no se monta y no pide datos. La autoridad
 * sigue siendo el backend, que responde 403.
 */
export function RequirePermission({ permission }) {
  const can = useCan();
  return can(permission) ? <Outlet /> : <ForbiddenPage />;
}

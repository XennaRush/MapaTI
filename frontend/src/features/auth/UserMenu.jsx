import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import common from '../../components/common/common.module.css';
import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { browser } from '../../services/browser.js';
import styles from './auth.module.css';
import { markSignedOut, removeProtectedData, requestLogout } from './session.js';
import { useSession } from './useSession.js';

export const ROLE_LABELS = Object.freeze({ admin: 'Administrador', operator: 'Operador', viewer: 'Consulta' });

/**
 * Usuario de la sesión y cierre de sesión (barra superior).
 *
 * Cerrar sesión: POST /auth/logout; después, siempre (aunque la petición
 * falle), se vacía la caché de datos y se marca la sesión como cerrada. Si el
 * backend devuelve la URL de cierre del proveedor, se navega a ella (Auth0
 * vuelve a /login); si no, se va a /login directamente.
 */
export function UserMenu() {
  const { data: user } = useSession();
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);

  if (!user) return null;

  async function logout() {
    setLeaving(true);
    let logoutUrl = null;
    try {
      logoutUrl = await requestLogout(client);
    } catch {
      // La sesión local se da por cerrada igualmente en el navegador.
    }
    markSignedOut(queryClient);
    removeProtectedData(queryClient);
    if (logoutUrl) {
      browser.assign(logoutUrl);
      return;
    }
    navigate('/login', { replace: true });
  }

  return (
    <div className={styles.userMenu}>
      <span className={styles.userName} title={user.displayName}>{user.displayName}</span>
      <span className={styles.userRole}>{ROLE_LABELS[user.role]}</span>
      <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={logout} disabled={leaving}>
        <Icon name="close" size={14} />
        {leaving ? 'Cerrando sesión…' : 'Cerrar sesión'}
      </button>
    </div>
  );
}

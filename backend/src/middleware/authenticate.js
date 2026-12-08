import { clearCookieOptions, cookieNames, readCookie } from '../auth/cookies.js';
import { toPublicUser } from '../services/user-account.service.js';

export const UNAUTHENTICATED_MESSAGE = 'Sesión no válida o caducada. Inicie sesión de nuevo.';

/**
 * requireAuthenticated: exige una sesión válida en cada petición protegida.
 *
 * 1. Lee la cookie de sesión (mapati_session; __Host-mapati_session en producción).
 * 2-4. Valida la sesión en el almacén (existencia, inactividad, caducidad absoluta).
 * 5-6. Consulta la UserAccount y comprueba que sigue activa: una cuenta
 *      desactivada pierde el acceso en su siguiente petición.
 * 7. req.user = { id, displayName, role } (sin issuer, subject ni email).
 * 8. Registra la actividad (caducidad deslizante), salvo en las peticiones
 *    pasivas (`isPassive`): las comprobaciones automáticas que el frontend
 *    repite por sí solo (GET /api/health/neo4j cada 30 s) exigen sesión válida
 *    pero NO cuentan como actividad del usuario; si contaran, una pestaña
 *    abierta sin uso nunca alcanzaría la caducidad por inactividad.
 * 9. Sin sesión válida: 401 { status, code: 'UNAUTHENTICATED', message } y se
 *    borra la cookie.
 *
 * Este middleware solo autentica: cualquier cuenta autenticada y activa pasa.
 * La autorización por rol (RBAC V1) la aplica después cada ruta con
 * authorize(permiso) sobre req.user.role (security/authorize.js, permisos en
 * security/policy.js), con denegación por defecto. Un fallo al consultar Neo4j se propaga al
 * manejador de errores (500 genérico), no se convierte en 401.
 */
export function createRequireAuthenticated({ sessionStore, accountService, secureCookies, isPassive = () => false }) {
  const { session: SESSION_COOKIE } = cookieNames(secureCookies);

  function reject(res) {
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(secureCookies));
    res.status(401).json({ status: 'error', code: 'UNAUTHENTICATED', message: UNAUTHENTICATED_MESSAGE });
  }

  return async function requireAuthenticated(req, res, next) {
    const sessionId = readCookie(req, SESSION_COOKIE);
    const session = sessionStore.get(sessionId);
    if (!session) {
      reject(res);
      return;
    }
    const account = await accountService.findById(session.userAccountId);
    if (!account || account.active !== true) {
      sessionStore.destroy(sessionId);
      reject(res);
      return;
    }
    if (!isPassive(req)) sessionStore.touch(sessionId);
    req.user = toPublicUser(account);
    // Respuestas con datos de una sesión concreta: no se almacenan en cachés.
    res.set('Cache-Control', 'no-store');
    next();
  };
}

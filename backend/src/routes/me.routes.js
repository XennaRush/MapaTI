import { authenticated, createSecureRouter } from '../security/authorize.js';
import { permissionsFor } from '../security/policy.js';

/**
 * GET /api/me: usuario de la sesión actual, { status: 'ok', data: { id, displayName, role } }.
 * Va detrás de requireAuthenticated (sin sesión: 401). Solo lectura.
 */
export function createMeRouter() {
  const router = createSecureRouter();
  // Solo autenticación (permissions-matrix-v1.md, §4). Los permisos se derivan
  // del rol leído de Neo4j: el frontend los usa para mostrar u ocultar acciones,
  // pero la autoridad sigue siendo authorize() en cada ruta.
  router.get('/', authenticated(), (req, res) => {
    res.json({ status: 'ok', data: { ...req.user, permissions: permissionsFor(req.user.role) } });
  });
  return router;
}

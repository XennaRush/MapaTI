import { Router } from 'express';

/**
 * GET /api/me: usuario de la sesión actual, { status: 'ok', data: { id, displayName, role } }.
 * Va detrás de requireAuthenticated (sin sesión: 401). Solo lectura.
 */
export function createMeRouter() {
  const router = Router();
  router.get('/', (req, res) => {
    res.json({ status: 'ok', data: req.user });
  });
  return router;
}

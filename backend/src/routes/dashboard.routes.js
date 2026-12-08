import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { authorize, createSecureRouter } from '../security/authorize.js';

/**
 * GET /api/dashboard/summary: resumen del panel operativo (solo lectura).
 *
 * Respuesta 200: { status: 'ok', data } (estructura en api-dashboard.md).
 * Sin parámetros de consulta ni cuerpo: rejectNonJsonBody y la validación del
 * servicio, el mismo contrato que GET /api/elements/:id/impact.
 */
export function createDashboardRouter(dashboardService) {
  const router = createSecureRouter();

  router.get('/summary', authorize('dashboard:read'), rejectNonJsonBody, async (req, res) => {
    const data = await dashboardService.getSummary(req.query, req.body);
    res.json({ status: 'ok', data });
  });

  return router;
}

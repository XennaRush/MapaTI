import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { authorize, createSecureRouter } from '../security/authorize.js';

/**
 * GET /api/elements/:id/impact: análisis de impacto del elemento que falla
 * (modelo v0.3, 7 y 8). Se monta bajo /api/elements, junto a las rutas de
 * Element, relaciones e incidentes del elemento.
 *
 * Respuesta 200: { status: 'ok', data, warnings } (warnings siempre presente).
 * Sin cuerpo ni parámetros de consulta: rejectNonJsonBody y la validación del
 * servicio, el mismo contrato que las operaciones sin datos de Elements.
 */
export function createImpactRouter(impactService) {
  const router = createSecureRouter();

  router.get('/:id/impact', authorize('impact:run'), rejectNonJsonBody, async (req, res) => {
    const { data, warnings } = await impactService.analyzeImpact(req.params.id, req.query, req.body);
    res.json({ status: 'ok', data, warnings });
  });

  return router;
}

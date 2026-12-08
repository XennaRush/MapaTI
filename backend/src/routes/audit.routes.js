import { authorize, createSecureRouter } from '../security/authorize.js';

/**
 * Consulta del registro de auditoría (docs/arquitectura/api-audit.md).
 * Solo `audit:read` (admin). Solo lectura: no existen rutas para modificar ni
 * eliminar eventos. La consulta no se audita (no se registran los GET).
 */
export function createAuditRouter(auditService) {
  const router = createSecureRouter();

  router.get('/', authorize('audit:read'), async (req, res) => {
    const { items, pagination } = await auditService.listAuditEvents(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  return router;
}

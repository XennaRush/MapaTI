import { Router } from 'express';

import { rejectNonJsonBody } from '../middleware/empty-body.js';

/**
 * Rutas HTTP de las relaciones entre elementos, anidadas bajo /api/elements.
 * Solo traducen HTTP <-> servicio: la validación y las reglas están en el
 * servicio. Express 5 envía al middleware centralizado los errores de los
 * manejadores async.
 *
 * - Creación: 201 { status: 'ok', data }.
 * - Listados: 200 { status: 'ok', data }.
 * - Eliminación: 204 sin cuerpo. No admite datos en el cuerpo (mismo contrato
 *   que desactivar y reactivar: rejectNonJsonBody + validación del servicio).
 */
export function createRelationshipsRouter(relationshipService) {
  const router = Router();

  // DEPENDS_ON: :id es el elemento dependiente.
  router.get('/:id/dependencies', async (req, res) => {
    const data = await relationshipService.listDependencies(req.params.id);
    res.json({ status: 'ok', data });
  });

  router.post('/:id/dependencies', async (req, res) => {
    const data = await relationshipService.createDependency(req.params.id, req.body);
    res.status(201).json({ status: 'ok', data });
  });

  router.delete('/:id/dependencies/:requiredId', rejectNonJsonBody, async (req, res) => {
    await relationshipService.deleteDependency(req.params.id, req.params.requiredId, req.body);
    res.status(204).end();
  });

  // CONNECTED_TO: el orden de los dos elementos no tiene significado.
  router.get('/:id/connections', async (req, res) => {
    const data = await relationshipService.listConnections(req.params.id);
    res.json({ status: 'ok', data });
  });

  router.post('/:id/connections', async (req, res) => {
    const data = await relationshipService.createConnection(req.params.id, req.body);
    res.status(201).json({ status: 'ok', data });
  });

  router.delete('/:id/connections/:otherId', rejectNonJsonBody, async (req, res) => {
    await relationshipService.deleteConnection(req.params.id, req.params.otherId, req.body);
    res.status(204).end();
  });

  return router;
}

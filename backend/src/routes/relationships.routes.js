import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { actorOf } from '../security/actor.js';
import { connectionByParams, dependencyByParams, newResource } from '../security/audit-resources.js';
import { authorize, createSecureRouter } from '../security/authorize.js';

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
  const router = createSecureRouter();

  // DEPENDS_ON: :id es el elemento dependiente.
  router.get('/:id/dependencies', authorize('elements:read'), async (req, res) => {
    const data = await relationshipService.listDependencies(req.params.id);
    res.json({ status: 'ok', data });
  });

  router.post('/:id/dependencies', authorize('relationships:write', { resource: newResource('Dependency') }), async (req, res) => {
    const data = await relationshipService.forActor(actorOf(req)).createDependency(req.params.id, req.body);
    res.status(201).json({ status: 'ok', data });
  });

  router.delete('/:id/dependencies/:requiredId', authorize('relationships:write', { resource: dependencyByParams }), rejectNonJsonBody, async (req, res) => {
    await relationshipService.forActor(actorOf(req)).deleteDependency(req.params.id, req.params.requiredId, req.body);
    res.status(204).end();
  });

  // CONNECTED_TO: el orden de los dos elementos no tiene significado.
  router.get('/:id/connections', authorize('elements:read'), async (req, res) => {
    const data = await relationshipService.listConnections(req.params.id);
    res.json({ status: 'ok', data });
  });

  router.post('/:id/connections', authorize('relationships:write', { resource: newResource('Connection') }), async (req, res) => {
    const data = await relationshipService.forActor(actorOf(req)).createConnection(req.params.id, req.body);
    res.status(201).json({ status: 'ok', data });
  });

  router.delete('/:id/connections/:otherId', authorize('relationships:write', { resource: connectionByParams }), rejectNonJsonBody, async (req, res) => {
    await relationshipService.forActor(actorOf(req)).deleteConnection(req.params.id, req.params.otherId, req.body);
    res.status(204).end();
  });

  return router;
}

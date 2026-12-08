import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { actorOf } from '../security/actor.js';
import { byIdParam, newResource } from '../security/audit-resources.js';
import { authorize, createSecureRouter } from '../security/authorize.js';

/**
 * Rutas HTTP de Element. Solo traducen HTTP <-> servicio: la validación y la
 * lógica están en el servicio. Express 5 envía al middleware centralizado los
 * errores de los manejadores async, así que aquí no se capturan.
 *
 * Respuesta correcta: { status: 'ok', data: <elemento> }; en el listado,
 * { status: 'ok', data: [<elementos>], pagination: {...} }; al desactivar o
 * reactivar, { status: 'ok', data: <elemento>, warnings: [...] }.
 */
export function createElementsRouter(elementService) {
  const router = createSecureRouter();

  router.get('/', authorize('elements:read'), async (req, res) => {
    const { items, pagination } = await elementService.listElements(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  router.post('/', authorize('elements:write', { resource: newResource('Element') }), async (req, res) => {
    const element = await elementService.forActor(actorOf(req)).createElement(req.body);
    res.status(201).location(`${req.baseUrl}/${element.id}`).json({ status: 'ok', data: element });
  });

  router.get('/:id', authorize('elements:read'), async (req, res) => {
    const element = await elementService.getElementById(req.params.id);
    res.json({ status: 'ok', data: element });
  });

  router.patch('/:id', authorize('elements:write', { resource: byIdParam('Element') }), async (req, res) => {
    const element = await elementService.forActor(actorOf(req)).updateElement(req.params.id, req.body);
    res.json({ status: 'ok', data: element });
  });

  router.post('/:id/deactivate', authorize('elements:lifecycle', { resource: byIdParam('Element') }), rejectNonJsonBody, async (req, res) => {
    const { element, warnings } = await elementService.forActor(actorOf(req)).deactivateElement(req.params.id, req.body);
    res.json({ status: 'ok', data: element, warnings });
  });

  router.post('/:id/reactivate', authorize('elements:lifecycle', { resource: byIdParam('Element') }), rejectNonJsonBody, async (req, res) => {
    const { element, warnings } = await elementService.forActor(actorOf(req)).reactivateElement(req.params.id, req.body);
    res.json({ status: 'ok', data: element, warnings });
  });

  return router;
}

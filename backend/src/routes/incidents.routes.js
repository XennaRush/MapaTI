import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { actorOf } from '../security/actor.js';
import { byIdParam, newResource } from '../security/audit-resources.js';
import { authorize, createSecureRouter } from '../security/authorize.js';

const INCIDENT = byIdParam('Incident');

/**
 * Rutas HTTP de Incident. Solo traducen HTTP <-> servicio: la validación y las
 * reglas están en el servicio. Express 5 envía al middleware centralizado los
 * errores de los manejadores async.
 *
 * - Creación: 201 { status: 'ok', data } con cabecera Location.
 * - Consulta, edición, transiciones y asignación: 200 { status: 'ok', data }.
 * - Listado: 200 { status: 'ok', data: [...], pagination }.
 * - Eliminación: 204 sin cuerpo.
 * - Operaciones sin datos (transiciones, desasignar, eliminar): rejectNonJsonBody
 *   + validateEmptyBody en el servicio, el mismo contrato que en Elements.
 */
export function createIncidentsRouter(incidentService) {
  const router = createSecureRouter();

  router.get('/', authorize('incidents:read'), async (req, res) => {
    const { items, pagination } = await incidentService.listIncidents(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  router.post('/', authorize('incidents:write', { resource: newResource('Incident') }), async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).createIncident(req.body);
    res.status(201).location(`${req.baseUrl}/${incident.id}`).json({ status: 'ok', data: incident });
  });

  router.get('/:id', authorize('incidents:read'), async (req, res) => {
    const incident = await incidentService.getIncidentById(req.params.id);
    res.json({ status: 'ok', data: incident });
  });

  router.patch('/:id', authorize('incidents:write', { resource: INCIDENT }), async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).updateIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.delete('/:id', authorize('incidents:delete', { resource: INCIDENT }), rejectNonJsonBody, async (req, res) => {
    await incidentService.forActor(actorOf(req)).deleteIncident(req.params.id, req.body);
    res.status(204).end();
  });

  router.post('/:id/start', authorize('incidents:transition', { resource: INCIDENT }), rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).startIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.post('/:id/resolve', authorize('incidents:transition', { resource: INCIDENT }), rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).resolveIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.post('/:id/close', authorize('incidents:transition', { resource: INCIDENT }), rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).closeIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.put('/:id/technician', authorize('incidents:assign', { resource: INCIDENT }), async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).assignTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.delete('/:id/technician', authorize('incidents:assign', { resource: INCIDENT }), rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.forActor(actorOf(req)).unassignTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  return router;
}

/**
 * GET /api/elements/:id/incidents: incidentes registrados sobre un elemento.
 * Se monta bajo /api/elements, junto a las rutas de Element y de relaciones.
 */
export function createElementIncidentsRouter(incidentService) {
  const router = createSecureRouter();

  router.get('/:id/incidents', authorize('incidents:read'), async (req, res) => {
    const data = await incidentService.listElementIncidents(req.params.id, req.query);
    res.json({ status: 'ok', data });
  });

  return router;
}

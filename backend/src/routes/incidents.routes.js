import { Router } from 'express';

import { rejectNonJsonBody } from '../middleware/empty-body.js';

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
  const router = Router();

  router.get('/', async (req, res) => {
    const { items, pagination } = await incidentService.listIncidents(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  router.post('/', async (req, res) => {
    const incident = await incidentService.createIncident(req.body);
    res.status(201).location(`${req.baseUrl}/${incident.id}`).json({ status: 'ok', data: incident });
  });

  router.get('/:id', async (req, res) => {
    const incident = await incidentService.getIncidentById(req.params.id);
    res.json({ status: 'ok', data: incident });
  });

  router.patch('/:id', async (req, res) => {
    const incident = await incidentService.updateIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.delete('/:id', rejectNonJsonBody, async (req, res) => {
    await incidentService.deleteIncident(req.params.id, req.body);
    res.status(204).end();
  });

  router.post('/:id/start', rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.startIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.post('/:id/resolve', rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.resolveIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.post('/:id/close', rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.closeIncident(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.put('/:id/technician', async (req, res) => {
    const incident = await incidentService.assignTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  router.delete('/:id/technician', rejectNonJsonBody, async (req, res) => {
    const incident = await incidentService.unassignTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: incident });
  });

  return router;
}

/**
 * GET /api/elements/:id/incidents: incidentes registrados sobre un elemento.
 * Se monta bajo /api/elements, junto a las rutas de Element y de relaciones.
 */
export function createElementIncidentsRouter(incidentService) {
  const router = Router();

  router.get('/:id/incidents', async (req, res) => {
    const data = await incidentService.listElementIncidents(req.params.id, req.query);
    res.json({ status: 'ok', data });
  });

  return router;
}

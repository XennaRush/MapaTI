import { Router } from 'express';

import { rejectNonJsonBody } from '../middleware/empty-body.js';

/**
 * Rutas HTTP de Technician (/api/technicians). Solo traducen HTTP <-> servicio.
 *
 * - Registro: 201 { status: 'ok', data } con cabecera Location.
 * - Consulta, edición (PATCH), desactivación y reactivación: 200 { status: 'ok', data }.
 * - Listado: 200 { status: 'ok', data: [...], pagination }.
 * - Desactivar y reactivar no admiten datos (rejectNonJsonBody + validateEmptyBody).
 * PATCH edita name, specialty y email (6.12). No hay DELETE (6.14: solo baja lógica).
 */
export function createTechniciansRouter(technicianService) {
  const router = Router();

  router.get('/', async (req, res) => {
    const { items, pagination } = await technicianService.listTechnicians(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  router.post('/', async (req, res) => {
    const technician = await technicianService.createTechnician(req.body);
    res.status(201).location(`${req.baseUrl}/${technician.id}`).json({ status: 'ok', data: technician });
  });

  router.get('/:id', async (req, res) => {
    const technician = await technicianService.getTechnicianById(req.params.id);
    res.json({ status: 'ok', data: technician });
  });

  router.patch('/:id', async (req, res) => {
    const technician = await technicianService.updateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: technician });
  });

  router.post('/:id/deactivate', rejectNonJsonBody, async (req, res) => {
    const technician = await technicianService.deactivateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: technician });
  });

  router.post('/:id/reactivate', rejectNonJsonBody, async (req, res) => {
    const technician = await technicianService.reactivateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: technician });
  });

  return router;
}

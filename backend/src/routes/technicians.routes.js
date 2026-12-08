import { rejectNonJsonBody } from '../middleware/empty-body.js';
import { actorOf } from '../security/actor.js';
import { byIdParam, newResource } from '../security/audit-resources.js';
import { authorize, createSecureRouter } from '../security/authorize.js';
import { hasPermission } from '../security/policy.js';

const TECHNICIAN = byIdParam('Technician');

/**
 * Contrato por rol (permissions-matrix-v1.md, §3, D-6): sin
 * `technicians:read-contact` la propiedad `email` no aparece. Se aplica a toda
 * respuesta con datos de técnicos de este router.
 */
export function presentTechnician(technician, user) {
  if (hasPermission(user?.role, 'technicians:read-contact')) return technician;
  const { email, ...withoutContact } = technician;
  return withoutContact;
}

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
  const router = createSecureRouter();

  router.get('/', authorize('technicians:read'), async (req, res) => {
    const { items, pagination } = await technicianService.listTechnicians(req.query);
    res.json({ status: 'ok', data: items.map((t) => presentTechnician(t, req.user)), pagination });
  });

  router.post('/', authorize('technicians:write', { resource: newResource('Technician') }), async (req, res) => {
    const technician = await technicianService.forActor(actorOf(req)).createTechnician(req.body);
    res.status(201).location(`${req.baseUrl}/${technician.id}`).json({ status: 'ok', data: presentTechnician(technician, req.user) });
  });

  router.get('/:id', authorize('technicians:read'), async (req, res) => {
    const technician = await technicianService.getTechnicianById(req.params.id);
    res.json({ status: 'ok', data: presentTechnician(technician, req.user) });
  });

  router.patch('/:id', authorize('technicians:write', { resource: TECHNICIAN }), async (req, res) => {
    const technician = await technicianService.forActor(actorOf(req)).updateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: presentTechnician(technician, req.user) });
  });

  router.post('/:id/deactivate', authorize('technicians:lifecycle', { resource: TECHNICIAN }), rejectNonJsonBody, async (req, res) => {
    const technician = await technicianService.forActor(actorOf(req)).deactivateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: presentTechnician(technician, req.user) });
  });

  router.post('/:id/reactivate', authorize('technicians:lifecycle', { resource: TECHNICIAN }), rejectNonJsonBody, async (req, res) => {
    const technician = await technicianService.forActor(actorOf(req)).reactivateTechnician(req.params.id, req.body);
    res.json({ status: 'ok', data: presentTechnician(technician, req.user) });
  });

  return router;
}

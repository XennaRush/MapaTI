import { randomUUID } from 'node:crypto';

import { ConflictError, NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite } from '../infrastructure/run-write.js';
import * as incidentRepository from '../repositories/incident.repository.js';
import { bindActor } from '../security/actor.js';
import { validateElementId, validateEmptyBody } from '../validation/element.validation.js';
import {
  INCIDENT_STATUSES,
  validateAssignTechnicianInput,
  validateCreateIncidentInput,
  validateElementIncidentsQuery,
  validateIncidentId,
  validateListIncidentsQuery,
  validateUpdateIncidentInput,
} from '../validation/incident.validation.js';
import { buildPagination } from './element.service.js';

/**
 * Operaciones de negocio de Incident (modelo v0.3: 3.2, 4.3, 4.4, 4.5, 6.10,
 * 6.11, 6.12 y 6.14).
 *
 * - Validación local (UUID, cuerpo, parámetros) antes de la cola.
 * - Escrituras con runWrite (cola global + una única transacción executeWrite
 *   con tiempo máximo). Dentro: lectura del estado, decisión (404/409),
 *   escritura protegida por el estado esperado y lectura del resultado.
 *   Si la escritura protegida no devuelve filas, el estado cambió: 409.
 * - Lecturas con executeRead, fuera de la cola.
 *
 * Las dependencias se inyectan para poder probar el servicio sin Neo4j.
 */
const LOG_TAG = 'incidents';

export const INCIDENT_MESSAGES = Object.freeze({
  NOT_FOUND: 'Incidente no encontrado.',
  ELEMENT_NOT_FOUND: 'El elemento no existe.',
  TECHNICIAN_NOT_FOUND: 'El técnico no existe.',
  TECHNICIAN_INACTIVE: 'El técnico está inactivo y no admite asignaciones nuevas.',
  ALREADY_ASSIGNED: 'El técnico ya está asignado a este incidente.',
  NOT_ASSIGNED: 'El incidente no tiene un técnico asignado.',
  NOT_EDITABLE: 'Solo se pueden editar incidentes en estado open o in_progress.',
  ASSIGNMENT_NOT_ALLOWED: 'Solo se puede cambiar la asignación de incidentes en estado open o in_progress.',
  DELETE_NOT_ALLOWED: 'Solo se pueden eliminar incidentes en estado open. Los demás conservan su historial.',
  UNEXPECTED_RELATIONSHIPS: 'El incidente tiene relaciones no previstas por el modelo y no se ha eliminado. '
    + 'Debe revisarse con las auditorías de integridad.',
  UNKNOWN_STATUS: 'El estado actual del incidente no es válido. No se ha modificado.',
  STATE_CHANGED: 'El estado del incidente cambió durante la operación. Vuelve a intentarlo.',
});
const M = INCIDENT_MESSAGES;

/**
 * Estados que admiten edición y cambios de asignación (6.10, 6.11). Son
 * también los incidentes «activos» del panel operativo (dashboard.service.js).
 */
export const ACTIVE_STATUSES = Object.freeze(['open', 'in_progress']);

/**
 * Transiciones permitidas (6.10): las únicas válidas. Sin retrocesos, saltos,
 * reapertura ni transiciones al mismo estado.
 */
export const INCIDENT_TRANSITIONS = Object.freeze({
  start: Object.freeze({ from: 'open', to: 'in_progress', verb: 'iniciar', auditAction: 'incident.started' }),
  resolve: Object.freeze({ from: 'in_progress', to: 'resolved', verb: 'resolver', auditAction: 'incident.resolved' }),
  close: Object.freeze({ from: 'resolved', to: 'closed', verb: 'cerrar', auditAction: 'incident.closed' }),
});

/** Mensaje 409 de una transición no aplicable desde `status` (ya validado como conocido). */
export function transitionConflictMessage(transition, status) {
  const { from, to, verb } = INCIDENT_TRANSITIONS[transition];
  if (status === to) return `El incidente ya está en estado ${to}.`;
  return `No se puede ${verb} el incidente: su estado es ${status} y la operación requiere ${from}.`;
}

/** Comprueba el estado leído: 409 si no es uno de los cuatro del modelo (datos externos). */
function assertKnownStatus(status) {
  if (!INCIDENT_STATUSES.includes(status)) throw new ConflictError(M.UNKNOWN_STATUS);
}

export function createIncidentService({ openSession, writeQueue, repository = incidentRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createIncidentService requiere openSession y writeQueue.');
  }

  const runWrite = createRunWrite({ openSession, writeQueue, tag: LOG_TAG });
  const runRead = (work) => withSession(openSession, (session) => session.executeRead(work), { tag: LOG_TAG });

  /** Lee el estado dentro de la transacción: 404 si no existe, 409 si es desconocido. */
  async function readState(tx, id) {
    const state = await repository.getIncidentState(tx, id);
    if (!state) throw new NotFoundError(M.NOT_FOUND);
    assertKnownStatus(state.status);
    return state;
  }

  /** Resultado de una escritura ya aplicada, leído en la misma transacción. */
  async function readBack(tx, id) {
    const incident = await repository.findIncidentById(tx, id);
    if (!incident) throw new ConflictError(M.STATE_CHANGED);
    return incident;
  }

  /**
   * Registra un incidente sobre un elemento existente (activo o inactivo, 6.6),
   * con su OCCURRED_ON, en una sola transacción (4.5). status = open.
   * El id se genera fuera de la función transaccional: un reintento de
   * executeWrite usa el mismo y el MERGE del repositorio no duplica nada.
   */
  async function createIncident(actor, input) {
    const data = validateCreateIncidentInput(input);
    const id = randomUUID();

    return runWrite(async (tx, audit) => {
      const createdId = await repository.createIncident(tx, { id, ...data });
      if (!createdId) throw new NotFoundError(M.ELEMENT_NOT_FOUND);
      audit.record({ action: 'incident.created', resourceType: 'Incident', resourceId: id });
      return readBack(tx, id);
    }, { audit: actor });
  }

  /** Consulta un incidente con su elemento y su técnico. Lectura: no pasa por la cola. */
  async function getIncidentById(rawId) {
    const id = validateIncidentId(rawId);
    const incident = await runRead((tx) => repository.findIncidentById(tx, id));
    if (!incident) throw new NotFoundError(M.NOT_FOUND);
    return incident;
  }

  /**
   * Lista incidentes con filtros, orden y paginación. Conteo y página en la
   * misma transacción de lectura. Una página fuera de rango no se consulta.
   */
  async function listIncidents(rawQuery) {
    const { page, limit, skip, sortBy, sortOrder, ...filters } = validateListIncidentsQuery(rawQuery);

    const { total, items } = await runRead(async (tx) => {
      const count = await repository.countIncidents(tx, filters);
      const rows = skip < count
        ? await repository.listIncidents(tx, { ...filters, sortBy, sortOrder, skip, limit })
        : [];
      return { total: count, items: rows };
    });

    return { items, pagination: buildPagination({ page, limit, total }) };
  }

  /** Incidentes registrados sobre un elemento (OCCURRED_ON). 404 si el elemento no existe. */
  async function listElementIncidents(rawElementId, rawQuery) {
    const elementId = validateElementId(rawElementId);
    const filters = validateElementIncidentsQuery(rawQuery);

    const incidents = await runRead((tx) => repository.listElementIncidents(tx, elementId, filters));
    if (!incidents) throw new NotFoundError(M.ELEMENT_NOT_FOUND);
    return incidents;
  }

  /**
   * Edita title, description o severity (6.12), solo en open o in_progress.
   * Actualiza updatedAt. No cambia status, fechas, OCCURRED_ON ni ASSIGNED_TO.
   */
  async function updateIncident(actor, rawId, input) {
    const id = validateIncidentId(rawId);
    const changes = validateUpdateIncidentInput(input);

    return runWrite(async (tx, audit) => {
      const state = await readState(tx, id);
      if (!ACTIVE_STATUSES.includes(state.status)) throw new ConflictError(M.NOT_EDITABLE);
      if (!(await repository.updateIncident(tx, id, changes))) throw new ConflictError(M.STATE_CHANGED);
      // Sin el contenido de title ni description: solo que se editó.
      audit.record({ action: 'incident.updated', resourceType: 'Incident', resourceId: id });
      return readBack(tx, id);
    }, { audit: actor });
  }

  /** Aplica una transición del ciclo de vida (6.10): start, resolve o close. */
  async function transitionIncident(actor, rawId, transition, body) {
    const id = validateIncidentId(rawId);
    validateEmptyBody(body);
    const rule = INCIDENT_TRANSITIONS[transition];
    if (!rule) throw new Error('Transición no soportada.'); // error de programación: 500

    return runWrite(async (tx, audit) => {
      const state = await readState(tx, id);
      if (state.status !== rule.from) {
        throw new ConflictError(transitionConflictMessage(transition, state.status));
      }
      if (!(await repository.transitionIncident(tx, id, transition))) throw new ConflictError(M.STATE_CHANGED);
      audit.record({ action: rule.auditAction, resourceType: 'Incident', resourceId: id });
      return readBack(tx, id);
    }, { audit: actor });
  }

  /**
   * Asigna o reasigna un técnico (6.11): incidente open o in_progress, técnico
   * existente y activo. La ASSIGNED_TO anterior se sustituye en la misma
   * transacción (cardinalidad 0..1). Asignar el técnico que ya tiene: 409.
   */
  async function assignTechnician(actor, rawId, input) {
    const id = validateIncidentId(rawId);
    const { technicianId } = validateAssignTechnicianInput(input);

    return runWrite(async (tx, audit) => {
      const state = await readState(tx, id);
      if (!ACTIVE_STATUSES.includes(state.status)) throw new ConflictError(M.ASSIGNMENT_NOT_ALLOWED);

      const technician = await repository.getTechnicianState(tx, technicianId);
      if (!technician) throw new NotFoundError(M.TECHNICIAN_NOT_FOUND);
      // Solo active === true admite asignaciones; un valor ausente o no booleano se rechaza.
      if (technician.active !== true) throw new ConflictError(M.TECHNICIAN_INACTIVE);

      if (state.technicianIds.length === 1 && state.technicianIds[0] === technicianId) {
        throw new ConflictError(M.ALREADY_ASSIGNED);
      }

      if (!(await repository.assignTechnician(tx, id, technicianId))) throw new ConflictError(M.STATE_CHANGED);
      // Con un técnico previo es una reasignación (la ASSIGNED_TO anterior se sustituyó).
      const action = state.technicianIds.length > 0 ? 'incident.reassigned' : 'incident.assigned';
      audit.record({ action, resourceType: 'Incident', resourceId: id });
      return readBack(tx, id);
    }, { audit: actor });
  }

  /** Desasigna el técnico (6.11): incidente open o in_progress con técnico asignado. */
  async function unassignTechnician(actor, rawId, body) {
    const id = validateIncidentId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx, audit) => {
      const state = await readState(tx, id);
      if (!ACTIVE_STATUSES.includes(state.status)) throw new ConflictError(M.ASSIGNMENT_NOT_ALLOWED);
      if (state.technicianIds.length === 0) throw new NotFoundError(M.NOT_ASSIGNED);

      if (!(await repository.unassignTechnician(tx, id))) throw new ConflictError(M.STATE_CHANGED);
      audit.record({ action: 'incident.unassigned', resourceType: 'Incident', resourceId: id });
      return readBack(tx, id);
    }, { audit: actor });
  }

  /**
   * Elimina físicamente un incidente open (6.14) con sus OCCURRED_ON y
   * ASSIGNED_TO; nunca el elemento ni el técnico. Rechaza la operación si el
   * incidente tiene otras relaciones (solo posibles por escrituras externas).
   */
  async function deleteIncident(actor, rawId, body) {
    const id = validateIncidentId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx, audit) => {
      const state = await readState(tx, id);
      if (state.status !== 'open') throw new ConflictError(M.DELETE_NOT_ALLOWED);
      if (state.relationships !== state.occurredOn + state.assignedTo) {
        throw new ConflictError(M.UNEXPECTED_RELATIONSHIPS);
      }
      const deleted = await repository.deleteIncident(tx, id);
      if (deleted === null) throw new ConflictError(M.STATE_CHANGED);
      // El evento conserva quién y cuándo eliminó el incidente y su id (sin copiar título ni descripción).
      audit.record({ action: 'incident.deleted', resourceType: 'Incident', resourceId: id });
    }, { audit: actor });
  }

  return bindActor(
    { getIncidentById, listIncidents, listElementIncidents },
    {
      createIncident,
      updateIncident,
      startIncident: (actor, id, body) => transitionIncident(actor, id, 'start', body),
      resolveIncident: (actor, id, body) => transitionIncident(actor, id, 'resolve', body),
      closeIncident: (actor, id, body) => transitionIncident(actor, id, 'close', body),
      assignTechnician,
      unassignTechnician,
      deleteIncident,
    },
  );
}

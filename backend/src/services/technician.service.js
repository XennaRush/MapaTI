import { randomUUID } from 'node:crypto';

import { ConflictError, NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite } from '../infrastructure/run-write.js';
import { bindActor } from '../security/actor.js';
import * as technicianRepository from '../repositories/technician.repository.js';
import { validateEmptyBody } from '../validation/element.validation.js';
import {
  validateCreateTechnicianInput,
  validateListTechniciansQuery,
  validateTechnicianId,
  validateUpdateTechnicianInput,
} from '../validation/technician.validation.js';
import { buildPagination } from './element.service.js';

/**
 * Administración de Technician (modelo v0.3: 3.3, 6.1, 6.12, 6.13 y 6.14):
 * registrar, consultar, listar, editar (name, specialty, email), desactivar y
 * reactivar. No hay eliminación física (6.14).
 *
 * Escrituras con runWrite (cola global, una transacción executeWrite);
 * lecturas con executeRead fuera de la cola. Dependencias inyectadas.
 */
const LOG_TAG = 'technicians';

/** Código de Neo4j cuando una restricción (p. ej. technician_email_unique) rechaza la escritura. */
const CONSTRAINT_VIOLATION_CODE = 'Neo.ClientError.Schema.ConstraintValidationFailed';

export const TECHNICIAN_MESSAGES = Object.freeze({
  NOT_FOUND: 'Técnico no encontrado.',
  EMAIL_IN_USE: 'El email ya está en uso por otro técnico.',
  ALREADY_INACTIVE: 'El técnico ya está inactivo.',
  ALREADY_ACTIVE: 'El técnico ya está activo.',
  UNKNOWN_ACTIVE: 'El valor actual de active del técnico no es válido. No se ha modificado.',
  STATE_CHANGED: 'El estado del técnico cambió durante la operación. Vuelve a intentarlo.',
});
const M = TECHNICIAN_MESSAGES;

export function createTechnicianService({ openSession, writeQueue, repository = technicianRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createTechnicianService requiere openSession y writeQueue.');
  }

  const runWrite = createRunWrite({ openSession, writeQueue, tag: LOG_TAG });
  const runRead = (work) => withSession(openSession, (session) => session.executeRead(work), { tag: LOG_TAG });

  /**
   * Registra un técnico con active = true. Si trae email, comprueba en la misma
   * transacción que ningún otro técnico lo use (409). Si aun así la restricción
   * de unicidad de Neo4j rechaza la escritura, se traduce a 409 (6.1).
   */
  async function createTechnician(actor, input) {
    const data = validateCreateTechnicianInput(input);
    const id = randomUUID();
    const { email } = data.optional;

    try {
      return await runWrite(async (tx, audit) => {
        if (email !== undefined && (await repository.emailInUse(tx, email, id))) {
          throw new ConflictError(M.EMAIL_IN_USE);
        }
        const technician = await repository.createTechnician(tx, { id, ...data });
        // El evento nunca contiene el email ni otros datos del técnico: solo su id.
        audit.record({ action: 'technician.created', resourceType: 'Technician', resourceId: id });
        return technician;
      }, { audit: actor });
    } catch (error) {
      if (email !== undefined && error?.code === CONSTRAINT_VIOLATION_CODE) {
        throw new ConflictError(M.EMAIL_IN_USE);
      }
      throw error;
    }
  }

  async function getTechnicianById(rawId) {
    const id = validateTechnicianId(rawId);
    const technician = await runRead((tx) => repository.findTechnicianById(tx, id));
    if (!technician) throw new NotFoundError(M.NOT_FOUND);
    return technician;
  }

  /**
   * Edita name, specialty o email (6.12), tanto en técnicos activos como
   * inactivos. No cambia active ni sus ASSIGNED_TO. Misma política que la
   * edición de Element: se acepta aunque los valores coincidan con los
   * actuales y gana la última escritura (sin control optimista).
   *
   * En una sola transacción de la cola: existencia (404), y si el cuerpo trae
   * un email con valor, que ningún OTRO técnico lo use (409; el propio no
   * cuenta, así que reenviar su email actual es válido). Eliminar el email
   * (null) no comprueba nada. La restricción technician_email_unique de Neo4j
   * sigue siendo la autoridad final: si rechaza la escritura, 409.
   */
  async function updateTechnician(actor, rawId, input) {
    const id = validateTechnicianId(rawId);
    const changes = validateUpdateTechnicianInput(input);
    const checksEmail = typeof changes.email === 'string';

    try {
      return await runWrite(async (tx, audit) => {
        if (!(await repository.getTechnicianActive(tx, id))) throw new NotFoundError(M.NOT_FOUND);
        if (checksEmail && (await repository.emailInUse(tx, changes.email, id))) {
          throw new ConflictError(M.EMAIL_IN_USE);
        }
        const technician = await repository.updateTechnician(tx, id, changes);
        if (!technician) throw new NotFoundError(M.NOT_FOUND);
        audit.record({ action: 'technician.updated', resourceType: 'Technician', resourceId: id });
        return technician;
      }, { audit: actor });
    } catch (error) {
      if (checksEmail && error?.code === CONSTRAINT_VIOLATION_CODE) {
        throw new ConflictError(M.EMAIL_IN_USE);
      }
      throw error;
    }
  }

  /** Conteo y página en la misma transacción de lectura. */
  async function listTechnicians(rawQuery) {
    const { page, limit, skip, sortBy, sortOrder, ...filters } = validateListTechniciansQuery(rawQuery);

    const { total, items } = await runRead(async (tx) => {
      const count = await repository.countTechnicians(tx, filters);
      const rows = skip < count
        ? await repository.listTechnicians(tx, { ...filters, sortBy, sortOrder, skip, limit })
        : [];
      return { total: count, items: rows };
    });

    return { items, pagination: buildPagination({ page, limit, total }) };
  }

  /**
   * Transición de `active` (6.13). Lectura, decisión y escritura protegida en
   * la misma transacción. Un técnico ya en el valor de destino: 409. Sus
   * ASSIGNED_TO se conservan siempre.
   */
  async function changeActive(actor, rawId, body, { from, alreadyMessage, apply, auditAction }) {
    const id = validateTechnicianId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx, audit) => {
      const state = await repository.getTechnicianActive(tx, id);
      if (!state) throw new NotFoundError(M.NOT_FOUND);
      if (typeof state.active !== 'boolean') throw new ConflictError(M.UNKNOWN_ACTIVE);
      if (state.active !== from) throw new ConflictError(alreadyMessage);

      const technician = await apply(tx, id);
      if (!technician) throw new ConflictError(M.STATE_CHANGED);
      audit.record({ action: auditAction, resourceType: 'Technician', resourceId: id });
      return technician;
    }, { audit: actor });
  }

  const deactivateTechnician = (actor, rawId, body) => changeActive(actor, rawId, body, {
    from: true,
    alreadyMessage: M.ALREADY_INACTIVE,
    apply: (tx, id) => repository.deactivateTechnician(tx, id),
    auditAction: 'technician.deactivated',
  });

  const reactivateTechnician = (actor, rawId, body) => changeActive(actor, rawId, body, {
    from: false,
    alreadyMessage: M.ALREADY_ACTIVE,
    apply: (tx, id) => repository.reactivateTechnician(tx, id),
    auditAction: 'technician.reactivated',
  });

  return bindActor(
    { getTechnicianById, listTechnicians },
    { createTechnician, updateTechnician, deactivateTechnician, reactivateTechnician },
  );
}

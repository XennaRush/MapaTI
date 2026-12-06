import { randomUUID } from 'node:crypto';

import { ConflictError, NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite } from '../infrastructure/run-write.js';
import * as technicianRepository from '../repositories/technician.repository.js';
import { validateEmptyBody } from '../validation/element.validation.js';
import {
  validateCreateTechnicianInput,
  validateListTechniciansQuery,
  validateTechnicianId,
} from '../validation/technician.validation.js';
import { buildPagination } from './element.service.js';

/**
 * Administración mínima de Technician (modelo v0.3: 3.3, 6.1, 6.13 y 6.14):
 * registrar, consultar, listar, desactivar y reactivar. No hay eliminación
 * física (6.14). La edición de name, specialty y email (6.12) no se incluye
 * en esta entrega.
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
  async function createTechnician(input) {
    const data = validateCreateTechnicianInput(input);
    const id = randomUUID();
    const { email } = data.optional;

    try {
      return await runWrite(async (tx) => {
        if (email !== undefined && (await repository.emailInUse(tx, email, id))) {
          throw new ConflictError(M.EMAIL_IN_USE);
        }
        return repository.createTechnician(tx, { id, ...data });
      });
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
  async function changeActive(rawId, body, { from, alreadyMessage, apply }) {
    const id = validateTechnicianId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx) => {
      const state = await repository.getTechnicianActive(tx, id);
      if (!state) throw new NotFoundError(M.NOT_FOUND);
      if (typeof state.active !== 'boolean') throw new ConflictError(M.UNKNOWN_ACTIVE);
      if (state.active !== from) throw new ConflictError(alreadyMessage);

      const technician = await apply(tx, id);
      if (!technician) throw new ConflictError(M.STATE_CHANGED);
      return technician;
    });
  }

  const deactivateTechnician = (rawId, body) => changeActive(rawId, body, {
    from: true,
    alreadyMessage: M.ALREADY_INACTIVE,
    apply: (tx, id) => repository.deactivateTechnician(tx, id),
  });

  const reactivateTechnician = (rawId, body) => changeActive(rawId, body, {
    from: false,
    alreadyMessage: M.ALREADY_ACTIVE,
    apply: (tx, id) => repository.reactivateTechnician(tx, id),
  });

  return Object.freeze({
    createTechnician,
    getTechnicianById,
    listTechnicians,
    deactivateTechnician,
    reactivateTechnician,
  });
}

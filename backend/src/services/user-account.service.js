import { randomUUID } from 'node:crypto';

import { ConflictError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite } from '../infrastructure/run-write.js';
import { SYSTEM_ACTOR } from '../validation/audit.validation.js';
import * as userAccountRepository from '../repositories/user-account.repository.js';
import {
  displayNameFromClaim,
  validateCreateUserAccountInput,
  validateUserAccountId,
} from '../validation/user-account.validation.js';

/**
 * Cuentas de acceso (UserAccount, modelo v0.4). Independientes de Technician.
 *
 * - Lecturas (por identidad, por id) con executeRead, fuera de la cola.
 * - Escrituras (alta y actualización del nombre visible) con runWrite: cola
 *   global, una transacción executeWrite con el tiempo máximo común.
 * - No hay ninguna ruta HTTP que registre o modifique cuentas: el alta es solo
 *   el script CLI (src/scripts/create-user-account.js). Esta fase no cambia
 *   roles ni desactiva cuentas.
 */
const LOG_TAG = 'user-accounts';
const CONSTRAINT_VIOLATION_CODE = 'Neo.ClientError.Schema.ConstraintValidationFailed';

export const USER_ACCOUNT_MESSAGES = Object.freeze({
  IDENTITY_IN_USE: 'Ya existe una cuenta con esa identidad (issuer + subject). No se ha modificado.',
  FIRST_ADMIN_REQUIRED: 'Debe existir al menos un administrador activo: la primera cuenta debe tener el rol admin.',
});
const M = USER_ACCOUNT_MESSAGES;

export function createUserAccountService({ openSession, writeQueue, repository = userAccountRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createUserAccountService requiere openSession y writeQueue.');
  }
  const runWrite = createRunWrite({ openSession, writeQueue, tag: LOG_TAG });
  const runRead = (work) => withSession(openSession, (session) => session.executeRead(work), { tag: LOG_TAG });

  /** Cuenta por identidad externa (issuer + subject) o null. */
  function findByIdentity({ issuer, subject }) {
    return runRead((tx) => repository.findByIdentity(tx, { issuer, subject }));
  }

  /** Cuenta por id interno o null (un id con formato inválido equivale a inexistente). */
  async function findById(rawId) {
    let id;
    try {
      id = validateUserAccountId(rawId);
    } catch {
      return null;
    }
    return runRead((tx) => repository.findById(tx, id));
  }

  /**
   * Registra una cuenta activa (solo CLI). Rechaza con 409 una identidad ya
   * registrada, sin crear duplicados ni cambiar el rol existente. Si todavía no
   * hay ningún admin activo, la cuenta debe ser admin (regla «al menos un
   * administrador activo»).
   */
  async function createAccount(input) {
    const data = validateCreateUserAccountInput(input);
    const id = randomUUID();
    try {
      return await runWrite(async (tx, audit) => {
        if (await repository.identityInUse(tx, { ...data, id })) throw new ConflictError(M.IDENTITY_IN_USE);
        if (data.role !== 'admin' && (await repository.countOtherActiveAdmins(tx, id)) === 0) {
          throw new ConflictError(M.FIRST_ADMIN_REQUIRED);
        }
        const account = await repository.createUserAccount(tx, { id, ...data });
        // Alta por el script de cuentas: actor «system» (audit-trail-architecture-v1.md, §2).
        audit.record({ action: 'user.created', resourceType: 'UserAccount', resourceId: id });
        return account;
      }, { audit: { actorId: SYSTEM_ACTOR } });
    } catch (error) {
      if (error?.code === CONSTRAINT_VIOLATION_CODE) throw new ConflictError(M.IDENTITY_IN_USE);
      throw error;
    }
  }

  /**
   * Actualiza displayName desde un claim verificado, solo si cambió.
   * @returns {Promise<object|null>} la cuenta actualizada, o null si no hubo cambio.
   */
  async function refreshDisplayName(account, claimName) {
    const displayName = displayNameFromClaim(claimName);
    if (!displayName || displayName === account.displayName) return null;
    return runWrite((tx) => repository.updateDisplayName(tx, { id: account.id, displayName }));
  }

  return Object.freeze({ findByIdentity, findById, createAccount, refreshDisplayName });
}

/** Proyección pública de la cuenta (GET /api/me, req.user): sin issuer, subject ni fechas. */
export function toPublicUser(account) {
  return { id: account.id, displayName: account.displayName, role: account.role };
}

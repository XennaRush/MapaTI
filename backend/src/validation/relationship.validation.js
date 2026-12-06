import { ValidationError } from '../errors/http-errors.js';
import { isPlainObject, validateElementId } from './element.validation.js';

/**
 * Validación local de las peticiones sobre relaciones entre elementos
 * (modelo v0.3, 4.1, 4.2, 6.5 y 6.8). Funciones puras: no acceden a Neo4j y se
 * ejecutan antes de ocupar la cola de escritura.
 *
 * Los UUID se validan y normalizan a minúsculas con validateElementId, igual
 * que en los endpoints de Element. Las autorrelaciones se rechazan aquí, antes
 * de consultar la base de datos (6.5).
 */

export const SELF_DEPENDENCY_MESSAGE = 'Un elemento no puede depender de sí mismo.';
export const SELF_CONNECTION_MESSAGE = 'Un elemento no puede conectarse consigo mismo.';

/** UUID de un parámetro de ruta o del cuerpo, con un mensaje propio si no es válido. */
function validateRelatedId(value, message) {
  try {
    return validateElementId(value);
  } catch {
    throw new ValidationError(message);
  }
}

/**
 * Cuerpo con exactamente un campo, el UUID del otro elemento.
 * @returns {string} el UUID normalizado
 */
function validateSingleIdBody(body, field, label) {
  if (!isPlainObject(body)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON.');
  }
  const problems = [];
  const unknown = Object.keys(body).filter((k) => k !== field);
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }
  const value = body[field];
  let id;
  if (value === undefined || value === null || value === '') {
    problems.push(`${field} es obligatorio`);
  } else {
    try {
      id = validateElementId(value);
    } catch {
      problems.push(`${field} debe ser un UUID válido`);
    }
  }
  if (problems.length > 0) {
    throw new ValidationError(`Datos de ${label} no válidos: ${problems.join('; ')}.`);
  }
  return id;
}

/**
 * POST /api/elements/:id/dependencies. `:id` es el elemento dependiente y
 * `requiredId` el requerido: dependiente -> requerido (4.1).
 * @returns {{ dependentId: string, requiredId: string }}
 * @throws {ValidationError}
 */
export function validateCreateDependencyInput(rawDependentId, body) {
  const dependentId = validateElementId(rawDependentId);
  const requiredId = validateSingleIdBody(body, 'requiredId', 'la dependencia');
  if (dependentId === requiredId) {
    throw new ValidationError(SELF_DEPENDENCY_MESSAGE);
  }
  return { dependentId, requiredId };
}

/**
 * DELETE /api/elements/:id/dependencies/:requiredId.
 * @returns {{ dependentId: string, requiredId: string }}
 * @throws {ValidationError}
 */
export function validateDependencyPair(rawDependentId, rawRequiredId) {
  const dependentId = validateElementId(rawDependentId);
  const requiredId = validateRelatedId(rawRequiredId, 'El identificador del elemento requerido no es un UUID válido.');
  if (dependentId === requiredId) {
    throw new ValidationError(SELF_DEPENDENCY_MESSAGE);
  }
  return { dependentId, requiredId };
}

/**
 * POST /api/elements/:id/connections. El orden de los dos elementos no tiene
 * significado (4.2): la dirección de almacenamiento la decide el servicio.
 * @returns {{ elementId: string, connectedElementId: string }}
 * @throws {ValidationError}
 */
export function validateCreateConnectionInput(rawElementId, body) {
  const elementId = validateElementId(rawElementId);
  const connectedElementId = validateSingleIdBody(body, 'elementId', 'la conexión');
  if (elementId === connectedElementId) {
    throw new ValidationError(SELF_CONNECTION_MESSAGE);
  }
  return { elementId, connectedElementId };
}

/**
 * DELETE /api/elements/:id/connections/:otherId.
 * @returns {{ elementId: string, connectedElementId: string }}
 * @throws {ValidationError}
 */
export function validateConnectionPair(rawElementId, rawOtherId) {
  const elementId = validateElementId(rawElementId);
  const connectedElementId = validateRelatedId(rawOtherId, 'El identificador del elemento conectado no es un UUID válido.');
  if (elementId === connectedElementId) {
    throw new ValidationError(SELF_CONNECTION_MESSAGE);
  }
  return { elementId, connectedElementId };
}

import { ValidationError } from '../errors/http-errors.js';
import { isPlainObject, validateElementId, validateEmptyBody } from './element.validation.js';

/**
 * Validación local de GET /api/elements/:id/impact (modelo v0.3, 7 y 8).
 *
 * El análisis solo recibe el UUID del elemento que falla (F). No admite
 * parámetros de consulta ni datos en el cuerpo. Todo se comprueba antes de
 * abrir una sesión de Neo4j.
 */

/**
 * @param {{ id: unknown, query?: unknown, body?: unknown }} request
 * @returns {string} UUID de F normalizado a minúsculas.
 * @throws {ValidationError}
 */
export function validateImpactRequest({ id, query = {}, body } = {}) {
  const elementId = validateElementId(id);
  validateNoQueryParams(query);
  validateEmptyBody(body);
  return elementId;
}

/**
 * El análisis no tiene parámetros: cualquiera es un error, también vacío o repetido.
 * @throws {ValidationError}
 */
export function validateNoQueryParams(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }
  const unknown = Object.keys(query);
  if (unknown.length > 0) {
    throw new ValidationError(
      `Parámetros de consulta no válidos: parámetros no reconocidos: ${unknown.join(', ')}.`,
    );
  }
}

import { ValidationError } from '../errors/http-errors.js';

/**
 * Validación local de las peticiones sobre Element (modelo v0.3, secciones 3, 3.1, 6.8 y 6.12).
 * Funciones puras: no acceden a Neo4j. Se ejecutan antes de ocupar la cola de escritura.
 */

/** Valores permitidos de `kind` (3.1). */
export const ELEMENT_KINDS = Object.freeze([
  'server', 'router', 'switch', 'computer', 'database', 'application',
  'service', 'firewall', 'access_point', 'storage', 'other',
]);

/** Propiedades que el cliente puede enviar al crear un elemento. */
const CREATE_FIELDS = new Set(['name', 'kind', 'description', 'location']);

/** Propiedades inmutables o gestionadas por el servidor / por operaciones específicas (6.12). */
const SERVER_MANAGED_FIELDS = new Set(['id', 'status', 'createdAt', 'updatedAt']);

/** UUID canónico 8-4-4-4-12 en hexadecimal (cualquier versión). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Valida y normaliza el cuerpo de creación de un elemento.
 * @returns {{ name: string, kind: string, optional: { description?: string, location?: string } }}
 * @throws {ValidationError}
 */
export function validateCreateElementInput(body) {
  if (!isPlainObject(body)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const problems = [];
  const keys = Object.keys(body);

  const serverManaged = keys.filter((k) => SERVER_MANAGED_FIELDS.has(k));
  if (serverManaged.length > 0) {
    problems.push(`no se permite enviar ${serverManaged.join(', ')}: los asigna el servidor`);
  }
  const unknown = keys.filter((k) => !CREATE_FIELDS.has(k) && !SERVER_MANAGED_FIELDS.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  // name: obligatorio, texto no vacío. Se guardan sin espacios iniciales ni finales.
  let name;
  if (body.name === undefined || body.name === null) {
    problems.push('name es obligatorio');
  } else if (typeof body.name !== 'string') {
    problems.push('name debe ser texto');
  } else if (body.name.trim() === '') {
    problems.push('name no puede estar vacío');
  } else {
    name = body.name.trim();
  }

  // kind: obligatorio, valor exacto del catálogo (minúsculas, sin normalizar).
  const { kind } = body;
  if (kind === undefined || kind === null || kind === '') {
    problems.push('kind es obligatorio');
  } else if (typeof kind !== 'string' || !ELEMENT_KINDS.includes(kind)) {
    problems.push(`kind debe ser uno de: ${ELEMENT_KINDS.join(', ')}`);
  }

  // description y location: opcionales. Ausente, null o en blanco => no se almacena.
  const optional = {};
  for (const field of ['description', 'location']) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      problems.push(`${field} debe ser texto`);
    } else if (value.trim() !== '') {
      optional[field] = value.trim();
    }
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del elemento no válidos: ${problems.join('; ')}.`);
  }
  return { name, kind, optional };
}

/**
 * Valida el identificador de un elemento y lo normaliza a minúsculas (los id se almacenan así).
 * @throws {ValidationError}
 */
export function validateElementId(id) {
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
    throw new ValidationError('El identificador del elemento no es un UUID válido.');
  }
  return id.toLowerCase();
}

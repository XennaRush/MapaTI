import { ValidationError } from '../errors/http-errors.js';
import { isPlainObject, isUuid, SORT_ORDERS } from './element.validation.js';
import { checkSkip, createQueryReader, readPagination } from './list-query.js';

/**
 * Validación local de las peticiones sobre Technician (modelo v0.3, secciones
 * 3, 3.3, 6.1, 6.8, 6.12 y 6.13). Funciones puras: no acceden a Neo4j.
 */

/** Campos que el usuario puede enviar al registrar un técnico (3.3). */
export const TECHNICIAN_CREATE_FIELDS = Object.freeze(['name', 'specialty', 'email']);
const CREATE_FIELDS = new Set(TECHNICIAN_CREATE_FIELDS);

/** Campos editables con PATCH (6.12): los mismos que en el registro. */
export const TECHNICIAN_EDITABLE_FIELDS = TECHNICIAN_CREATE_FIELDS;

/** Inmutables o gestionadas por el servidor / por operaciones específicas (6.12, 6.13). */
const SERVER_MANAGED_FIELDS = new Set(['id', 'active']);

/**
 * Fechas de otros nodos que Technician NO tiene en el modelo v0.3 (3.3, 6.12:
 * sin propiedades gestionadas por el servidor). En la edición se rechazan con
 * un mensaje explícito en lugar de tratarse como un campo desconocido más.
 */
const NOT_EDITABLE_DATES = new Set(['createdAt', 'updatedAt']);

/**
 * Formato de email: una parte local y un dominio con al menos un punto, sin
 * espacios ni más de una '@'. Comprobación deliberadamente sencilla (el modelo
 * exige "formato válido" sin fijar un estándar); longitud máxima de 254 (RFC 5321).
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
export const EMAIL_MAX_LENGTH = 254;

/** Campos por los que se puede ordenar el listado y su sentido predeterminado. */
export const TECHNICIAN_SORT_DEFAULT_ORDER = Object.freeze({ name: 'asc' });
export const TECHNICIAN_SORT_FIELDS = Object.freeze(Object.keys(TECHNICIAN_SORT_DEFAULT_ORDER));

export const TECHNICIAN_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'name' });
export const TECHNICIAN_LIST_MAX_LIMIT = 100;
export const TECHNICIAN_SEARCH_MAX_LENGTH = 100;

/** Parámetros de consulta admitidos por GET /api/technicians. */
const LIST_PARAMS = new Set(['page', 'limit', 'active', 'search', 'sortBy', 'sortOrder']);

/** Valores admitidos del filtro `active` en la cadena de consulta. */
const ACTIVE_VALUES = Object.freeze(['true', 'false']);

/**
 * Normaliza (recorta y pasa a minúsculas, 3.3) y valida un email.
 * @returns {string|undefined} el email normalizado, o undefined si hay un problema.
 */
function normalizeEmail(value, problems) {
  if (typeof value !== 'string') {
    problems.push('email debe ser texto');
    return undefined;
  }
  const email = value.trim().toLowerCase();
  if (email.length > EMAIL_MAX_LENGTH) {
    problems.push(`email no puede superar ${EMAIL_MAX_LENGTH} caracteres`);
    return undefined;
  }
  if (!EMAIL_PATTERN.test(email)) {
    problems.push('email no tiene un formato válido');
    return undefined;
  }
  return email;
}

/**
 * name: texto no vacío tras recortar. Devuelve el valor recortado o undefined
 * (y anota el problema). `required` distingue el registro (obligatorio) de la
 * edición (solo si se envía; null no se admite porque name es obligatorio).
 */
function readName(body, problems, { required }) {
  const { name } = body;
  if (name === undefined || name === null) {
    if (required) problems.push('name es obligatorio');
    else if (name === null) problems.push('name no puede ser null');
    return undefined;
  }
  if (typeof name !== 'string') {
    problems.push('name debe ser texto');
    return undefined;
  }
  if (name.trim() === '') {
    problems.push('name no puede estar vacío');
    return undefined;
  }
  return name.trim();
}

/** ¿Valor «vacío» de un opcional? null, o texto en blanco. */
const isBlank = (value) => value === null || (typeof value === 'string' && value.trim() === '');

/**
 * Lee specialty o email enviados en el cuerpo (ya se sabe que no son undefined).
 * - En blanco o null: `blank` (registro: no se almacena; edición: null = eliminar).
 * - specialty: texto recortado. email: normalizado y validado (3.3).
 * @returns {string|null|undefined} undefined si hay un problema.
 */
function readOptional(field, value, problems) {
  if (isBlank(value)) return null;
  if (field === 'email') return normalizeEmail(value, problems);
  if (typeof value !== 'string') {
    problems.push(`${field} debe ser texto`);
    return undefined;
  }
  return value.trim();
}

/**
 * Valida y normaliza el cuerpo de registro de un técnico.
 *
 * - name: obligatorio, texto no vacío, recortado.
 * - specialty: opcional; ausente, null o en blanco no se almacena.
 * - email: opcional; ausente, null o en blanco no se almacena. Si se informa,
 *   se recorta, se pasa a minúsculas y debe tener formato válido.
 * - id y active los asigna el servidor (active solo cambia con desactivar o
 *   reactivar, 6.13): 400. Campos no reconocidos: 400.
 *
 * @returns {{ name: string, optional: { specialty?: string, email?: string } }}
 * @throws {ValidationError}
 */
export function validateCreateTechnicianInput(body) {
  if (!isPlainObject(body)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const problems = [];
  const keys = Object.keys(body);

  const managed = keys.filter((k) => SERVER_MANAGED_FIELDS.has(k));
  if (managed.length > 0) {
    problems.push(`no se permite enviar ${managed.join(', ')}: los asigna el servidor`);
  }
  const unknown = keys.filter((k) => !CREATE_FIELDS.has(k) && !SERVER_MANAGED_FIELDS.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  const name = readName(body, problems, { required: true });

  const optional = {};
  for (const field of ['specialty', 'email']) {
    if (body[field] === undefined) continue;
    const value = readOptional(field, body[field], problems);
    if (typeof value === 'string') optional[field] = value;
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del técnico no válidos: ${problems.join('; ')}.`);
  }
  return { name, optional };
}

/**
 * Valida y normaliza el cuerpo de PATCH /api/technicians/:id (6.12). Misma
 * semántica que la edición de Element:
 *
 * - Solo name, specialty y email. Un campo omitido conserva su valor.
 * - name: si se envía, texto no vacío (recortado); null: 400.
 * - specialty y email: null o en blanco => null, que ELIMINA la propiedad.
 *   email, si trae valor, se normaliza (recorte y minúsculas) y se valida igual
 *   que en el registro (6.12: misma normalización, validación y unicidad).
 * - id y active (solo cambia con desactivar o reactivar, 6.13) y las fechas
 *   createdAt/updatedAt (Technician no tiene fechas en el modelo v0.3): 400.
 *   Campos no reconocidos: 400.
 * - Debe incluir al menos un campo editable ({} => 400, como en Element).
 *
 * @returns {{ name?: string, specialty?: string|null, email?: string|null }}
 * @throws {ValidationError}
 */
export function validateUpdateTechnicianInput(body) {
  if (!isPlainObject(body)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const problems = [];
  const keys = Object.keys(body);

  const notEditable = keys.filter((k) => SERVER_MANAGED_FIELDS.has(k) || NOT_EDITABLE_DATES.has(k));
  if (notEditable.length > 0) {
    problems.push(`no se permite modificar ${notEditable.join(', ')}`);
  }
  const unknown = keys.filter((k) => !CREATE_FIELDS.has(k) && !SERVER_MANAGED_FIELDS.has(k) && !NOT_EDITABLE_DATES.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  const sent = (field) => body[field] !== undefined;
  const changes = {};

  if (sent('name')) {
    const name = readName(body, problems, { required: false });
    if (name !== undefined) changes.name = name;
  }
  for (const field of ['specialty', 'email']) {
    if (!sent(field)) continue;
    const value = readOptional(field, body[field], problems);
    if (value !== undefined) changes[field] = value;
  }

  if (!TECHNICIAN_EDITABLE_FIELDS.some(sent)) {
    problems.push(`debe incluir al menos uno de: ${TECHNICIAN_EDITABLE_FIELDS.join(', ')}`);
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del técnico no válidos: ${problems.join('; ')}.`);
  }
  return changes;
}

/**
 * Valida y normaliza los parámetros de GET /api/technicians. Mismas reglas
 * comunes que los demás listados (validation/list-query.js):
 * - Parámetros desconocidos o repetidos: 400. Vacíos o en blanco: ausentes.
 * - page y limit: enteros positivos estrictos; limit <= 100.
 * - active: 'true' o 'false' exactos.
 * - search (sobre name): se recorta; como máximo 100 caracteres.
 * - sortBy: name; sortOrder: asc (predeterminado) o desc.
 *
 * @returns {{ page: number, limit: number, skip: number, active: boolean|null,
 *             search: string|null, sortBy: string, sortOrder: 'asc'|'desc' }}
 * @throws {ValidationError}
 */
export function validateListTechniciansQuery(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }

  const problems = [];
  const unknown = Object.keys(query).filter((k) => !LIST_PARAMS.has(k));
  if (unknown.length > 0) {
    problems.push(`parámetros no reconocidos: ${unknown.join(', ')}`);
  }

  const reader = createQueryReader(query, problems);
  const { page, limit, skip } = readPagination(reader, problems, {
    defaultPage: TECHNICIAN_LIST_DEFAULTS.page,
    defaultLimit: TECHNICIAN_LIST_DEFAULTS.limit,
    maxLimit: TECHNICIAN_LIST_MAX_LIMIT,
  });

  const activeText = reader.readEnum('active', ACTIVE_VALUES);
  const active = activeText === null ? null : activeText === 'true';
  const search = reader.readSearch('search', TECHNICIAN_SEARCH_MAX_LENGTH);
  const sortBy = reader.readEnum('sortBy', TECHNICIAN_SORT_FIELDS) ?? TECHNICIAN_LIST_DEFAULTS.sortBy;
  const sortOrder = reader.readEnum('sortOrder', SORT_ORDERS) ?? TECHNICIAN_SORT_DEFAULT_ORDER[sortBy];

  checkSkip(skip, problems);

  if (problems.length > 0) {
    throw new ValidationError(`Parámetros de consulta no válidos: ${problems.join('; ')}.`);
  }
  return { page, limit, skip, active, search, sortBy, sortOrder };
}

/**
 * Valida el identificador de un técnico y lo normaliza a minúsculas.
 * @throws {ValidationError}
 */
export function validateTechnicianId(id) {
  if (!isUuid(id)) {
    throw new ValidationError('El identificador del técnico no es un UUID válido.');
  }
  return id.toLowerCase();
}

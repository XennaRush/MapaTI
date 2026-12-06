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

/** Valores permitidos de `status` (3.1). */
export const ELEMENT_STATUSES = Object.freeze(['active', 'inactive']);

/** Campos por los que se puede ordenar el listado y su sentido predeterminado. */
export const ELEMENT_SORT_DEFAULT_ORDER = Object.freeze({
  name: 'asc',
  kind: 'asc',
  status: 'asc',
  createdAt: 'desc',
  updatedAt: 'desc',
});
export const ELEMENT_SORT_FIELDS = Object.freeze(Object.keys(ELEMENT_SORT_DEFAULT_ORDER));
export const SORT_ORDERS = Object.freeze(['asc', 'desc']);

/** Valores predeterminados y límites del listado. */
export const LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'createdAt' });
export const LIST_MAX_LIMIT = 100;
export const SEARCH_MAX_LENGTH = 100;

/** Parámetros de consulta admitidos por GET /api/elements. */
const LIST_PARAMS = new Set(['page', 'limit', 'kind', 'status', 'search', 'sortBy', 'sortOrder']);

/** Entero positivo en notación decimal estricta: sin signo, ceros iniciales, decimales ni exponentes. */
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;

/** Propiedades que el usuario puede asignar, al crear o al editar (6.12). */
export const ELEMENT_EDITABLE_FIELDS = Object.freeze(['name', 'kind', 'description', 'location']);
const CREATE_FIELDS = new Set(ELEMENT_EDITABLE_FIELDS);

/** Propiedades opcionales: un valor vacío no se almacena y, al editar, elimina la propiedad (3). */
const OPTIONAL_FIELDS = Object.freeze(['description', 'location']);

/** Propiedades inmutables o gestionadas por el servidor / por operaciones específicas (6.12). */
const SERVER_MANAGED_FIELDS = new Set(['id', 'status', 'createdAt', 'updatedAt']);

/** Mensaje para las operaciones que no admiten datos en el cuerpo (desactivar, reactivar). */
export const EMPTY_BODY_MESSAGE = 'Esta operación no admite datos en el cuerpo de la solicitud.';

/** UUID canónico 8-4-4-4-12 en hexadecimal (cualquier versión). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Objeto JSON (no null ni array). Compartido con validation/relationship.validation.js. */
export function isPlainObject(value) {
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
  for (const field of OPTIONAL_FIELDS) {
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
 * Valida y normaliza el cuerpo de edición de un elemento (PATCH, 6.12).
 *
 * Reglas:
 * - Al menos un campo editable: name, kind, description o location.
 * - id, status, createdAt y updatedAt: 400 (status solo cambia con desactivar/reactivar, 6.13).
 * - Campos no reconocidos: 400.
 * - Campo ausente: no cambia.
 * - name: texto no vacío; se recorta. null o en blanco: 400.
 * - kind: valor exacto del catálogo, igual que al crear. null o vacío: 400.
 * - description y location: texto recortado; null, vacío o en blanco => null, que
 *   elimina la propiedad (SET e += $changes no almacena null).
 *
 * @returns {{ name?: string, kind?: string, description?: string|null, location?: string|null }}
 *   Solo las propiedades enviadas. Nunca contiene status, id ni fechas.
 * @throws {ValidationError}
 */
export function validateUpdateElementInput(body) {
  if (!isPlainObject(body)) {
    throw new ValidationError('El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const problems = [];
  const keys = Object.keys(body);

  const serverManaged = keys.filter((k) => SERVER_MANAGED_FIELDS.has(k));
  if (serverManaged.length > 0) {
    problems.push(`no se permite modificar ${serverManaged.join(', ')}`);
  }
  const unknown = keys.filter((k) => !CREATE_FIELDS.has(k) && !SERVER_MANAGED_FIELDS.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  const changes = {};
  const sent = (field) => body[field] !== undefined;

  if (sent('name')) {
    const { name } = body;
    if (name === null) {
      problems.push('name no puede ser null');
    } else if (typeof name !== 'string') {
      problems.push('name debe ser texto');
    } else if (name.trim() === '') {
      problems.push('name no puede estar vacío');
    } else {
      changes.name = name.trim();
    }
  }

  if (sent('kind')) {
    const { kind } = body;
    if (kind === null) {
      problems.push('kind no puede ser null');
    } else if (typeof kind === 'string' && kind.trim() === '') {
      problems.push('kind no puede estar vacío');
    } else if (typeof kind !== 'string' || !ELEMENT_KINDS.includes(kind)) {
      problems.push(`kind debe ser uno de: ${ELEMENT_KINDS.join(', ')}`);
    } else {
      changes.kind = kind;
    }
  }

  for (const field of OPTIONAL_FIELDS) {
    if (!sent(field)) continue;
    const value = body[field];
    if (value === null) {
      changes[field] = null;
    } else if (typeof value !== 'string') {
      problems.push(`${field} debe ser texto`);
    } else {
      changes[field] = value.trim() === '' ? null : value.trim();
    }
  }

  if (!ELEMENT_EDITABLE_FIELDS.some(sent)) {
    problems.push(`debe incluir al menos uno de: ${ELEMENT_EDITABLE_FIELDS.join(', ')}`);
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del elemento no válidos: ${problems.join('; ')}.`);
  }
  return changes;
}

/**
 * Las operaciones de desactivación y reactivación no reciben datos: se admite
 * una petición sin cuerpo o con un objeto JSON vacío. Los cuerpos no JSON con
 * contenido los rechaza antes el middleware rejectNonJsonBody (middleware/empty-body.js).
 * @throws {ValidationError}
 */
export function validateEmptyBody(body) {
  if (body === undefined || (isPlainObject(body) && Object.keys(body).length === 0)) {
    return;
  }
  throw new ValidationError(EMPTY_BODY_MESSAGE);
}

/**
 * Valida y normaliza los parámetros de consulta de GET /api/elements.
 *
 * Reglas:
 * - Parámetros desconocidos: 400.
 * - Parámetros repetidos (llegan como array): 400.
 * - Valores vacíos o en blanco: se tratan como ausentes y se aplica el predeterminado.
 * - page y limit: enteros positivos estrictos; limit <= 100.
 * - kind, status, sortBy y sortOrder: valor exacto de su catálogo (minúsculas, sin recortar).
 * - search: se recorta; como máximo 100 caracteres (puntos de código Unicode).
 * - sortOrder ausente: el predeterminado del campo de orden.
 *
 * @returns {{ page: number, limit: number, skip: number, kind: string|null, status: string|null,
 *             search: string|null, sortBy: string, sortOrder: 'asc'|'desc' }}
 * @throws {ValidationError}
 */
export function validateListElementsQuery(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }

  const problems = [];
  const keys = Object.keys(query);

  const unknown = keys.filter((k) => !LIST_PARAMS.has(k));
  if (unknown.length > 0) {
    problems.push(`parámetros no reconocidos: ${unknown.join(', ')}`);
  }

  // Valor de un parámetro admitido: undefined si está ausente o en blanco.
  const read = (name) => {
    const value = query[name];
    if (value === undefined) return undefined;
    if (typeof value !== 'string') {
      problems.push(`${name} no puede repetirse`);
      return undefined;
    }
    return value.trim() === '' ? undefined : value;
  };

  const readPositiveInteger = (name, fallback) => {
    const value = read(name);
    if (value === undefined) return fallback;
    if (!POSITIVE_INTEGER_PATTERN.test(value) || !Number.isSafeInteger(Number(value))) {
      problems.push(`${name} debe ser un entero positivo`);
      return fallback;
    }
    return Number(value);
  };

  const readEnum = (name, allowed) => {
    const value = read(name);
    if (value === undefined) return null;
    if (!allowed.includes(value)) {
      problems.push(`${name} debe ser uno de: ${allowed.join(', ')}`);
      return null;
    }
    return value;
  };

  const page = readPositiveInteger('page', LIST_DEFAULTS.page);
  const limit = readPositiveInteger('limit', LIST_DEFAULTS.limit);
  if (limit > LIST_MAX_LIMIT) {
    problems.push(`limit no puede ser mayor que ${LIST_MAX_LIMIT}`);
  }

  const kind = readEnum('kind', ELEMENT_KINDS);
  const status = readEnum('status', ELEMENT_STATUSES);
  const sortBy = readEnum('sortBy', ELEMENT_SORT_FIELDS) ?? LIST_DEFAULTS.sortBy;
  const sortOrder = readEnum('sortOrder', SORT_ORDERS) ?? ELEMENT_SORT_DEFAULT_ORDER[sortBy];

  let search = read('search') ?? null;
  if (search !== null) {
    search = search.trim();
    if ([...search].length > SEARCH_MAX_LENGTH) {
      problems.push(`search no puede superar ${SEARCH_MAX_LENGTH} caracteres`);
    }
  }

  const skip = (page - 1) * limit;
  if (problems.length === 0 && !Number.isSafeInteger(skip)) {
    problems.push('page es demasiado grande');
  }

  if (problems.length > 0) {
    throw new ValidationError(`Parámetros de consulta no válidos: ${problems.join('; ')}.`);
  }
  return { page, limit, skip, kind, status, search, sortBy, sortOrder };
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

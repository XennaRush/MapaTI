import {
  SORT_ORDERS,
  TECHNICIAN_EDITABLE_FIELDS,
  TECHNICIAN_EMAIL_MAX_LENGTH,
  TECHNICIAN_LIST_DEFAULTS,
  TECHNICIAN_LIST_MAX_LIMIT,
  TECHNICIAN_SORT_DEFAULT_ORDER,
} from '../../services/api/contracts.js';
import { normalizeSearch } from '../elements/listParams.js';

/**
 * Lógica pura de la administración de técnicos: formulario, URL del listado
 * y resultados de operaciones. El backend es la autoridad
 * (backend/src/validation/technician.validation.js); aquí solo se ayuda al
 * usuario con sus mismas reglas documentadas:
 * - name: obligatorio, texto no vacío tras recortar.
 * - specialty: opcional; vacío = sin valor.
 * - email: opcional; se recorta y se pasa a minúsculas (3.3); si se informa,
 *   formato válido y como máximo 254 caracteres. La unicidad la decide el backend (409).
 * Sin otras longitudes máximas (el modelo no las define).
 */

/** Etiquetas del estado administrativo (`active`). No es disponibilidad operativa en tiempo real. */
export const activeLabel = (active) => (active ? 'Activo' : 'Inactivo');

// ---------- Formulario

/** @typedef {{ name: string, specialty: string, email: string }} TechnicianFormValues */

/** @returns {TechnicianFormValues} */
export const emptyTechnicianValues = () => ({ name: '', specialty: '', email: '' });

export function valuesFromTechnician(technician) {
  return { name: technician.name ?? '', specialty: technician.specialty ?? '', email: technician.email ?? '' };
}

/** Normalización del backend: recorte; email, además, en minúsculas. */
export const normalizeEmail = (value) => value.trim().toLowerCase();

const normalized = (values) => ({
  name: values.name.trim(),
  specialty: values.specialty.trim(),
  email: normalizeEmail(values.email),
});

/**
 * Mismo formato que el backend: una parte local y un dominio con al menos un
 * punto, sin espacios ni más de una '@'. Las pruebas lo contrastan con el
 * validador real del backend.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** ¿Email aceptable (ya normalizado o no)? Vacío cuenta como «sin email». */
export function isValidEmail(value) {
  const email = normalizeEmail(value);
  return email === '' || (email.length <= TECHNICIAN_EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email));
}

/** Comprobación previa al envío: errores por campo ({} si no hay). */
export function validateTechnicianValues(values) {
  const errors = {};
  if (values.name.trim() === '') errors.name = 'El nombre es obligatorio.';
  const email = normalizeEmail(values.email);
  if (email.length > TECHNICIAN_EMAIL_MAX_LENGTH) errors.email = `El email no puede superar ${TECHNICIAN_EMAIL_MAX_LENGTH} caracteres.`;
  else if (!isValidEmail(email)) errors.email = 'Escribe un email válido (por ejemplo, nombre@empresa.com) o déjalo vacío.';
  return errors;
}

/**
 * Cuerpo de POST /api/technicians: name y los opcionales solo si tienen
 * contenido. Email normalizado. Nunca incluye id ni active.
 */
export function buildCreatePayload(values) {
  const v = normalized(values);
  const payload = { name: v.name };
  if (v.specialty !== '') payload.specialty = v.specialty;
  if (v.email !== '') payload.email = v.email;
  return payload;
}

/**
 * Cuerpo de PATCH /api/technicians/:id: solo los campos que cambian respecto
 * al técnico mostrado al empezar a editar. Un opcional vaciado se envía como
 * null (el backend elimina la propiedad). Un email que solo cambia de
 * mayúsculas o espacios no es un cambio. {} = sin cambios (no se envía).
 */
export function buildUpdatePayload(technician, values) {
  const before = normalized(valuesFromTechnician(technician));
  const after = normalized(values);
  const changes = {};
  for (const field of TECHNICIAN_EDITABLE_FIELDS) {
    if (after[field] === before[field]) continue;
    changes[field] = field !== 'name' && after[field] === '' ? null : after[field];
  }
  return changes;
}

export function hasTechnicianChanges(initialValues, values) {
  const a = normalized(initialValues);
  const b = normalized(values);
  return TECHNICIAN_EDITABLE_FIELDS.some((field) => a[field] !== b[field]);
}

// ---------- Listado <-> URL

/** Tamaños de página ofrecidos (dentro del máximo del backend). */
export const TECHNICIAN_PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

const POSITIVE_INTEGER = /^[1-9][0-9]*$/;

function readPositiveInteger(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !POSITIVE_INTEGER.test(value)) return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= max ? n : fallback;
}

/**
 * URL -> estado del listado. Mismas reglas que el backend
 * (validateListTechniciansQuery); un valor no admitido o repetido se descarta.
 * `active`: 'true' | 'false' exactos (Todos si falta). Búsqueda solo por nombre.
 */
export function readTechnicianListState(searchParams) {
  const get = (key) => {
    const all = searchParams.getAll(key);
    return all.length === 1 ? all[0] : undefined;
  };
  const limit = readPositiveInteger(get('limit'), TECHNICIAN_LIST_DEFAULTS.limit, TECHNICIAN_LIST_MAX_LIMIT);
  let page = readPositiveInteger(get('page'), TECHNICIAN_LIST_DEFAULTS.page);
  if (!Number.isSafeInteger((page - 1) * limit)) page = TECHNICIAN_LIST_DEFAULTS.page;
  const activeText = get('active');
  const sortOrder = SORT_ORDERS.includes(get('sortOrder')) ? get('sortOrder') : TECHNICIAN_SORT_DEFAULT_ORDER.name;
  return {
    page,
    limit,
    active: activeText === 'true' ? true : activeText === 'false' ? false : null,
    search: normalizeSearch(get('search')),
    sortOrder,
  };
}

/** Estado -> URL, sin los valores predeterminados. */
export function toTechnicianSearchParams(state) {
  const params = new URLSearchParams();
  if (state.search) params.set('search', state.search);
  if (typeof state.active === 'boolean') params.set('active', String(state.active));
  if (state.sortOrder !== TECHNICIAN_SORT_DEFAULT_ORDER.name) params.set('sortOrder', state.sortOrder);
  if (state.limit !== TECHNICIAN_LIST_DEFAULTS.limit) params.set('limit', String(state.limit));
  if (state.page !== TECHNICIAN_LIST_DEFAULTS.page) params.set('page', String(state.page));
  return params;
}

/** Cambiar un filtro, el orden o el tamaño de página vuelve a la página 1. */
export function updateTechnicianListState(state, changes) {
  const next = { ...state, ...changes };
  if (!('page' in changes)) next.page = 1;
  return next;
}

export const hasTechnicianFilters = (state) => Boolean(state.search || typeof state.active === 'boolean');

// ---------- Resultados de operaciones

export const PROVISIONAL_DETAIL = 'Los datos mostrados se han vuelto a consultar, pero pueden no reflejar todavía esta operación si el backend sigue procesándola. Compruébalo de nuevo en unos instantes antes de repetirla.';
export const REFRESHED_DETAIL = 'Se ha vuelto a consultar el estado actual del técnico.';

/**
 * Aviso de una operación fallida. Sin respuesta: «no se pudo confirmar» (ni
 * éxito ni fallo) con la relectura marcada como provisional. 404 o 409: el
 * mensaje del backend y la indicación de que el estado se ha vuelto a leer.
 */
export function failureResult(error, { failed, unconfirmed }) {
  if (error?.ambiguous) {
    return { tone: 'warning', assertive: true, title: unconfirmed, message: error.message, details: [PROVISIONAL_DETAIL] };
  }
  return {
    tone: 'danger',
    title: failed,
    message: error?.message,
    details: error?.status === 404 || error?.status === 409 ? [REFRESHED_DETAIL] : [],
  };
}

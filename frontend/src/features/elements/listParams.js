import {
  ELEMENT_KINDS,
  ELEMENT_LIST_DEFAULTS,
  ELEMENT_SORT_DEFAULT_ORDER,
  ELEMENT_SORT_FIELDS,
  ELEMENT_STATUSES,
  LIST_MAX_LIMIT,
  SEARCH_MAX_LENGTH,
  SORT_ORDERS,
} from '../../services/api/contracts.js';

/**
 * Estado del explorador de elementos <-> URL <-> parámetros de GET /api/elements.
 *
 * La URL es la fuente del estado (enlaces compartibles, botón atrás). Todo
 * valor de la URL se valida con las MISMAS reglas que el backend
 * (api-elementos.md, «Parámetros de consulta»); un valor no admitido se
 * descarta y se usa el predeterminado. Así nunca se envía un parámetro que el
 * backend rechazaría con 400.
 */

/** Tamaños de página ofrecidos (todos dentro del máximo del backend). */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

/** Entero positivo en notación decimal estricta, como exige el backend. */
const POSITIVE_INTEGER = /^[1-9][0-9]*$/;

function readPositiveInteger(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !POSITIVE_INTEGER.test(value)) return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= max ? n : fallback;
}

const readEnum = (value, allowed) => (allowed.includes(value) ? value : null);

/** Recorta y limita a SEARCH_MAX_LENGTH puntos de código (el backend cuenta puntos de código). */
export function normalizeSearch(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return [...trimmed].slice(0, SEARCH_MAX_LENGTH).join('').trim();
}

/**
 * @param {URLSearchParams} searchParams
 * @returns {import('../../services/api/contracts.js').ElementListParams}
 */
export function readListState(searchParams) {
  const get = (key) => {
    // Un parámetro repetido en la URL se ignora (el backend lo rechazaría).
    const all = searchParams.getAll(key);
    return all.length === 1 ? all[0] : undefined;
  };
  const limit = readPositiveInteger(get('limit'), ELEMENT_LIST_DEFAULTS.limit, LIST_MAX_LIMIT);
  let page = readPositiveInteger(get('page'), ELEMENT_LIST_DEFAULTS.page);
  if (!Number.isSafeInteger((page - 1) * limit)) page = ELEMENT_LIST_DEFAULTS.page;
  const sortBy = readEnum(get('sortBy'), ELEMENT_SORT_FIELDS) ?? ELEMENT_LIST_DEFAULTS.sortBy;
  const sortOrder = readEnum(get('sortOrder'), SORT_ORDERS) ?? ELEMENT_SORT_DEFAULT_ORDER[sortBy];
  return {
    page,
    limit,
    kind: readEnum(get('kind'), ELEMENT_KINDS),
    status: readEnum(get('status'), ELEMENT_STATUSES),
    search: normalizeSearch(get('search')),
    sortBy,
    sortOrder,
  };
}

/** Estado -> URL, omitiendo los valores predeterminados para mantenerla corta. */
export function toSearchParams(state) {
  const params = new URLSearchParams();
  if (state.search) params.set('search', state.search);
  if (state.kind) params.set('kind', state.kind);
  if (state.status) params.set('status', state.status);
  if (state.sortBy !== ELEMENT_LIST_DEFAULTS.sortBy) params.set('sortBy', state.sortBy);
  if (state.sortOrder !== ELEMENT_SORT_DEFAULT_ORDER[state.sortBy]) params.set('sortOrder', state.sortOrder);
  if (state.limit !== ELEMENT_LIST_DEFAULTS.limit) params.set('limit', String(state.limit));
  if (state.page !== ELEMENT_LIST_DEFAULTS.page) params.set('page', String(state.page));
  return params;
}

/**
 * Aplica un cambio al estado. Cambiar un filtro, el orden o el tamaño de
 * página vuelve a la página 1; cambiar de campo de orden aplica su sentido
 * predeterminado salvo que se indique otro.
 */
export function updateListState(state, changes) {
  const next = { ...state, ...changes };
  if ('sortBy' in changes && !('sortOrder' in changes)) {
    next.sortOrder = ELEMENT_SORT_DEFAULT_ORDER[next.sortBy];
  }
  if (!('page' in changes)) next.page = 1;
  return next;
}

/** ¿Hay algún filtro activo (búsqueda, tipo o estado)? */
export const hasActiveFilters = (state) => Boolean(state.search || state.kind || state.status);

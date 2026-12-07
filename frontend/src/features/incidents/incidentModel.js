import {
  INCIDENT_EDITABLE_FIELDS,
  INCIDENT_LIST_DEFAULTS,
  INCIDENT_LIST_MAX_LIMIT,
  INCIDENT_SEVERITIES,
  INCIDENT_SORT_DEFAULT_ORDER,
  INCIDENT_SORT_FIELDS,
  INCIDENT_STATUSES,
  SORT_ORDERS,
} from '../../services/api/contracts.js';
import { isUuid } from '../../utils/uuid.js';
import { normalizeSearch } from '../elements/listParams.js';

/**
 * Reglas de Incident en la interfaz. Funciones puras. El backend es la
 * autoridad (backend/src/validation/incident.validation.js y
 * services/incident.service.js): aquí solo se reproducen sus reglas
 * documentadas para no ofrecer acciones que rechazaría.
 */

/* ---------- Etiquetas (el valor enviado a la API no cambia) */

export const SEVERITY_LABELS = Object.freeze({ low: 'Baja', medium: 'Media', high: 'Alta', critical: 'Crítica' });
export const INCIDENT_STATUS_LABELS = Object.freeze({ open: 'Abierto', in_progress: 'En curso', resolved: 'Resuelto', closed: 'Cerrado' });

export const severityLabel = (severity) => SEVERITY_LABELS[severity] ?? severity;
export const incidentStatusLabel = (status) => INCIDENT_STATUS_LABELS[status] ?? status;

/** Nivel 1–4 de la gravedad (0 si no es del catálogo), para la representación visual. */
export const severityLevel = (severity) => INCIDENT_SEVERITIES.indexOf(severity) + 1;

/* ---------- Ciclo de vida (6.10) */

/**
 * La única transición posible desde cada estado. Sin saltos, retrocesos,
 * repeticiones ni reapertura: closed no tiene ninguna.
 */
export const TRANSITIONS = Object.freeze({
  open: Object.freeze({
    action: 'start',
    to: 'in_progress',
    label: 'Iniciar atención',
    pendingLabel: 'Iniciando…',
    confirmTitle: '¿Iniciar la atención del incidente?',
    confirmText: 'El incidente pasará de «Abierto» a «En curso». La operación no se puede deshacer: el ciclo de vida no admite retrocesos.',
    done: 'La atención del incidente se ha iniciado.',
    failed: 'No se pudo iniciar la atención del incidente.',
    unconfirmed: 'No se pudo confirmar el inicio de la atención.',
  }),
  in_progress: Object.freeze({
    action: 'resolve',
    to: 'resolved',
    label: 'Marcar como resuelto',
    pendingLabel: 'Resolviendo…',
    confirmTitle: '¿Marcar el incidente como resuelto?',
    confirmText: 'El incidente pasará de «En curso» a «Resuelto» y el backend registrará la fecha de resolución. Después ya no se podrá editar ni cambiar su técnico.',
    done: 'El incidente se ha marcado como resuelto.',
    failed: 'No se pudo resolver el incidente.',
    unconfirmed: 'No se pudo confirmar la resolución.',
  }),
  resolved: Object.freeze({
    action: 'close',
    to: 'closed',
    label: 'Cerrar incidente',
    pendingLabel: 'Cerrando…',
    confirmTitle: '¿Cerrar el incidente?',
    confirmText: 'El incidente pasará de «Resuelto» a «Cerrado». Es el estado final: no se puede reabrir. La fecha de resolución se conserva.',
    done: 'El incidente se ha cerrado.',
    failed: 'No se pudo cerrar el incidente.',
    unconfirmed: 'No se pudo confirmar el cierre.',
  }),
});

/** Transición disponible desde `status`, o null (closed o un estado desconocido). */
export const nextTransition = (status) => TRANSITIONS[status] ?? null;

/** Edición y cambios de asignación: solo open e in_progress (6.11, 6.12). */
export const canEdit = (status) => status === 'open' || status === 'in_progress';
export const canChangeAssignment = canEdit;

/** Eliminación física: solo open (6.14). */
export const canDelete = (status) => status === 'open';

/** Posición del estado en el ciclo (0–3), o -1 si no es del catálogo. */
export const lifecycleIndex = (status) => INCIDENT_STATUSES.indexOf(status);

/* ---------- Formulario (alta y edición) */

/** @typedef {{ title: string, severity: string, description: string }} IncidentFormValues */

/** @returns {IncidentFormValues} */
export const emptyIncidentValues = () => ({ title: '', severity: '', description: '' });

/** Valores del formulario a partir de un incidente (description ausente = ''). */
export function valuesFromIncident(incident) {
  return { title: incident.title ?? '', severity: incident.severity ?? '', description: incident.description ?? '' };
}

/** Como los guardaría el backend: recorte de espacios. */
const normalized = (values) => ({ title: values.title.trim(), severity: values.severity, description: values.description.trim() });

/**
 * Comprobación previa (solo las reglas del backend; no hay longitudes máximas
 * definidas, así que no se inventan).
 * @returns {Partial<Record<keyof IncidentFormValues, string>>}
 */
export function validateIncidentValues(values) {
  const errors = {};
  if (values.title.trim() === '') errors.title = 'El título es obligatorio.';
  if (values.severity === '') errors.severity = 'Selecciona la gravedad.';
  else if (!INCIDENT_SEVERITIES.includes(values.severity)) errors.severity = 'Selecciona una gravedad de la lista.';
  return errors;
}

/**
 * Cuerpo de POST /api/incidents: title, severity, elementId y description
 * solo si tiene contenido. Nunca id, status, fechas ni técnico.
 */
export function buildCreatePayload(values, elementId) {
  const v = normalized(values);
  const payload = { title: v.title, severity: v.severity, elementId };
  if (v.description !== '') payload.description = v.description;
  return payload;
}

/**
 * Cuerpo de PATCH /api/incidents/:id: solo los campos editables que cambian
 * respecto a la versión editada. description vaciada → null (elimina la
 * propiedad). {} = sin cambios (el backend lo rechazaría: no se envía).
 */
export function buildUpdatePayload(incident, values) {
  const before = normalized(valuesFromIncident(incident));
  const after = normalized(values);
  const changes = {};
  for (const field of INCIDENT_EDITABLE_FIELDS) {
    if (after[field] === before[field]) continue;
    changes[field] = field === 'description' && after[field] === '' ? null : after[field];
  }
  return changes;
}

/** ¿Hay cambios reales (una vez normalizados)? */
export function hasIncidentChanges(initialValues, values) {
  const a = normalized(initialValues);
  const b = normalized(values);
  return INCIDENT_EDITABLE_FIELDS.some((field) => a[field] !== b[field]);
}

/* ---------- Estado del inventario <-> URL <-> GET /api/incidents */

/** Tamaños de página ofrecidos (todos dentro del máximo del backend). */
export const INCIDENT_PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

const POSITIVE_INTEGER = /^[1-9][0-9]*$/;

function readPositiveInteger(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !POSITIVE_INTEGER.test(value)) return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= max ? n : fallback;
}

const readEnum = (value, allowed) => (allowed.includes(value) ? value : null);

/**
 * URL → parámetros, con las MISMAS reglas que validateListIncidentsQuery:
 * un valor no admitido (o repetido) se descarta y se usa el predeterminado,
 * así nunca se envía un parámetro que el backend rechazaría con 400.
 */
export function readIncidentListState(searchParams) {
  const get = (key) => {
    const all = searchParams.getAll(key);
    return all.length === 1 ? all[0] : undefined;
  };
  const limit = readPositiveInteger(get('limit'), INCIDENT_LIST_DEFAULTS.limit, INCIDENT_LIST_MAX_LIMIT);
  let page = readPositiveInteger(get('page'), INCIDENT_LIST_DEFAULTS.page);
  if (!Number.isSafeInteger((page - 1) * limit)) page = INCIDENT_LIST_DEFAULTS.page;
  const sortBy = readEnum(get('sortBy'), INCIDENT_SORT_FIELDS) ?? INCIDENT_LIST_DEFAULTS.sortBy;
  const sortOrder = readEnum(get('sortOrder'), SORT_ORDERS) ?? INCIDENT_SORT_DEFAULT_ORDER[sortBy];
  const elementId = get('elementId');
  return {
    page,
    limit,
    status: readEnum(get('status'), INCIDENT_STATUSES),
    severity: readEnum(get('severity'), INCIDENT_SEVERITIES),
    elementId: elementId !== undefined && isUuid(elementId) ? elementId.toLowerCase() : null,
    search: normalizeSearch(get('search')),
    sortBy,
    sortOrder,
  };
}

/** Estado → URL, omitiendo los predeterminados. */
export function toIncidentSearchParams(state) {
  const params = new URLSearchParams();
  if (state.search) params.set('search', state.search);
  if (state.status) params.set('status', state.status);
  if (state.severity) params.set('severity', state.severity);
  if (state.elementId) params.set('elementId', state.elementId);
  if (state.sortBy !== INCIDENT_LIST_DEFAULTS.sortBy) params.set('sortBy', state.sortBy);
  if (state.sortOrder !== INCIDENT_SORT_DEFAULT_ORDER[state.sortBy]) params.set('sortOrder', state.sortOrder);
  if (state.limit !== INCIDENT_LIST_DEFAULTS.limit) params.set('limit', String(state.limit));
  if (state.page !== INCIDENT_LIST_DEFAULTS.page) params.set('page', String(state.page));
  return params;
}

/**
 * Aplica un cambio: cualquier cambio que no sea de página vuelve a la 1;
 * cambiar de campo de orden aplica su sentido predeterminado.
 */
export function updateIncidentListState(state, changes) {
  const next = { ...state, ...changes };
  if ('sortBy' in changes && !('sortOrder' in changes)) next.sortOrder = INCIDENT_SORT_DEFAULT_ORDER[next.sortBy];
  if (!('page' in changes)) next.page = 1;
  return next;
}

export const hasIncidentFilters = (state) => Boolean(state.search || state.status || state.severity || state.elementId);

/* ---------- Resultado de una operación para <Notice> */

/** Lectura posterior a una escritura sin respuesta: puede no reflejarla todavía. */
export const PROVISIONAL_DETAIL = 'Los datos mostrados se han vuelto a consultar, pero pueden no reflejar todavía esta operación si el backend sigue procesándola. Compruébalo de nuevo en unos instantes (Actualizar) antes de repetirla.';
export const REFRESHED_DETAIL = 'Se ha vuelto a consultar el estado actual del incidente.';

/**
 * Resultado de una operación fallida: ambigua (sin respuesta) → aviso de
 * resultado no confirmado, nunca de fallo; 404/409 → error con la indicación
 * de que se releyó el estado; resto → error con el mensaje público.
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

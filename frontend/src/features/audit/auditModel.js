import {
  AUDIT_ACTIONS, AUDIT_LIST_DEFAULTS, AUDIT_LIST_MAX_LIMIT, AUDIT_OUTCOMES, AUDIT_RESOURCE_TYPES,
} from '../../services/api/audit.js';
import { isUuid } from '../../utils/uuid.js';

/** Textos de la interfaz del registro de auditoría. */
export const ACTION_LABELS = Object.freeze({
  'element.created': 'Elemento registrado',
  'element.updated': 'Elemento editado',
  'element.deactivated': 'Elemento desactivado',
  'element.reactivated': 'Elemento reactivado',
  'dependency.created': 'Dependencia creada',
  'dependency.deleted': 'Dependencia eliminada',
  'connection.created': 'Conexión creada',
  'connection.deleted': 'Conexión eliminada',
  'incident.created': 'Incidente registrado',
  'incident.updated': 'Incidente editado',
  'incident.deleted': 'Incidente eliminado',
  'incident.started': 'Incidente iniciado',
  'incident.resolved': 'Incidente resuelto',
  'incident.closed': 'Incidente cerrado',
  'incident.assigned': 'Técnico asignado',
  'incident.reassigned': 'Técnico reasignado',
  'incident.unassigned': 'Técnico retirado',
  'technician.created': 'Técnico registrado',
  'technician.updated': 'Técnico editado',
  'technician.deactivated': 'Técnico desactivado',
  'technician.reactivated': 'Técnico reactivado',
  'user.created': 'Cuenta creada',
  'authz.denied': 'Intento denegado',
});

export const RESOURCE_TYPE_LABELS = Object.freeze({
  Element: 'Elemento',
  Dependency: 'Dependencia',
  Connection: 'Conexión',
  Incident: 'Incidente',
  Technician: 'Técnico',
  UserAccount: 'Cuenta',
});

export const OUTCOME_LABELS = Object.freeze({ success: 'Correcto', denied: 'Denegado' });

export const actionLabel = (action) => ACTION_LABELS[action] ?? action;
export const resourceTypeLabel = (type) => RESOURCE_TYPE_LABELS[type] ?? type;
export const outcomeLabel = (outcome) => OUTCOME_LABELS[outcome] ?? outcome;

/** Nombre del actor: displayName, «Sistema» para el script de cuentas o su id. */
export function actorLabel(actor) {
  if (actor.id === 'system') return 'Sistema (script de cuentas)';
  return actor.displayName ?? actor.id;
}

export const AUDIT_PAGE_SIZES = Object.freeze([20, 50, 100]);
const FILTERS = Object.freeze(['actorId', 'resourceType', 'resourceId', 'outcome', 'action', 'from', 'to']);
const POSITIVE_INTEGER = /^[1-9][0-9]*$/;

const isActorId = (value) => value === 'system' || isUuid(value);
export const isResourceId = (value) => isUuid(value)
  || (typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(isUuid));
const isInstant = (value) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)
  && !Number.isNaN(Date.parse(value));

const VALIDATORS = Object.freeze({
  actorId: isActorId,
  resourceType: (v) => AUDIT_RESOURCE_TYPES.includes(v),
  resourceId: isResourceId,
  outcome: (v) => AUDIT_OUTCOMES.includes(v),
  action: (v) => AUDIT_ACTIONS.includes(v),
  from: isInstant,
  to: isInstant,
});

/** URL -> estado. Un valor repetido o no admitido se descarta (el backend lo rechazaría con 400). */
export function readAuditListState(searchParams) {
  const get = (key) => {
    const all = searchParams.getAll(key);
    return all.length === 1 ? all[0] : undefined;
  };
  const int = (key, fallback, max = Number.MAX_SAFE_INTEGER) => {
    const v = get(key);
    if (!v || !POSITIVE_INTEGER.test(v) || Number(v) > max) return fallback;
    return Number(v);
  };
  const state = { page: int('page', AUDIT_LIST_DEFAULTS.page), limit: int('limit', AUDIT_LIST_DEFAULTS.limit, AUDIT_LIST_MAX_LIMIT) };
  for (const key of FILTERS) {
    const raw = get(key)?.trim();
    // Los identificadores se comparan en minúsculas, como los guarda el backend.
    const value = raw && (key === 'actorId' || key === 'resourceId') ? raw.toLowerCase() : raw;
    state[key] = value && VALIDATORS[key](value) ? value : null;
  }
  return state;
}

/** Estado -> URL, sin los valores predeterminados. */
export function toAuditSearchParams(state) {
  const params = new URLSearchParams();
  for (const key of FILTERS) if (state[key]) params.set(key, state[key]);
  if (state.limit !== AUDIT_LIST_DEFAULTS.limit) params.set('limit', String(state.limit));
  if (state.page !== AUDIT_LIST_DEFAULTS.page) params.set('page', String(state.page));
  return params;
}

/** Cambiar un filtro o el tamaño de página vuelve a la página 1. */
export function updateAuditListState(state, changes) {
  const next = { ...state, ...changes };
  if (!('page' in changes)) next.page = 1;
  return next;
}

export const hasAuditFilters = (state) => FILTERS.some((key) => Boolean(state[key]));

/**
 * Valor de <input type="datetime-local"> (hora local, sin zona) -> instante
 * ISO 8601 en UTC. Vacío -> null; no válido -> undefined.
 */
export function localInputToInstant(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Instante ISO -> valor de <input type="datetime-local"> en hora local. */
export function instantToLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Valores del formulario de filtros -> cambios del estado, o { errors } si
 * alguno no es válido (se indica antes de consultar al backend).
 */
export function filtersFromForm(form) {
  const errors = {};
  const actorId = form.actorId.trim();
  const resourceId = form.resourceId.trim();
  if (actorId && !isActorId(actorId.toLowerCase())) errors.actorId = 'Indique el identificador (UUID) de la cuenta o «system».';
  if (resourceId && !isResourceId(resourceId)) errors.resourceId = 'Indique un UUID o un par <UUID>:<UUID> (relaciones).';
  const from = localInputToInstant(form.from);
  const to = localInputToInstant(form.to);
  if (from === undefined) errors.from = 'Fecha no válida.';
  if (to === undefined) errors.to = 'Fecha no válida.';
  if (from && to && from > to) errors.to = 'La fecha final no puede ser anterior a la inicial.';
  if (Object.keys(errors).length > 0) return { errors };
  return {
    changes: {
      actorId: actorId ? actorId.toLowerCase() : null,
      resourceType: form.resourceType || null,
      resourceId: resourceId ? resourceId.toLowerCase() : null,
      outcome: form.outcome || null,
      action: form.action || null,
      from: from ?? null,
      to: to ?? null,
    },
  };
}

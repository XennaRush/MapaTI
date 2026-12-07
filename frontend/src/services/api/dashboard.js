import { unexpectedResponse } from './client.js';
import { ELEMENT_KINDS, INCIDENT_SEVERITIES, INCIDENT_STATUSES } from './contracts.js';

/**
 * GET /api/dashboard/summary (docs/arquitectura/api-dashboard.md): métricas
 * del panel operativo. Solo lectura, sin parámetros. Comprueba la forma de la
 * respuesta: una respuesta 2xx distinta de la documentada es un error, no
 * datos. Se conservan solo las propiedades del contrato.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isText = (value) => typeof value === 'string';
const isRef = (value) => value === null || (isObject(value) && isText(value.id) && isText(value.name));
const hasCounts = (value, keys) => isObject(value) && keys.every((k) => isCount(value[k]));

function isRecentIncident(value) {
  return isObject(value) && isText(value.id) && isText(value.title) && isText(value.status) && isText(value.severity)
    && (value.reportedAt === null || isText(value.reportedAt)) && isRef(value.element) && isRef(value.technician);
}

function isWorkloadEntry(value) {
  return isObject(value) && isText(value.id) && isText(value.name) && typeof value.active === 'boolean' && isCount(value.activeIncidents);
}

/** Forma documentada del resumen (catálogos completos en byKind, byStatus y bySeverity). */
export function isDashboardSummary(data) {
  if (!isObject(data) || !isText(data.generatedAt)) return false;
  const { elements, incidents, technicians } = data;
  return hasCounts(elements, ['total', 'active', 'inactive'])
    && Array.isArray(elements.byKind) && elements.byKind.length === ELEMENT_KINDS.length
    && elements.byKind.every((k, i) => isObject(k) && k.kind === ELEMENT_KINDS[i] && isCount(k.total))
    && hasCounts(incidents, ['total', 'active', 'unassignedActive'])
    && hasCounts(incidents.byStatus, INCIDENT_STATUSES) && hasCounts(incidents.bySeverity, INCIDENT_SEVERITIES)
    && Array.isArray(incidents.recent) && incidents.recent.every(isRecentIncident)
    && hasCounts(technicians, ['total', 'active', 'inactive', 'withActiveIncidents'])
    && Array.isArray(technicians.workload) && technicians.workload.every(isWorkloadEntry);
}

const ref = (value) => (value ? { id: value.id, name: value.name } : null);
const pickCounts = (value, keys) => Object.fromEntries(keys.map((k) => [k, value[k]]));

/** Solo las propiedades del contrato (descarta cualquier otra, p. ej. un email inesperado). */
function toSummary(data) {
  return {
    generatedAt: data.generatedAt,
    elements: {
      ...pickCounts(data.elements, ['total', 'active', 'inactive']),
      byKind: data.elements.byKind.map((k) => ({ kind: k.kind, total: k.total })),
    },
    incidents: {
      ...pickCounts(data.incidents, ['total', 'active', 'unassignedActive']),
      byStatus: pickCounts(data.incidents.byStatus, INCIDENT_STATUSES),
      bySeverity: pickCounts(data.incidents.bySeverity, INCIDENT_SEVERITIES),
      recent: data.incidents.recent.map((i) => ({
        id: i.id, title: i.title, status: i.status, severity: i.severity, reportedAt: i.reportedAt,
        element: ref(i.element), technician: ref(i.technician),
      })),
    },
    technicians: {
      ...pickCounts(data.technicians, ['total', 'active', 'inactive', 'withActiveIncidents']),
      workload: data.technicians.workload.map((t) => ({ id: t.id, name: t.name, active: t.active, activeIncidents: t.activeIncidents })),
    },
  };
}

/**
 * @returns {Promise<import('./contracts.js').DashboardSummary>}
 */
export async function getDashboardSummary(client, { signal } = {}) {
  const body = await client.request('/api/dashboard/summary', { signal });
  if (!isObject(body) || !isDashboardSummary(body.data)) throw unexpectedResponse();
  return toSummary(body.data);
}

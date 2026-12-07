/**
 * SOLO para pruebas: backend simulado de Incident y Technician.
 *
 * Usa la validación REAL del backend (backend/src/validation/*.js) y sus
 * mensajes y reglas de transición (services/incident.service.js): un cuerpo
 * o un parámetro que el backend rechazaría con 400 también se rechaza aquí,
 * con el mismo mensaje. Así las pruebas de la interfaz detectan desviaciones
 * del contrato. Las reglas de estado siguen api-incidentes.md (orden de
 * comprobaciones, 404/409). No interpreta Cypher ni accede a Neo4j.
 */
import { validateEmptyBody } from '../../../backend/src/validation/element.validation.js';
import {
  validateAssignTechnicianInput,
  validateCreateIncidentInput,
  validateIncidentId,
  validateListIncidentsQuery,
  validateUpdateIncidentInput,
} from '../../../backend/src/validation/incident.validation.js';
import { validateListTechniciansQuery } from '../../../backend/src/validation/technician.validation.js';
import { INCIDENT_MESSAGES as M, INCIDENT_TRANSITIONS, transitionConflictMessage } from '../../../backend/src/services/incident.service.js';
import { jsonResponse, listBody } from './utils.jsx';

const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const STATUS_RANK = { open: 1, in_progress: 2, resolved: 3, closed: 4 };
const ACTIVE = ['open', 'in_progress'];

/** Incidente almacenado de prueba (forma interna: elementId y technicianId). */
export function storedIncident(overrides = {}) {
  return {
    id: '9a1b2c3d-0000-4000-8000-000000000001',
    title: 'Caída del almacenamiento',
    severity: 'high',
    status: 'open',
    reportedAt: '2026-12-06T09:00:00.000000000Z',
    updatedAt: '2026-12-06T09:00:00.000000000Z',
    resolvedAt: null,
    elementId: null,
    technicianId: null,
    ...overrides,
  };
}

/** Técnico de prueba con la forma de la API (incluido el email que la interfaz debe descartar). */
export function technician(overrides = {}) {
  return { id: '7e000000-0000-4000-8000-000000000001', name: 'Ana Pérez', specialty: 'Almacenamiento', email: 'ana.perez@example.test', active: true, ...overrides };
}

/**
 * @param {object} options
 * @param {object[]} options.elements Elementos (referencia viva, p. ej. createElementsBackend().items).
 * @param {object[]} [options.incidents] storedIncident(...)
 * @param {object[]} [options.technicians] technician(...)
 */
export function createIncidentsBackend({ elements, incidents = [], technicians = [] }) {
  const items = incidents.map((i) => ({ ...i }));
  const techs = technicians.map((t) => ({ ...t }));
  let seq = 0;
  const stamp = () => `2026-12-06T13:00:${String(++seq % 60).padStart(2, '0')}.000000000Z`;
  const error = (status, message) => jsonResponse(status, { status: 'error', message });

  const toApi = (i) => {
    const e = elements.find((x) => x.id === i.elementId);
    const t = techs.find((x) => x.id === i.technicianId);
    const out = { id: i.id, title: i.title };
    if (i.description !== undefined) out.description = i.description;
    return {
      ...out,
      severity: i.severity,
      status: i.status,
      reportedAt: i.reportedAt,
      updatedAt: i.updatedAt,
      resolvedAt: i.resolvedAt,
      element: e ? { id: e.id, name: e.name, kind: e.kind, status: e.status } : null,
      technician: t ? { id: t.id, name: t.name, active: t.active } : null,
    };
  };

  const compare = (sortBy) => {
    const key = {
      reportedAt: (i) => i.reportedAt,
      updatedAt: (i) => i.updatedAt,
      title: (i) => i.title.toLowerCase(),
      severity: (i) => SEVERITY_RANK[i.severity],
      status: (i) => STATUS_RANK[i.status],
    }[sortBy];
    return (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  };

  function list(url) {
    const q = validateListIncidentsQuery(Object.fromEntries(url.searchParams));
    const found = items.filter((i) => (!q.status || i.status === q.status)
      && (!q.severity || i.severity === q.severity)
      && (!q.elementId || i.elementId === q.elementId)
      && (!q.search || i.title.toLowerCase().includes(q.search.toLowerCase())));
    const cmp = compare(q.sortBy);
    const sorted = [...found].sort((a, b) => (q.sortOrder === 'asc' ? cmp(a, b) : cmp(b, a)) || (a.id < b.id ? -1 : 1));
    return jsonResponse(200, listBody(sorted.slice(q.skip, q.skip + q.limit).map(toApi), { page: q.page, limit: q.limit, total: found.length }));
  }

  function listTechnicians(url) {
    const q = validateListTechniciansQuery(Object.fromEntries(url.searchParams));
    const found = techs
      .filter((t) => (q.active === null || t.active === q.active) && (!q.search || t.name.toLowerCase().includes(q.search.toLowerCase())))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
    return jsonResponse(200, listBody(found.slice(q.skip, q.skip + q.limit), { page: q.page, limit: q.limit, total: found.length }));
  }

  function handle(url, init) {
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'incidents', id?, action?]
    if (parts[1] === 'technicians' && parts.length === 2 && method === 'GET') return listTechnicians(url);
    if (parts[1] !== 'incidents') return error(404, 'Recurso no encontrado.');
    const [, , rawId, action] = parts;

    if (!rawId && method === 'GET') return list(url);
    if (!rawId && method === 'POST') {
      const data = validateCreateIncidentInput(body);
      if (!elements.some((e) => e.id === data.elementId)) return error(404, M.ELEMENT_NOT_FOUND);
      const t = stamp();
      const created = {
        id: `9a1b2c3d-0000-4000-8000-${String(100 + ++seq).padStart(12, '0')}`,
        title: data.title,
        ...data.optional,
        severity: data.severity,
        status: 'open',
        reportedAt: t,
        updatedAt: t,
        resolvedAt: null,
        elementId: data.elementId,
        technicianId: null,
      };
      items.unshift(created);
      return jsonResponse(201, { status: 'ok', data: toApi(created) });
    }

    const id = validateIncidentId(rawId);
    const target = items.find((i) => i.id === id);
    if (!action && method === 'GET') return target ? jsonResponse(200, { status: 'ok', data: toApi(target) }) : error(404, M.NOT_FOUND);

    if (!action && method === 'PATCH') {
      const changes = validateUpdateIncidentInput(body);
      if (!target) return error(404, M.NOT_FOUND);
      if (!ACTIVE.includes(target.status)) return error(409, M.NOT_EDITABLE);
      for (const [k, v] of Object.entries(changes)) {
        if (v === null) delete target[k];
        else target[k] = v;
      }
      target.updatedAt = stamp();
      return jsonResponse(200, { status: 'ok', data: toApi(target) });
    }

    if (method === 'POST' && INCIDENT_TRANSITIONS[action] && parts.length === 4) {
      validateEmptyBody(body);
      if (!target) return error(404, M.NOT_FOUND);
      const rule = INCIDENT_TRANSITIONS[action];
      if (target.status !== rule.from) return error(409, transitionConflictMessage(action, target.status));
      target.status = rule.to;
      target.updatedAt = stamp();
      if (rule.to === 'resolved') target.resolvedAt = target.updatedAt;
      return jsonResponse(200, { status: 'ok', data: toApi(target) });
    }

    if (action === 'technician' && method === 'PUT') {
      const { technicianId } = validateAssignTechnicianInput(body);
      if (!target) return error(404, M.NOT_FOUND);
      if (!ACTIVE.includes(target.status)) return error(409, M.ASSIGNMENT_NOT_ALLOWED);
      const t = techs.find((x) => x.id === technicianId);
      if (!t) return error(404, M.TECHNICIAN_NOT_FOUND);
      if (t.active !== true) return error(409, M.TECHNICIAN_INACTIVE);
      if (target.technicianId === technicianId) return error(409, M.ALREADY_ASSIGNED);
      target.technicianId = technicianId;
      target.updatedAt = stamp();
      return jsonResponse(200, { status: 'ok', data: toApi(target) });
    }

    if (action === 'technician' && method === 'DELETE') {
      validateEmptyBody(body);
      if (!target) return error(404, M.NOT_FOUND);
      if (!ACTIVE.includes(target.status)) return error(409, M.ASSIGNMENT_NOT_ALLOWED);
      if (!target.technicianId) return error(404, M.NOT_ASSIGNED);
      target.technicianId = null;
      target.updatedAt = stamp();
      return jsonResponse(200, { status: 'ok', data: toApi(target) });
    }

    if (!action && method === 'DELETE') {
      validateEmptyBody(body);
      if (!target) return error(404, M.NOT_FOUND);
      if (target.status !== 'open') return error(409, M.DELETE_NOT_ALLOWED);
      items.splice(items.indexOf(target), 1);
      return new Response(null, { status: 204 });
    }
    return error(404, 'Recurso no encontrado.');
  }

  /** Errores de validación del backend → su 400 con el mismo mensaje. */
  const handler = (url, init = {}) => {
    try {
      return handle(url, init);
    } catch (e) {
      if (typeof e?.status === 'number') return error(e.status, e.message);
      throw e;
    }
  };

  return { items, techs, handler };
}

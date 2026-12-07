import { describe, expect, it } from 'vitest';

// Fuente de verdad: la validación y las constantes del backend (solo se leen en esta prueba).
import * as incidentValidation from '../../../../backend/src/validation/incident.validation.js';
import * as technicianValidation from '../../../../backend/src/validation/technician.validation.js';
import { INCIDENT_TRANSITIONS } from '../../../../backend/src/services/incident.service.js';
import { BASE_URL, createFetchMock, deferred, jsonResponse, listBody } from '../../test/utils.jsx';
import { createApiClient } from './client.js';
import * as contracts from './contracts.js';
import {
  assignTechnician,
  createIncident,
  deleteIncident,
  getIncident,
  INCIDENT_TRANSITION_ACTIONS,
  listIncidents,
  transitionIncident,
  unassignTechnician,
  updateIncident,
} from './incidents.js';
import { listTechnicians } from './technicians.js';

const ID = '9a1b2c3d-0000-4000-8000-000000000001';
const EL = '11111111-1111-4111-8111-111111111111';
const TECH = '7e000000-0000-4000-8000-000000000001';

/** Incidente con la representación documentada en api-incidentes.md. */
const apiIncident = (overrides = {}) => ({
  id: ID,
  title: 'Caída del almacenamiento',
  description: 'Sin acceso al volumen principal',
  severity: 'high',
  status: 'open',
  reportedAt: '2026-12-06T09:00:00.000000000Z',
  updatedAt: '2026-12-06T09:00:00.000000000Z',
  resolvedAt: null,
  element: { id: EL, name: 'NAS-01', kind: 'storage', status: 'active' },
  technician: null,
  ...overrides,
});
const ok = (data, status = 200) => jsonResponse(status, { status: 'ok', data });

function clientWith(routes) {
  const fetchMock = createFetchMock(routes);
  return { client: createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock }), fetchMock };
}

describe('contratos de Incident y Technician frente al backend', () => {
  it('catálogos, campos editables, orden, predeterminados y límites coinciden', () => {
    expect(contracts.INCIDENT_SEVERITIES).toEqual(incidentValidation.INCIDENT_SEVERITIES);
    expect(contracts.INCIDENT_STATUSES).toEqual(incidentValidation.INCIDENT_STATUSES);
    expect(contracts.INCIDENT_EDITABLE_FIELDS).toEqual(incidentValidation.INCIDENT_EDITABLE_FIELDS);
    expect(contracts.INCIDENT_SORT_DEFAULT_ORDER).toEqual(incidentValidation.INCIDENT_SORT_DEFAULT_ORDER);
    expect(contracts.INCIDENT_SORT_FIELDS).toEqual(incidentValidation.INCIDENT_SORT_FIELDS);
    expect(contracts.INCIDENT_LIST_DEFAULTS).toEqual(incidentValidation.INCIDENT_LIST_DEFAULTS);
    expect(contracts.INCIDENT_LIST_MAX_LIMIT).toBe(incidentValidation.INCIDENT_LIST_MAX_LIMIT);
    expect(contracts.INCIDENT_SEARCH_MAX_LENGTH).toBe(incidentValidation.INCIDENT_SEARCH_MAX_LENGTH);
    expect(contracts.TECHNICIAN_LIST_MAX_LIMIT).toBe(technicianValidation.TECHNICIAN_LIST_MAX_LIMIT);
    expect(contracts.TECHNICIAN_SEARCH_MAX_LENGTH).toBe(technicianValidation.TECHNICIAN_SEARCH_MAX_LENGTH);
  });

  it('las transiciones del frontend son exactamente las del backend', () => {
    expect([...INCIDENT_TRANSITION_ACTIONS].sort()).toEqual(Object.keys(INCIDENT_TRANSITIONS).sort());
  });
});

describe('GET /api/incidents', () => {
  it('envía los filtros, el orden y la paginación; devuelve los incidentes con elemento y técnico', async () => {
    const item = apiIncident({ technician: { id: TECH, name: 'Ana Pérez', active: false } });
    const { client, fetchMock } = clientWith({ '/api/incidents': () => jsonResponse(200, listBody([item], { page: 2, limit: 10, total: 11 })) });
    const result = await listIncidents(client, { page: 2, limit: 10, status: 'open', severity: 'high', elementId: EL, search: 'caída', sortBy: 'severity', sortOrder: 'desc' });
    expect(result.items).toEqual([item]);
    expect(result.pagination).toMatchObject({ page: 2, limit: 10, total: 11, totalPages: 2 });
    const [request] = fetchMock.requests();
    expect(Object.fromEntries(request.url.searchParams)).toEqual({
      page: '2', limit: '10', status: 'open', severity: 'high', elementId: EL, search: 'caída', sortBy: 'severity', sortOrder: 'desc',
    });
    // Lo que se envía es aceptado por la validación real.
    expect(() => incidentValidation.validateListIncidentsQuery(Object.fromEntries(request.url.searchParams))).not.toThrow();
  });

  it('omite los filtros vacíos', async () => {
    const { client, fetchMock } = clientWith({ '/api/incidents': () => jsonResponse(200, listBody([])) });
    await listIncidents(client, { page: 1, limit: 20, status: null, severity: null, elementId: null, search: null, sortBy: 'reportedAt', sortOrder: 'desc' });
    expect(fetchMock.requests()[0].url.search).toBe('?page=1&limit=20&sortBy=reportedAt&sortOrder=desc');
  });

  it('elemento null (relación dañada) se admite; un incidente mal formado invalida la respuesta', async () => {
    const { client } = clientWith({ '/api/incidents': () => jsonResponse(200, listBody([apiIncident({ element: null })])) });
    await expect(listIncidents(client, { page: 1, limit: 20 })).resolves.toMatchObject({ items: [{ element: null }] });
    for (const bad of [{ resolvedAt: undefined }, { technician: { id: TECH, name: 'X' } }, { element: { id: EL } }, { title: 3 }]) {
      const { client: c } = clientWith({ '/api/incidents': () => jsonResponse(200, listBody([apiIncident(bad)])) });
      await expect(listIncidents(c, { page: 1, limit: 20 })).rejects.toMatchObject({ kind: 'parse' });
    }
    const { client: noPagination } = clientWith({ '/api/incidents': () => jsonResponse(200, { status: 'ok', data: [] }) });
    await expect(listIncidents(noPagination, { page: 1, limit: 20 })).rejects.toMatchObject({ kind: 'parse' });
  });

  it('400 con el mensaje público del backend', async () => {
    const { client } = clientWith({ '/api/incidents': () => jsonResponse(400, { status: 'error', message: 'Parámetros de consulta no válidos: page debe ser un entero positivo.' }) });
    await expect(listIncidents(client, { page: 1, limit: 20 })).rejects.toMatchObject({ status: 400, message: 'Parámetros de consulta no válidos: page debe ser un entero positivo.' });
  });

  it('cancelación: la señal aborta la petición y se propaga como cancelación, no como error de red', async () => {
    const gate = deferred();
    const { client } = clientWith({
      '/api/incidents': (_url, init) => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        gate.promise.then(resolve);
      }),
    });
    const controller = new AbortController();
    const pending = listIncidents(client, { page: 1, limit: 20 }, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('GET /api/incidents/:id', () => {
  it('devuelve solo las propiedades del contrato', async () => {
    const { client } = clientWith({ [`/api/incidents/${ID}`]: () => ok({ ...apiIncident(), extra: 'x', technician: { id: TECH, name: 'Ana', active: true, email: 'a@b.test' } }) });
    const incident = await getIncident(client, ID);
    expect(incident).not.toHaveProperty('extra');
    expect(incident.technician).toEqual({ id: TECH, name: 'Ana', active: true });
  });

  it('description ausente se mantiene ausente', async () => {
    const { description, ...withoutDescription } = apiIncident();
    expect(description).toBeDefined();
    const { client } = clientWith({ [`/api/incidents/${ID}`]: () => ok(withoutDescription) });
    expect(await getIncident(client, ID)).not.toHaveProperty('description');
  });

  it.each([
    [404, { status: 'error', message: 'Incidente no encontrado.' }, 'Incidente no encontrado.'],
    [500, { status: 'error', message: 'Detalle interno de Neo4j' }, 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.'],
  ])('%i: mensaje público (nunca un detalle interno)', async (status, body, message) => {
    const { client } = clientWith({ [`/api/incidents/${ID}`]: () => jsonResponse(status, body) });
    await expect(getIncident(client, ID)).rejects.toMatchObject({ status, message });
  });
});

describe('escrituras', () => {
  it('POST /api/incidents: cuerpo aceptado por la validación real y 201 con el incidente', async () => {
    const input = { title: 'Caída', severity: 'critical', elementId: EL, description: 'Detalle' };
    const { client, fetchMock } = clientWith({ 'POST /api/incidents': () => ok(apiIncident({ title: 'Caída', severity: 'critical' }), 201) });
    await expect(createIncident(client, input)).resolves.toMatchObject({ title: 'Caída', status: 'open' });
    const [request] = fetchMock.requests();
    expect(request.method).toBe('POST');
    expect(request.body).toEqual(input);
    expect(() => incidentValidation.validateCreateIncidentInput(request.body)).not.toThrow();
  });

  it('PATCH /api/incidents/:id envía solo los cambios', async () => {
    const { client, fetchMock } = clientWith({ [`PATCH /api/incidents/${ID}`]: () => ok(apiIncident({ description: undefined })) });
    await updateIncident(client, ID, { description: null });
    expect(fetchMock.requests()[0].body).toEqual({ description: null });
    expect(incidentValidation.validateUpdateIncidentInput({ description: null })).toEqual({ description: null });
  });

  it.each(INCIDENT_TRANSITION_ACTIONS)('POST /api/incidents/:id/%s sin cuerpo', async (action) => {
    const { client, fetchMock } = clientWith({ [`POST /api/incidents/${ID}/${action}`]: () => ok(apiIncident({ status: INCIDENT_TRANSITIONS[action].to })) });
    await expect(transitionIncident(client, ID, action)).resolves.toMatchObject({ status: INCIDENT_TRANSITIONS[action].to });
    const [request] = fetchMock.requests();
    expect(request.method).toBe('POST');
    expect(request.body).toBeUndefined();
  });

  it('transición desconocida: error de programación, sin petición', async () => {
    const { client, fetchMock } = clientWith({});
    await expect(transitionIncident(client, ID, 'reopen')).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('DELETE /api/incidents/:id → 204 sin cuerpo', async () => {
    const { client, fetchMock } = clientWith({ [`DELETE /api/incidents/${ID}`]: () => new Response(null, { status: 204 }) });
    await expect(deleteIncident(client, ID)).resolves.toBeNull();
    expect(fetchMock.requests()[0]).toMatchObject({ method: 'DELETE', body: undefined });
  });

  it('PUT /api/incidents/:id/technician { technicianId } y DELETE sin cuerpo', async () => {
    const { client, fetchMock } = clientWith({
      [`PUT /api/incidents/${ID}/technician`]: () => ok(apiIncident({ technician: { id: TECH, name: 'Ana Pérez', active: true } })),
      [`DELETE /api/incidents/${ID}/technician`]: () => ok(apiIncident()),
    });
    await expect(assignTechnician(client, ID, TECH)).resolves.toMatchObject({ technician: { id: TECH } });
    await expect(unassignTechnician(client, ID)).resolves.toMatchObject({ technician: null });
    const [put, del] = fetchMock.requests();
    expect(put).toMatchObject({ method: 'PUT', body: { technicianId: TECH } });
    expect(incidentValidation.validateAssignTechnicianInput(put.body)).toEqual({ technicianId: TECH });
    expect(del).toMatchObject({ method: 'DELETE', body: undefined });
  });

  it.each([
    [400, 'Datos del incidente no válidos: title es obligatorio.'],
    [404, 'El elemento no existe.'],
    [409, 'Solo se pueden editar incidentes en estado open o in_progress.'],
    [413, 'El cuerpo de la solicitud es demasiado grande.'],
    [503, 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.'],
  ])('%i: el mensaje público del backend', async (status, message) => {
    const { client } = clientWith({ 'POST /api/incidents': () => jsonResponse(status, { status: 'error', message }) });
    await expect(createIncident(client, { title: 'x', severity: 'low', elementId: EL })).rejects.toMatchObject({ status, message, ambiguous: false });
  });

  it('500: mensaje propio, sin detalles internos', async () => {
    const { client } = clientWith({ [`POST /api/incidents/${ID}/start`]: () => jsonResponse(500, { status: 'error', message: 'Neo.ClientError…' }) });
    await expect(transitionIncident(client, ID, 'start')).rejects.toMatchObject({
      status: 500, message: 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.', ambiguous: false,
    });
  });

  it('sin respuesta (red): escritura ambigua, nunca un fallo confirmado', async () => {
    const { client } = clientWith({ [`PUT /api/incidents/${ID}/technician`]: () => { throw new TypeError('Failed to fetch'); } });
    await expect(assignTechnician(client, ID, TECH)).rejects.toMatchObject({ kind: 'network', ambiguous: true });
  });

  it('respuesta 2xx con otra forma: error de respuesta inesperada', async () => {
    const { client } = clientWith({ 'POST /api/incidents': () => ok({ id: ID }, 201) });
    await expect(createIncident(client, { title: 'x', severity: 'low', elementId: EL })).rejects.toMatchObject({ kind: 'parse' });
  });
});

describe('GET /api/technicians (selector de asignación)', () => {
  it('solo activos, búsqueda por nombre, orden por nombre; descarta el email', async () => {
    const tech = { id: TECH, name: 'Ana Pérez', specialty: 'Almacenamiento', email: 'ana@example.test', active: true };
    const { client, fetchMock } = clientWith({ '/api/technicians': () => jsonResponse(200, listBody([tech, { id: 'x', name: 'Sin especialidad', active: true }])) });
    const result = await listTechnicians(client, { page: 1, limit: 10, active: true, search: 'ana' });
    expect(result.items).toEqual([{ id: TECH, name: 'Ana Pérez', specialty: 'Almacenamiento', active: true }, { id: 'x', name: 'Sin especialidad', active: true }]);
    expect(JSON.stringify(result)).not.toContain('@');
    const params = Object.fromEntries(fetchMock.requests()[0].url.searchParams);
    expect(params).toEqual({ page: '1', limit: '10', active: 'true', search: 'ana', sortBy: 'name', sortOrder: 'asc' });
    expect(technicianValidation.validateListTechniciansQuery(params)).toMatchObject({ active: true, search: 'ana' });
  });

  it('respuesta mal formada: error', async () => {
    const { client } = clientWith({ '/api/technicians': () => jsonResponse(200, listBody([{ id: TECH, name: 'Ana' }])) });
    await expect(listTechnicians(client, { page: 1, limit: 10, active: true })).rejects.toMatchObject({ kind: 'parse' });
  });
});

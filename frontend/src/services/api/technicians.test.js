import { describe, expect, it } from 'vitest';

// Fuente de verdad: la validación, las constantes y los mensajes del backend (solo se leen en esta prueba).
import * as technicianValidation from '../../../../backend/src/validation/technician.validation.js';
import { TECHNICIAN_MESSAGES } from '../../../../backend/src/services/technician.service.js';
import { BASE_URL, createFetchMock, jsonResponse, listBody } from '../../test/utils.jsx';
import { createApiClient } from './client.js';
import * as contracts from './contracts.js';
import {
  changeTechnicianActive,
  createTechnician,
  getTechnician,
  isTechnician,
  listTechnicians,
  updateTechnician,
} from './technicians.js';

const ID = '7e000000-0000-4000-8000-000000000001';
const ANA = { id: ID, name: 'Ana Pérez', specialty: 'Redes', email: 'ana@example.test', active: true };
const ok = (data, status = 200) => jsonResponse(status, { status: 'ok', data });
const GENERIC_500 = 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.';

function clientWith(routes) {
  const fetchMock = createFetchMock(routes);
  return { client: createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock }), fetchMock };
}

describe('contrato de Technician frente al backend', () => {
  it('predeterminados, orden, campos editables y límites coinciden', () => {
    expect(contracts.TECHNICIAN_LIST_DEFAULTS).toEqual(technicianValidation.TECHNICIAN_LIST_DEFAULTS);
    expect(contracts.TECHNICIAN_SORT_DEFAULT_ORDER).toEqual(technicianValidation.TECHNICIAN_SORT_DEFAULT_ORDER);
    expect(contracts.TECHNICIAN_LIST_MAX_LIMIT).toBe(technicianValidation.TECHNICIAN_LIST_MAX_LIMIT);
    expect(contracts.TECHNICIAN_SEARCH_MAX_LENGTH).toBe(technicianValidation.TECHNICIAN_SEARCH_MAX_LENGTH);
    expect(contracts.TECHNICIAN_EDITABLE_FIELDS).toEqual(technicianValidation.TECHNICIAN_EDITABLE_FIELDS);
    expect(contracts.TECHNICIAN_EDITABLE_FIELDS).toEqual(technicianValidation.TECHNICIAN_CREATE_FIELDS);
    expect(contracts.TECHNICIAN_EMAIL_MAX_LENGTH).toBe(technicianValidation.EMAIL_MAX_LENGTH);
  });

  it('forma de un técnico: opcionales ausentes admitidos; tipos estrictos', () => {
    expect(isTechnician(ANA)).toBe(true);
    expect(isTechnician({ id: ID, name: 'Beto', active: false })).toBe(true);
    for (const bad of [{ ...ANA, active: 'true' }, { ...ANA, email: null }, { ...ANA, specialty: 3 }, { id: '', name: 'x', active: true }, null, []]) {
      expect(isTechnician(bad)).toBe(false);
    }
  });
});

describe('GET /api/technicians', () => {
  it('parámetros aceptados por el backend; conserva el email (administración) y descarta propiedades ajenas', async () => {
    const { client, fetchMock } = clientWith({ '/api/technicians': () => jsonResponse(200, listBody([{ ...ANA, extra: 1 }, { id: 'x', name: 'Beto', active: false }])) });
    const result = await listTechnicians(client, { page: 2, limit: 50, active: false, search: 'ana', sortOrder: 'desc' });
    expect(result.items).toEqual([ANA, { id: 'x', name: 'Beto', active: false }]);
    const params = Object.fromEntries(fetchMock.requests()[0].url.searchParams);
    expect(params).toEqual({ page: '2', limit: '50', active: 'false', search: 'ana', sortBy: 'name', sortOrder: 'desc' });
    expect(technicianValidation.validateListTechniciansQuery(params)).toMatchObject({ page: 2, limit: 50, active: false, search: 'ana', sortOrder: 'desc' });
  });

  it('sin filtros: ni active ni search; orden ascendente por nombre', async () => {
    const { client, fetchMock } = clientWith({ '/api/technicians': () => jsonResponse(200, listBody([])) });
    await listTechnicians(client, { page: 1, limit: 20, active: null, search: null });
    const params = Object.fromEntries(fetchMock.requests()[0].url.searchParams);
    expect(params).toEqual({ page: '1', limit: '20', sortBy: 'name', sortOrder: 'asc' });
    expect(() => technicianValidation.validateListTechniciansQuery(params)).not.toThrow();
  });

  it('respuesta mal formada: error de respuesta inesperada', async () => {
    const { client } = clientWith({ '/api/technicians': () => jsonResponse(200, listBody([{ id: ID, name: 'Ana' }])) });
    await expect(listTechnicians(client, { page: 1, limit: 10 })).rejects.toMatchObject({ kind: 'parse' });
  });
});

describe('detalle y escrituras', () => {
  it('GET /:id: solo propiedades del contrato; 404 con el mensaje del backend', async () => {
    const { client } = clientWith({
      [`/api/technicians/${ID}`]: () => ok({ ...ANA, createdAt: 'x' }),
      '/api/technicians/7e000000-0000-4000-8000-0000000000ff': () => jsonResponse(404, { status: 'error', message: TECHNICIAN_MESSAGES.NOT_FOUND }),
    });
    expect(await getTechnician(client, ID)).toEqual(ANA);
    await expect(getTechnician(client, '7e000000-0000-4000-8000-0000000000ff')).rejects.toMatchObject({ status: 404, message: 'Técnico no encontrado.' });
  });

  it('POST: cuerpo aceptado por el backend; 201 con el técnico', async () => {
    const { client, fetchMock } = clientWith({ 'POST /api/technicians': () => ok(ANA, 201) });
    const body = { name: 'Ana Pérez', specialty: 'Redes', email: 'ana@example.test' };
    expect(await createTechnician(client, body)).toEqual(ANA);
    const [post] = fetchMock.requests();
    expect(post).toMatchObject({ method: 'POST', body });
    expect(technicianValidation.validateCreateTechnicianInput(post.body)).toEqual({ name: 'Ana Pérez', optional: { specialty: 'Redes', email: 'ana@example.test' } });
  });

  it('PATCH: solo los cambios; null elimina; cuerpo aceptado por el backend', async () => {
    const { client, fetchMock } = clientWith({ [`PATCH /api/technicians/${ID}`]: () => ok({ id: ID, name: 'Ana', active: false }) });
    expect(await updateTechnician(client, ID, { name: 'Ana', specialty: null, email: null })).toEqual({ id: ID, name: 'Ana', active: false });
    const [patch] = fetchMock.requests();
    expect(patch).toMatchObject({ method: 'PATCH', body: { name: 'Ana', specialty: null, email: null } });
    expect(technicianValidation.validateUpdateTechnicianInput(patch.body)).toEqual({ name: 'Ana', specialty: null, email: null });
  });

  it('desactivar y reactivar: POST sin cuerpo ni Content-Type; acción desconocida: TypeError sin petición', async () => {
    const { client, fetchMock } = clientWith({
      [`POST /api/technicians/${ID}/deactivate`]: () => ok({ ...ANA, active: false }),
      [`POST /api/technicians/${ID}/reactivate`]: () => ok(ANA),
    });
    expect((await changeTechnicianActive(client, ID, 'deactivate')).active).toBe(false);
    expect((await changeTechnicianActive(client, ID, 'reactivate')).active).toBe(true);
    for (const r of fetchMock.requests()) {
      expect(r.body).toBeUndefined();
      expect(r.headers['Content-Type']).toBeUndefined();
    }
    await expect(changeTechnicianActive(client, ID, 'delete')).rejects.toThrow(TypeError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [400, 'Datos del técnico no válidos: name no puede estar vacío.'],
    [404, TECHNICIAN_MESSAGES.NOT_FOUND],
    [409, TECHNICIAN_MESSAGES.EMAIL_IN_USE],
    [413, 'El cuerpo de la solicitud es demasiado grande.'],
    [503, 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.'],
  ])('%i: mensaje del backend, no ambiguo', async (status, message) => {
    const { client } = clientWith({ [`PATCH /api/technicians/${ID}`]: () => jsonResponse(status, { status: 'error', message }) });
    await expect(updateTechnician(client, ID, { name: 'x' })).rejects.toMatchObject({ status, message, ambiguous: false });
  });

  it('500: mensaje propio, sin detalles internos', async () => {
    const { client } = clientWith({ 'POST /api/technicians': () => jsonResponse(500, { status: 'error', message: 'Neo.ClientError… email' }) });
    await expect(createTechnician(client, { name: 'x' })).rejects.toMatchObject({ status: 500, message: GENERIC_500 });
  });

  it('sin respuesta en una escritura: ambigua (no se reintenta aquí)', async () => {
    const { client, fetchMock } = clientWith({ 'POST /api/technicians': () => { throw new TypeError('Failed to fetch'); } });
    await expect(createTechnician(client, { name: 'x' })).rejects.toMatchObject({ kind: 'network', ambiguous: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('2xx con otra forma: error de respuesta inesperada', async () => {
    const { client } = clientWith({ [`PATCH /api/technicians/${ID}`]: () => ok({ id: ID }) });
    await expect(updateTechnician(client, ID, { name: 'x' })).rejects.toMatchObject({ kind: 'parse' });
  });
});

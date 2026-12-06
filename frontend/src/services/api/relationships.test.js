import { describe, expect, it } from 'vitest';

// Autoridad: la validación real del backend (solo se lee en esta prueba).
import { validateCreateConnectionInput, validateCreateDependencyInput } from '../../../../backend/src/validation/relationship.validation.js';
import { BASE_URL, createFetchMock, jsonResponse } from '../../test/utils.jsx';
import { createApiClient } from './client.js';
import {
  createConnection,
  createDependency,
  deleteConnection,
  deleteDependency,
  listConnections,
  listDependencies,
} from './relationships.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const neighbor = (id, name, status = 'active') => ({ name, id, kind: 'server', status });

function clientWith(routes) {
  const fetchMock = createFetchMock(routes);
  return { client: createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock }), fetchMock };
}

describe('relaciones: listados', () => {
  it('GET dependencies devuelve dependsOn y dependents tal como llegan, incluidos los inactivos', async () => {
    const data = { elementId: A, dependsOn: [neighbor(B, 'DB')], dependents: [neighbor('33333333-3333-4333-8333-333333333333', 'Portal', 'inactive')] };
    const { client, fetchMock } = clientWith({ [`/api/elements/${A}/dependencies`]: () => jsonResponse(200, { status: 'ok', data }) });
    await expect(listDependencies(client, A)).resolves.toEqual(data);
    expect(fetchMock.requests()[0]).toMatchObject({ method: 'GET' });
  });

  it('GET connections devuelve los vecinos sin dirección', async () => {
    const data = { elementId: A, connections: [neighbor(B, 'SW')] };
    const { client } = clientWith({ [`/api/elements/${A}/connections`]: () => jsonResponse(200, { status: 'ok', data }) });
    await expect(listConnections(client, A)).resolves.toEqual(data);
  });

  it('una respuesta con otra forma es un error, no datos inventados', async () => {
    const { client } = clientWith({
      [`/api/elements/${A}/dependencies`]: () => jsonResponse(200, { status: 'ok', data: { elementId: A, dependsOn: [{ id: B }], dependents: [] } }),
      [`/api/elements/${A}/connections`]: () => jsonResponse(200, { status: 'ok', data: { elementId: A } }),
    });
    await expect(listDependencies(client, A)).rejects.toMatchObject({ kind: 'parse' });
    await expect(listConnections(client, A)).rejects.toMatchObject({ kind: 'parse' });
  });

  it('404 conserva el mensaje del backend', async () => {
    const { client } = clientWith({ [`/api/elements/${A}/connections`]: () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' }) });
    await expect(listConnections(client, A)).rejects.toMatchObject({ status: 404, message: 'Elemento no encontrado.' });
  });
});

describe('relaciones: escrituras', () => {
  it('POST dependencies: :id es el dependiente y el cuerpo solo lleva requiredId', async () => {
    const { client, fetchMock } = clientWith({
      [`POST /api/elements/${A}/dependencies`]: () => jsonResponse(201, { status: 'ok', data: { dependentId: A, requiredId: B } }),
    });
    await expect(createDependency(client, { dependentId: A, requiredId: B })).resolves.toEqual({ dependentId: A, requiredId: B });
    expect(fetchMock.requests()[0].body).toEqual({ requiredId: B });
  });

  it('POST connections: el cuerpo solo lleva elementId (el otro elemento)', async () => {
    const { client, fetchMock } = clientWith({
      [`POST /api/elements/${A}/connections`]: () => jsonResponse(201, { status: 'ok', data: { elementId: A, connectedElementId: B } }),
    });
    await expect(createConnection(client, { elementId: A, otherId: B })).resolves.toEqual({ elementId: A, connectedElementId: B });
    expect(fetchMock.requests()[0].body).toEqual({ elementId: B });
  });

  it('DELETE sin cuerpo y 204 sin contenido', async () => {
    const { client, fetchMock } = clientWith({
      [`DELETE /api/elements/${A}/dependencies/${B}`]: () => new Response(null, { status: 204 }),
      [`DELETE /api/elements/${A}/connections/${B}`]: () => new Response(null, { status: 204 }),
    });
    await expect(deleteDependency(client, { dependentId: A, requiredId: B })).resolves.toBeUndefined();
    await expect(deleteConnection(client, { elementId: A, otherId: B })).resolves.toBeUndefined();
    for (const r of fetchMock.requests()) {
      expect(r.method).toBe('DELETE');
      expect(r.body).toBeUndefined();
      expect(r.headers['Content-Type']).toBeUndefined();
    }
  });

  it('409 conserva el mensaje público (ciclo)', async () => {
    const message = 'No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON).';
    const { client } = clientWith({ [`POST /api/elements/${A}/dependencies`]: () => jsonResponse(409, { status: 'error', message }) });
    await expect(createDependency(client, { dependentId: A, requiredId: B })).rejects.toMatchObject({ status: 409, message });
  });

  it('sin respuesta: error ambiguo, una sola petición (sin reintento)', async () => {
    const { client, fetchMock } = clientWith({ [`DELETE /api/elements/${A}/connections/${B}`]: () => { throw new TypeError('Failed to fetch'); } });
    await expect(deleteConnection(client, { elementId: A, otherId: B })).rejects.toMatchObject({ ambiguous: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('contrato: los cuerpos generados pasan la validación real del backend', () => {
  it('dependencia y conexión', async () => {
    const { client, fetchMock } = clientWith({ '*': () => jsonResponse(201, { status: 'ok', data: { dependentId: A, requiredId: B, elementId: A, connectedElementId: B } }) });
    await createDependency(client, { dependentId: A, requiredId: B });
    await createConnection(client, { elementId: A, otherId: B });
    const [dep, conn] = fetchMock.requests();
    expect(validateCreateDependencyInput(A, dep.body)).toEqual({ dependentId: A, requiredId: B });
    expect(validateCreateConnectionInput(A, conn.body)).toEqual({ elementId: A, connectedElementId: B });
  });
});

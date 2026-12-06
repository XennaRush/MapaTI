import { describe, expect, it, vi } from 'vitest';

import { element, jsonResponse, listBody } from '../../test/utils.jsx';
import { createApiClient } from './client.js';
import { changeElementStatus, createElement, getElement, listElements, updateElement } from './elements.js';
import { getBackendHealth, getNeo4jHealth } from './health.js';

const client = (handler) => createApiClient({ baseUrl: 'http://api.test', fetchImpl: vi.fn(handler) });
const PARAMS = { page: 1, limit: 20, kind: null, status: null, search: null, sortBy: 'createdAt', sortOrder: 'desc' };

describe('listElements', () => {
  it('envía solo los parámetros definidos y devuelve items y pagination', async () => {
    const c = client(async () => jsonResponse(200, listBody([element()])));
    const result = await listElements(c, { ...PARAMS, kind: 'server', search: 'web' });
    expect(result.items).toHaveLength(1);
    expect(result.pagination.total).toBe(1);
  });

  it('URL con los nombres de parámetro del backend', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, listBody([])));
    await listElements(createApiClient({ baseUrl: 'http://api.test', fetchImpl }), { ...PARAMS, status: 'inactive', sortBy: 'name', sortOrder: 'asc' });
    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/elements');
    expect(Object.fromEntries(url.searchParams)).toEqual({ page: '1', limit: '20', status: 'inactive', sortBy: 'name', sortOrder: 'asc' });
  });

  it('respuesta 200 sin la forma documentada: error de formato', async () => {
    for (const body of [{ status: 'ok', data: {} }, { status: 'ok', data: [] }, { status: 'ok', data: [{ id: 1 }], pagination: listBody([]).pagination }, null]) {
      await expect(listElements(client(async () => jsonResponse(200, body)), PARAMS)).rejects.toMatchObject({ kind: 'parse' });
    }
  });
});

describe('getElement', () => {
  it('codifica el id en la ruta y devuelve data', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { status: 'ok', data: element() }));
    const data = await getElement(createApiClient({ baseUrl: 'http://api.test', fetchImpl }), 'a/b');
    expect(new URL(fetchImpl.mock.calls[0][0]).pathname).toBe('/api/elements/a%2Fb');
    expect(data.name).toBe('SRV-WEB-01');
  });

  it('404 se propaga como ApiError', async () => {
    await expect(getElement(client(async () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' })), 'x'))
      .rejects.toMatchObject({ status: 404, message: 'Elemento no encontrado.' });
  });
});

describe('escrituras de Element', () => {
  const capture = (status, body) => {
    const fetchImpl = vi.fn(async () => jsonResponse(status, body));
    return { fetchImpl, c: createApiClient({ baseUrl: 'http://api.test', fetchImpl }) };
  };

  it('createElement: POST /api/elements con JSON y devuelve data del 201', async () => {
    const { fetchImpl, c } = capture(201, { status: 'ok', data: element() });
    const created = await createElement(c, { name: 'SRV-WEB-01', kind: 'server' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/elements');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ name: 'SRV-WEB-01', kind: 'server' });
    expect(created.id).toBe(element().id);
  });

  it('updateElement: PATCH /api/elements/:id con solo los cambios (null incluido)', async () => {
    const { fetchImpl, c } = capture(200, { status: 'ok', data: element({ name: 'B' }) });
    await updateElement(c, 'abc', { name: 'B', location: null });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/elements/abc');
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe('{"name":"B","location":null}');
  });

  it('changeElementStatus: POST sin cuerpo ni Content-Type (el backend solo admite ninguno o {})', async () => {
    const warnings = [{ code: 'PENDING_INCIDENTS', count: 2, message: 'El elemento tiene 2 incidentes…' }];
    const { fetchImpl, c } = capture(200, { status: 'ok', data: element({ status: 'inactive' }), warnings });
    const result = await changeElementStatus(c, 'abc', 'deactivate');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/elements/abc/deactivate');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(result).toEqual({ element: element({ status: 'inactive' }), warnings });
  });

  it('changeElementStatus: reactivate y acción desconocida', async () => {
    const { fetchImpl, c } = capture(200, { status: 'ok', data: element(), warnings: [] });
    await changeElementStatus(c, 'abc', 'reactivate');
    expect(new URL(fetchImpl.mock.calls[0][0]).pathname).toBe('/api/elements/abc/reactivate');
    await expect(changeElementStatus(c, 'abc', 'delete')).rejects.toThrow(TypeError);
  });

  it('respuestas 2xx sin la forma documentada: error de formato', async () => {
    await expect(createElement(capture(201, { status: 'ok' }).c, {})).rejects.toMatchObject({ kind: 'parse' });
    await expect(changeElementStatus(capture(200, { status: 'ok', data: element() }).c, 'a', 'deactivate')).rejects.toMatchObject({ kind: 'parse' });
    await expect(changeElementStatus(capture(200, { status: 'ok', data: element(), warnings: [{ code: 1 }] }).c, 'a', 'deactivate')).rejects.toMatchObject({ kind: 'parse' });
  });

  it('409 del backend: ApiError con su mensaje', async () => {
    await expect(changeElementStatus(capture(409, { status: 'error', message: 'El elemento ya está inactivo.' }).c, 'a', 'deactivate'))
      .rejects.toMatchObject({ status: 409, message: 'El elemento ya está inactivo.' });
  });
});

describe('health', () => {
  it('backend: 200 con service y uptime', async () => {
    const c = client(async () => jsonResponse(200, { status: 'ok', service: 'mapati-backend', timestamp: 't', uptimeSeconds: 5 }));
    expect(await getBackendHealth(c)).toEqual({ service: 'mapati-backend', timestamp: 't', uptimeSeconds: 5 });
  });

  it('neo4j: 200 conectado', async () => {
    const c = client(async () => jsonResponse(200, { status: 'ok', neo4j: 'connected', server: 'Neo4j/5.27-aura', timestamp: 't' }));
    expect(await getNeo4jHealth(c)).toEqual({ connected: true, server: 'Neo4j/5.27-aura', message: null, timestamp: 't' });
  });

  it('neo4j: el 503 documentado es un estado, no un error', async () => {
    const c = client(async () => jsonResponse(503, { status: 'error', neo4j: 'unreachable', message: 'No fue posible conectar con la base de datos.', timestamp: 't' }));
    expect(await getNeo4jHealth(c)).toEqual({ connected: false, server: null, message: 'No fue posible conectar con la base de datos.', timestamp: 't' });
  });

  it('neo4j: otro 503 (p. ej. proxy) sigue siendo un error', async () => {
    await expect(getNeo4jHealth(client(async () => jsonResponse(503, { status: 'error', message: 'x' })))).rejects.toMatchObject({ status: 503 });
  });

  it('backend detenido: error de red', async () => {
    await expect(getBackendHealth(client(async () => { throw new TypeError('Failed to fetch'); }))).rejects.toMatchObject({ kind: 'network' });
  });
});

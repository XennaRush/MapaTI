import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import express from 'express';

import { WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { ELEMENT_QUERIES } from '../../src/repositories/element.repository.js';
import { createElementsRouter } from '../../src/routes/elements.routes.js';
import { createElementService } from '../../src/services/element.service.js';
import { createElementStore, createFakeDb, fakeNode, FIXED_NOW } from '../helpers/fake-neo4j.js';

/**
 * Pruebas HTTP de extremo a extremo dentro del proceso: Express real, router,
 * servicio y middleware de errores reales; solo Neo4j está simulado.
 * Se usa una app mínima (no app.js) para no cargar .env ni el driver real.
 */

const EXISTING = {
  id: '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b',
  name: 'RTR-CORE-01',
  kind: 'router',
  status: 'active',
  createdAt: FIXED_NOW,
  updatedAt: FIXED_NOW,
};

let server;
let baseUrl;
let db;
let writeQueue;

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/elements', createElementsRouter({
    createElement: (...args) => currentService.createElement(...args),
    getElementById: (...args) => currentService.getElementById(...args),
    listElements: (...args) => currentService.listElements(...args),
  }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

let currentService;

function resetService({ queue } = {}) {
  const store = createElementStore([EXISTING]);
  db = createFakeDb({ onRun: store.onRun });
  writeQueue = queue ?? new WriteQueue();
  currentService = createElementService({ openSession: db.openSession, writeQueue });
}

async function request(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  return { status: res.status, headers: res.headers, body: await res.json() };
}

describe('API /api/elements', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    resetService();
    // Silencia el registro de errores 500 del middleware durante las pruebas.
    mock.method(console, 'error', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe('POST /api/elements', () => {
    it('201: crea el elemento y devuelve { status, data } con Location', async () => {
      const res = await request('POST', '/api/elements', {
        name: '  SRV-WEB-01 ', kind: 'server', location: 'Rack 3', description: '',
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'ok');
      const { data } = res.body;
      assert.deepEqual(Object.keys(data), ['id', 'name', 'kind', 'status', 'location', 'createdAt', 'updatedAt']);
      assert.equal(data.name, 'SRV-WEB-01');
      assert.equal(data.status, 'active');
      assert.equal(data.createdAt, '2026-12-05T10:30:00.123000000Z');
      assert.equal(res.headers.get('location'), `/api/elements/${data.id}`);
      assert.equal(db.calls.sessionsClosed, 1);
    });

    it('400: name ausente', async () => {
      const res = await request('POST', '/api/elements', { kind: 'server' });
      assert.equal(res.status, 400);
      assert.equal(res.body.status, 'error');
      assert.match(res.body.message, /name es obligatorio/);
    });

    it('400: kind no permitido', async () => {
      const res = await request('POST', '/api/elements', { name: 'X', kind: 'printer' });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /kind debe ser uno de/);
    });

    it('400: el cliente intenta fijar id, status o fechas', async () => {
      const res = await request('POST', '/api/elements', {
        name: 'X', kind: 'server', id: EXISTING.id, status: 'inactive', createdAt: '2020-01-01T00:00:00Z',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /no se permite enviar id, status, createdAt/);
      assert.equal(db.calls.sessionsOpened, 0);
    });

    it('400: cuerpo ausente o JSON no válido', async () => {
      const noBody = await request('POST', '/api/elements');
      assert.equal(noBody.status, 400);
      assert.match(noBody.body.message, /objeto JSON/);

      const badJson = await request('POST', '/api/elements', '{"name": ');
      assert.equal(badJson.status, 400);
      assert.equal(badJson.body.message, 'El cuerpo JSON no es válido.');
    });

    it('503: cola de escritura llena', async () => {
      resetService({ queue: { enqueue: () => Promise.reject(new WriteQueueFullError()) } });
      const res = await request('POST', '/api/elements', { name: 'X', kind: 'server' });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'WRITE_QUEUE_FULL');
    });

    it('500: un fallo de Neo4j no expone detalles internos', async () => {
      const secret = 'neo4j+s://usuario:clave@host.databases.neo4j.io';
      currentService = createElementService({
        openSession: createFakeDb({ failWith: new Error(`fallo en ${secret}`) }).openSession,
        writeQueue,
      });
      const res = await request('POST', '/api/elements', { name: 'X', kind: 'server' });
      assert.equal(res.status, 500);
      assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
      assert.ok(!JSON.stringify(res.body).includes(secret));
    });
  });

  describe('GET /api/elements/:id', () => {
    it('200: devuelve un elemento existente', async () => {
      const res = await request('GET', `/api/elements/${EXISTING.id}`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        status: 'ok',
        data: {
          id: EXISTING.id,
          name: 'RTR-CORE-01',
          kind: 'router',
          status: 'active',
          createdAt: '2026-12-05T10:30:00.123000000Z',
          updatedAt: '2026-12-05T10:30:00.123000000Z',
        },
      });
      assert.equal(db.calls.sessionsClosed, 1);
    });

    it('200: el elemento recién creado se puede consultar', async () => {
      const created = await request('POST', '/api/elements', { name: 'SW-01', kind: 'switch' });
      const res = await request('GET', created.headers.get('location'));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, created.body.data);
    });

    it('404: el elemento no existe', async () => {
      const res = await request('GET', '/api/elements/00000000-0000-4000-8000-000000000000');
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { status: 'error', message: 'Elemento no encontrado.' });
    });

    it('400: UUID inválido', async () => {
      const res = await request('GET', '/api/elements/no-es-un-uuid');
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, { status: 'error', message: 'El identificador del elemento no es un UUID válido.' });
      assert.equal(db.calls.sessionsOpened, 0);
    });
  });

  describe('GET /api/elements (listado)', () => {
    const MINIMAL = { ...EXISTING, id: '00000000-0000-4000-8000-000000000001', name: 'SW-01', kind: 'switch' };
    const FULL = {
      ...EXISTING, id: '00000000-0000-4000-8000-000000000002', description: 'Core', location: 'Sala 1', status: 'inactive',
    };

    /**
     * Doble con respuestas enlatadas por consulta EXACTA: COUNT devuelve `total` y
     * cualquier variante de LIST devuelve `nodes`. No filtra ni ordena: las pruebas
     * comprueban los parámetros enviados, no el resultado de Cypher.
     */
    function useListDb({ total, nodes = [] }) {
      const listQueries = new Set(Object.values(ELEMENT_QUERIES.LIST_ELEMENTS));
      db = createFakeDb({
        onRun: (query) => {
          if (query === ELEMENT_QUERIES.COUNT_ELEMENTS) return [{ total }];
          if (listQueries.has(query)) return nodes.map((props) => ({ e: fakeNode(props) }));
          throw new Error('Doble de prueba: consulta no esperada.');
        },
      });
      currentService = createElementService({ openSession: db.openSession, writeQueue });
    }

    it('200: devuelve data y pagination con la forma acordada', async () => {
      useListDb({ total: 2, nodes: [MINIMAL, FULL] });
      const res = await request('GET', '/api/elements');
      assert.equal(res.status, 200);
      assert.deepEqual(Object.keys(res.body), ['status', 'data', 'pagination']);
      assert.equal(res.body.status, 'ok');
      assert.deepEqual(res.body.pagination, {
        page: 1, limit: 20, total: 2, totalPages: 1, hasNextPage: false, hasPreviousPage: false,
      });
      assert.deepEqual(res.body.data[0], {
        id: MINIMAL.id, name: 'SW-01', kind: 'switch', status: 'active',
        createdAt: '2026-12-05T10:30:00.123000000Z', updatedAt: '2026-12-05T10:30:00.123000000Z',
      });
      assert.equal(res.body.data[1].description, 'Core');
      assert.equal(res.body.data[1].status, 'inactive');
      assert.equal(db.calls.sessionsClosed, 1);
    });

    it('200: lista vacía', async () => {
      useListDb({ total: 0 });
      const res = await request('GET', '/api/elements');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, []);
      assert.deepEqual(res.body.pagination, {
        page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false,
      });
    });

    it('200: página fuera de rango devuelve data vacía y el total real', async () => {
      useListDb({ total: 3, nodes: [MINIMAL] });
      const res = await request('GET', '/api/elements?page=5&limit=2');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, []);
      assert.deepEqual(res.body.pagination, {
        page: 5, limit: 2, total: 3, totalPages: 2, hasNextPage: false, hasPreviousPage: true,
      });
      assert.equal(db.calls.runs.length, 1, 'solo se ejecuta el conteo');
    });

    it('200: filtros combinados y orden llegan como parámetros a la consulta elegida', async () => {
      useListDb({ total: 30, nodes: [FULL] });
      const res = await request(
        'GET',
        '/api/elements?kind=server&status=inactive&search=%20Web%20&sortBy=name&sortOrder=desc&page=2&limit=10',
      );
      assert.equal(res.status, 200);
      const [count, list] = db.calls.runs;
      assert.deepEqual(count.params, { kind: 'server', status: 'inactive', search: 'Web' });
      assert.equal(list.query, ELEMENT_QUERIES.LIST_ELEMENTS['name:desc']);
      assert.equal(list.params.search, 'Web');
      assert.equal(list.params.skip.toNumber(), 10);
      assert.equal(list.params.limit.toNumber(), 10);
      assert.deepEqual(res.body.pagination, {
        page: 2, limit: 10, total: 30, totalPages: 3, hasNextPage: true, hasPreviousPage: true,
      });
    });

    it('200: parámetros vacíos se tratan como ausentes', async () => {
      useListDb({ total: 0 });
      const res = await request('GET', '/api/elements?kind=&status=%20&page=&limit=&search=&sortBy=&sortOrder=');
      assert.equal(res.status, 200);
      assert.deepEqual(db.calls.runs[0].params, { kind: null, status: null, search: null });
      assert.equal(res.body.pagination.limit, 20);
    });

    for (const [caso, qs, fragment] of [
      ['parámetro desconocido', 'foo=1', /parámetros no reconocidos: foo/],
      ['parámetro repetido', 'kind=server&kind=router', /kind no puede repetirse/],
      ['page no entero', 'page=1.5', /page debe ser un entero positivo/],
      ['limit mayor que 100', 'limit=101', /limit no puede ser mayor que 100/],
      ['kind fuera del catálogo', 'kind=printer', /kind debe ser uno de/],
      ['status no permitido', 'status=deleted', /status debe ser uno de: active, inactive/],
      ['sortBy no permitido', 'sortBy=id', /sortBy debe ser uno de/],
      ['sortOrder no permitido', 'sortOrder=DESC', /sortOrder debe ser uno de: asc, desc/],
      ['search demasiado largo', `search=${'a'.repeat(101)}`, /search no puede superar 100 caracteres/],
    ]) {
      it(`400: ${caso}`, async () => {
        useListDb({ total: 0 });
        const res = await request('GET', `/api/elements?${qs}`);
        assert.equal(res.status, 400);
        assert.equal(res.body.status, 'error');
        assert.match(res.body.message, fragment);
        assert.equal(db.calls.sessionsOpened, 0);
      });
    }

    it('500: un fallo de Neo4j no expone detalles internos', async () => {
      const secret = 'neo4j+s://usuario:clave@host.databases.neo4j.io';
      db = createFakeDb({ failWith: new Error(`fallo en ${secret}`) });
      currentService = createElementService({ openSession: db.openSession, writeQueue });
      const res = await request('GET', '/api/elements');
      assert.equal(res.status, 500);
      assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
      assert.equal(db.calls.sessionsClosed, 1);
    });
  });

  it('404: métodos no implementados (p. ej. actualización) siguen respondiendo 404', async () => {
    const res = await request('PUT', `/api/elements/${EXISTING.id}`, { name: 'X' });
    assert.equal(res.status, 404);
    assert.equal(res.body.message, 'Recurso no encontrado.');
  });
});

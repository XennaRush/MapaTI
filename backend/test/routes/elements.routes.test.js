import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import express from 'express';

import { WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createElementsRouter } from '../../src/routes/elements.routes.js';
import { createElementService } from '../../src/services/element.service.js';
import { createElementStore, createFakeDb, FIXED_NOW } from '../helpers/fake-neo4j.js';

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

  it('404: métodos no implementados (p. ej. listado) siguen respondiendo 404', async () => {
    const res = await request('GET', '/api/elements');
    assert.equal(res.status, 404);
    assert.equal(res.body.message, 'Recurso no encontrado.');
  });
});

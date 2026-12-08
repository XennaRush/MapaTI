import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createElementsRouter } from '../../src/routes/elements.routes.js';
import { createRelationshipsRouter } from '../../src/routes/relationships.routes.js';
import { createElementService } from '../../src/services/element.service.js';
import { createRelationshipService, RELATIONSHIP_MESSAGES as M } from '../../src/services/relationship.service.js';
import { asUser } from '../helpers/test-actor.js';
import { createFakeDb, FIXED_NOW } from '../helpers/fake-neo4j.js';
import { createRelationshipGraph } from '../helpers/fake-relationship-graph.js';

/**
 * Pruebas HTTP dentro del proceso: Express, routers, servicios y middleware de
 * errores reales; solo Neo4j está simulado (grafo en memoria con la semántica
 * esperada de las consultas, no la de Neo4j). App mínima: no carga .env ni el driver.
 * Se montan los dos routers bajo /api/elements, como en app.js.
 */

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';
const MISSING = '99999999-9999-4999-8999-999999999999';
const ELEMENTS = [
  { id: A, name: 'Portal Web', kind: 'application', status: 'active' },
  { id: B, name: 'BD Clientes', kind: 'database', status: 'active' },
  { id: C, name: 'nas-01', kind: 'storage', status: 'active' },
  { id: D, name: 'Switch principal', kind: 'switch', status: 'inactive' },
];

let server;
let baseUrl;
let graph;
let db;
let queue;
let current;

function reset({ dependsOn = [], connectedTo = [], dbOptions = {}, writeQueue } = {}) {
  graph = createRelationshipGraph({ elements: ELEMENTS, dependsOn, connectedTo });
  db = createFakeDb({ onRun: graph.onRun, ...dbOptions });
  queue = writeQueue ?? new WriteQueue();
  current = createRelationshipService({ openSession: db.openSession, writeQueue: queue });
}

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(asUser());
  // Router de elementos real (sin uso en estas pruebas salvo para comprobar que convive).
  const elementDb = createFakeDb({
    onRun: () => [{ e: { labels: ['Element'], properties: { ...ELEMENTS[0], createdAt: FIXED_NOW, updatedAt: FIXED_NOW } } }],
  });
  app.use('/api/elements', createElementsRouter(createElementService({ openSession: elementDb.openSession, writeQueue: new WriteQueue() })));
  const delegate = (name) => (...args) => current[name](...args);
  app.use('/api/elements', createRelationshipsRouter({
    forActor: delegate('forActor'),
    createDependency: delegate('createDependency'),
    deleteDependency: delegate('deleteDependency'),
    listDependencies: delegate('listDependencies'),
    createConnection: delegate('createConnection'),
    deleteConnection: delegate('deleteConnection'),
    listConnections: delegate('listConnections'),
  }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/** Devuelve status, cabeceras y el texto crudo del cuerpo (y su JSON si lo hay). */
async function request(method, path, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] ??= 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
}

const deps = (id) => `/api/elements/${id}/dependencies`;
const conns = (id) => `/api/elements/${id}/connections`;

function assertError(res, status, message) {
  assert.equal(res.status, status, res.text);
  assert.equal(res.body.status, 'error');
  if (message !== undefined) assert.equal(res.body.message, message);
}

describe('API de relaciones', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => reset());

  describe('POST /api/elements/:id/dependencies', () => {
    it('201 con { dependentId, requiredId } y crea dependiente -> requerido', async () => {
      const res = await request('POST', deps(A.toUpperCase()), { requiredId: B.toUpperCase() });
      assert.equal(res.status, 201);
      assert.deepEqual(res.body, { status: 'ok', data: { dependentId: A, requiredId: B } });
      assert.deepEqual(graph.deps, [{ from: A, to: B }]);
    });

    it('400: autorrelación, UUID no válido, campo ausente o desconocido, JSON roto; sin abrir sesión', async () => {
      for (const [path, body] of [
        [deps(A), { requiredId: A }],
        [deps('no-uuid'), { requiredId: B }],
        [deps(A), { requiredId: 'x' }],
        [deps(A), {}],
        [deps(A), { requiredId: B, status: 'active' }],
        [deps(A), '[]'],
        [deps(A), '{"requiredId":'],
      ]) {
        const res = await request('POST', path, body);
        assertError(res, 400);
      }
      const noBody = await request('POST', deps(A));
      assertError(noBody, 400);
      assert.equal(db.calls.sessionsOpened, 0);
    });

    it('404 si falta el dependiente o el requerido', async () => {
      assertError(await request('POST', deps(MISSING), { requiredId: B }), 404, M.ELEMENT_NOT_FOUND);
      assertError(await request('POST', deps(A), { requiredId: MISSING }), 404, M.REQUIRED_NOT_FOUND);
    });

    it('409 por elemento inactivo, duplicado y ciclo', async () => {
      assertError(await request('POST', deps(A), { requiredId: D }), 409, M.REQUIRED_INACTIVE);
      assertError(await request('POST', deps(D), { requiredId: A }), 409, M.DEPENDENT_INACTIVE);
      assert.equal((await request('POST', deps(A), { requiredId: B })).status, 201);
      assertError(await request('POST', deps(A), { requiredId: B }), 409, M.DEPENDENCY_EXISTS);
      assertError(await request('POST', deps(B), { requiredId: A }), 409, M.CYCLE);
      assert.equal((await request('POST', deps(B), { requiredId: C })).status, 201);
      assertError(await request('POST', deps(C), { requiredId: A }), 409, M.CYCLE);
      assert.equal(graph.deps.length, 2);
    });
  });

  describe('DELETE /api/elements/:id/dependencies/:requiredId', () => {
    it('204 con cuerpo realmente vacío', async () => {
      reset({ dependsOn: [[A, B]] });
      const res = await request('DELETE', `${deps(A)}/${B.toUpperCase()}`);
      assert.equal(res.status, 204);
      assert.equal(res.text, '');
      assert.equal(res.headers.get('content-type'), null);
      assert.equal(graph.deps.length, 0);
    });

    it('404 si la relación no existe (también la inversa) o falta un elemento', async () => {
      reset({ dependsOn: [[B, A]] });
      assertError(await request('DELETE', `${deps(A)}/${B}`), 404, M.DEPENDENCY_NOT_FOUND);
      assertError(await request('DELETE', `${deps(A)}/${MISSING}`), 404, M.REQUIRED_NOT_FOUND);
      assert.equal(graph.deps.length, 1);
    });

    it('204 aunque un elemento esté inactivo', async () => {
      reset({ dependsOn: [[A, D]] });
      assert.equal((await request('DELETE', `${deps(A)}/${D}`)).status, 204);
    });

    it('400: UUID no válido, autorrelación, cuerpo con datos o no JSON', async () => {
      assertError(await request('DELETE', `${deps(A)}/x`), 400);
      assertError(await request('DELETE', `${deps(A)}/${A}`), 400);
      assertError(await request('DELETE', `${deps(A)}/${B}`, { force: true }), 400);
      assertError(await request('DELETE', `${deps(A)}/${B}`, 'texto', { 'content-type': 'text/plain' }), 400);
      assert.equal(db.calls.sessionsOpened, 0);
    });
  });

  describe('GET /api/elements/:id/dependencies', () => {
    it('200 con dependsOn y dependents, inactivos incluidos y en orden estable', async () => {
      reset({ dependsOn: [[A, C], [A, B], [D, A]] });
      const res = await request('GET', deps(A));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        status: 'ok',
        data: {
          elementId: A,
          dependsOn: [
            { id: B, name: 'BD Clientes', kind: 'database', status: 'active' },
            { id: C, name: 'nas-01', kind: 'storage', status: 'active' },
          ],
          dependents: [{ id: D, name: 'Switch principal', kind: 'switch', status: 'inactive' }],
        },
      });
    });

    it('404 si el elemento no existe; 400 si el UUID no es válido', async () => {
      assertError(await request('GET', deps(MISSING)), 404, M.ELEMENT_NOT_FOUND);
      assertError(await request('GET', deps('x')), 400);
    });
  });

  describe('POST /api/elements/:id/connections', () => {
    it('201 con la perspectiva de la petición; almacenada del UUID menor al mayor', async () => {
      const res = await request('POST', conns(B), { elementId: A });
      assert.equal(res.status, 201);
      assert.deepEqual(res.body, { status: 'ok', data: { elementId: B, connectedElementId: A } });
      assert.deepEqual(graph.conns, [{ from: A, to: B }]);
    });

    it('409 ante el duplicado en orden inverso y ante un elemento inactivo', async () => {
      assert.equal((await request('POST', conns(A), { elementId: B })).status, 201);
      assertError(await request('POST', conns(B), { elementId: A }), 409, M.CONNECTION_EXISTS);
      assertError(await request('POST', conns(A), { elementId: D }), 409, M.CONNECTED_INACTIVE);
      assert.equal(graph.conns.length, 1);
    });

    it('400 y 404', async () => {
      assertError(await request('POST', conns(A), { elementId: A }), 400);
      assertError(await request('POST', conns(A), { requiredId: B }), 400);
      assertError(await request('POST', conns(A), { elementId: MISSING }), 404, M.CONNECTED_NOT_FOUND);
    });
  });

  describe('DELETE /api/elements/:id/connections/:otherId', () => {
    it('204 vacío en cualquier orden; después 404', async () => {
      reset({ connectedTo: [[A, B]] });
      const res = await request('DELETE', `${conns(B)}/${A}`);
      assert.equal(res.status, 204);
      assert.equal(res.text, '');
      assertError(await request('DELETE', `${conns(A)}/${B}`), 404, M.CONNECTION_NOT_FOUND);
    });

    it('204 aunque un elemento esté inactivo', async () => {
      reset({ connectedTo: [[A, D]] });
      assert.equal((await request('DELETE', `${conns(D)}/${A}`)).status, 204);
    });
  });

  describe('GET /api/elements/:id/connections', () => {
    it('200 con vecinos de ambas direcciones almacenadas, inactivos incluidos', async () => {
      reset({ connectedTo: [[A, C], [A, D], [A, B]] });
      const res = await request('GET', conns(C));
      assert.deepEqual(res.body, {
        status: 'ok',
        data: { elementId: C, connections: [{ id: A, name: 'Portal Web', kind: 'application', status: 'active' }] },
      });
      const all = await request('GET', conns(A));
      assert.deepEqual(all.body.data.connections.map((n) => n.id), [B, C, D]);
    });

    it('404 si el elemento no existe', async () => {
      assertError(await request('GET', conns(MISSING)), 404, M.ELEMENT_NOT_FOUND);
    });
  });

  describe('errores de infraestructura', () => {
    it('503 si la cola está llena, con su código', async () => {
      reset({ writeQueue: { enqueue: () => Promise.reject(new WriteQueueFullError()) } });
      const res = await request('POST', deps(A), { requiredId: B });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'WRITE_QUEUE_FULL');
      assert.equal(db.calls.sessionsOpened, 0);
    });

    it('500 genérico ante un fallo de Neo4j, sin filtrar detalles; la sesión se cierra', async (t) => {
      const logged = t.mock.method(console, 'error', () => {});
      const failure = Object.assign(new Error('neo4j+s://usuario:secreto@host.example Cypher MATCH (a:Element)'), { code: 'Neo.ClientError.Statement.SyntaxError' });
      reset({ dbOptions: { failWith: failure } });
      for (const [method, path, body] of [
        ['POST', deps(A), { requiredId: B }],
        ['GET', conns(A)],
        ['DELETE', `${conns(A)}/${B}`],
      ]) {
        const res = await request(method, path, body);
        assert.equal(res.status, 500);
        assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
        assert.ok(!/secreto|host\.example|MATCH|Neo\./.test(res.text));
      }
      assert.equal(db.calls.sessionsClosed, 3);
      for (const call of logged.mock.calls) {
        assert.ok(!/secreto|host\.example/.test(call.arguments.join(' ')));
      }
    });

    it('las rutas de elementos siguen respondiendo junto a las de relaciones', async () => {
      const res = await request('GET', `/api/elements/${A}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.id, A);
      assertError(await request('PUT', deps(A), { requiredId: B }), 404);
    });
  });
});

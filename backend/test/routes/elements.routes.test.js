import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import express from 'express';

import { WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { ELEMENT_QUERIES } from '../../src/repositories/element.repository.js';
import { createElementsRouter } from '../../src/routes/elements.routes.js';
import { createElementService } from '../../src/services/element.service.js';
import { asUser } from '../helpers/test-actor.js';
import {
  createElementStore, createFakeDb, fakeNode, FIXED_NOW, scriptedQueries,
} from '../helpers/fake-neo4j.js';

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
  app.use(asUser());
  app.use('/api/elements', createElementsRouter({
    forActor: (...args) => currentService.forActor(...args),
    createElement: (...args) => currentService.createElement(...args),
    getElementById: (...args) => currentService.getElementById(...args),
    listElements: (...args) => currentService.listElements(...args),
    updateElement: (...args) => currentService.updateElement(...args),
    deactivateElement: (...args) => currentService.deactivateElement(...args),
    reactivateElement: (...args) => currentService.reactivateElement(...args),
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

  describe('ciclo de vida (PATCH, deactivate, reactivate)', () => {
    const Q = ELEMENT_QUERIES;
    const ID = EXISTING.id;
    const node = (props) => fakeNode({ ...EXISTING, ...props });
    const ISO = '2026-12-05T10:30:00.123000000Z';

    /** Respuestas por texto exacto de consulta; el doble no interpreta Cypher. */
    function useScriptedDb(handlers) {
      db = createFakeDb({ onRun: scriptedQueries(handlers) });
      currentService = createElementService({ openSession: db.openSession, writeQueue });
    }

    describe('PATCH /api/elements/:id', () => {
      it('200: devuelve { status, data } con el elemento actualizado', async () => {
        useScriptedDb({ [Q.UPDATE_ELEMENT]: () => [{ e: node({ name: 'RTR-CORE-02', status: 'inactive' }) }] });
        const res = await request('PATCH', `/api/elements/${ID}`, { name: ' RTR-CORE-02 ', description: '' });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, {
          status: 'ok',
          data: {
            id: ID, name: 'RTR-CORE-02', kind: 'router', status: 'inactive', createdAt: ISO, updatedAt: ISO,
          },
        });
        assert.deepEqual(db.calls.runs[0].params, { id: ID, changes: { name: 'RTR-CORE-02', description: null } });
        assert.equal(db.calls.sessionsClosed, 1);
      });

      for (const [caso, body, fragment] of [
        ['objeto vacío', {}, /debe incluir al menos uno de/],
        ['campo desconocido', { name: 'A', color: 'x' }, /campos no reconocidos: color/],
        ['status', { status: 'active' }, /no se permite modificar status/],
        ['id', { id: ID, name: 'A' }, /no se permite modificar id/],
        ['createdAt', { createdAt: '2020-01-01T00:00:00Z', name: 'A' }, /no se permite modificar createdAt/],
        ['updatedAt', { updatedAt: '2020-01-01T00:00:00Z', name: 'A' }, /no se permite modificar updatedAt/],
        ['name null', { name: null }, /name no puede ser null/],
        ['name vacío', { name: '  ' }, /name no puede estar vacío/],
        ['kind null', { kind: null }, /kind no puede ser null/],
        ['kind fuera del catálogo', { kind: 'Router' }, /kind debe ser uno de/],
        ['array', [{ name: 'A' }], /objeto JSON/],
      ]) {
        it(`400: ${caso}`, async () => {
          const res = await request('PATCH', `/api/elements/${ID}`, body);
          assert.equal(res.status, 400);
          assert.equal(res.body.status, 'error');
          assert.match(res.body.message, fragment);
          assert.equal(db.calls.sessionsOpened, 0);
        });
      }

      it('400: sin cuerpo', async () => {
        const res = await request('PATCH', `/api/elements/${ID}`);
        assert.equal(res.status, 400);
        assert.match(res.body.message, /objeto JSON/);
      });

      it('400: UUID inválido', async () => {
        const res = await request('PATCH', '/api/elements/no-es-uuid', { name: 'A' });
        assert.equal(res.status, 400);
        assert.match(res.body.message, /UUID válido/);
      });

      it('404: el elemento no existe', async () => {
        useScriptedDb({ [Q.UPDATE_ELEMENT]: () => [] });
        const res = await request('PATCH', `/api/elements/${ID}`, { name: 'A' });
        assert.equal(res.status, 404);
        assert.deepEqual(res.body, { status: 'error', message: 'Elemento no encontrado.' });
      });

      it('503: cola de escritura llena', async () => {
        resetService({ queue: { enqueue: () => Promise.reject(new WriteQueueFullError()) } });
        const res = await request('PATCH', `/api/elements/${ID}`, { name: 'A' });
        assert.equal(res.status, 503);
        assert.equal(res.body.code, 'WRITE_QUEUE_FULL');
      });

      it('500: un fallo de Neo4j no expone detalles internos', async () => {
        db = createFakeDb({ failWith: new Error('fallo en neo4j+s://usuario:clave@host') });
        currentService = createElementService({ openSession: db.openSession, writeQueue });
        const res = await request('PATCH', `/api/elements/${ID}`, { name: 'A' });
        assert.equal(res.status, 500);
        assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
      });
    });

    describe('POST /api/elements/:id/deactivate', () => {
      function useDeactivation({ status = 'active', pendingIncidents = 0, exists = true } = {}) {
        useScriptedDb({
          [Q.GET_DEACTIVATION_STATE]: () => (exists ? [{ status, pendingIncidents }] : []),
          [Q.DEACTIVATE_ELEMENT]: () => [{ e: node({ status: 'inactive' }) }],
        });
      }

      it('200 sin cuerpo: { status, data, warnings: [] }', async () => {
        useDeactivation();
        const res = await request('POST', `/api/elements/${ID}/deactivate`);
        assert.equal(res.status, 200);
        assert.deepEqual(Object.keys(res.body), ['status', 'data', 'warnings']);
        assert.equal(res.body.data.status, 'inactive');
        assert.deepEqual(res.body.warnings, []);
        assert.equal(db.calls.sessionsClosed, 1);
      });

      it('200 con {} y advertencia PENDING_INCIDENTS', async () => {
        useDeactivation({ pendingIncidents: 2 });
        const res = await request('POST', `/api/elements/${ID}/deactivate`, {});
        assert.equal(res.status, 200);
        assert.equal(res.body.data.status, 'inactive');
        assert.deepEqual(res.body.warnings, [{
          code: 'PENDING_INCIDENTS',
          count: 2,
          message: 'El elemento tiene 2 incidentes abiertos o en progreso asociados. La desactivación no los modifica.',
        }]);
      });

      it('409: el elemento ya está inactivo (formato de error existente, sin code)', async () => {
        useDeactivation({ status: 'inactive' });
        const res = await request('POST', `/api/elements/${ID}/deactivate`);
        assert.equal(res.status, 409);
        assert.deepEqual(res.body, { status: 'error', message: 'El elemento ya está inactivo.' });
      });

      it('404: el elemento no existe', async () => {
        useDeactivation({ exists: false });
        const res = await request('POST', `/api/elements/${ID}/deactivate`);
        assert.equal(res.status, 404);
      });

      it('400: datos en el cuerpo', async () => {
        const res = await request('POST', `/api/elements/${ID}/deactivate`, { status: 'inactive' });
        assert.equal(res.status, 400);
        assert.match(res.body.message, /no admite datos en el cuerpo/);
        assert.equal(db.calls.sessionsOpened, 0);
      });

      it('503: cola de escritura llena', async () => {
        resetService({ queue: { enqueue: () => Promise.reject(new WriteQueueFullError()) } });
        const res = await request('POST', `/api/elements/${ID}/deactivate`);
        assert.equal(res.status, 503);
        assert.equal(res.body.code, 'WRITE_QUEUE_FULL');
      });
    });

    describe('POST /api/elements/:id/reactivate', () => {
      function useReactivation({ status = 'inactive', inCycle = false, counts = {} } = {}) {
        useScriptedDb({
          [Q.GET_REACTIVATION_STATE]: () => [{
            status, inCycle, dependsOnOutgoing: 0, dependsOnIncoming: 0, connectedTo: 0, ...counts,
          }],
          [Q.REACTIVATE_ELEMENT]: () => [{ e: node({ status: 'active' }) }],
        });
      }

      it('200: { status, data, warnings: [] } sin relaciones conservadas', async () => {
        useReactivation();
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 200);
        assert.deepEqual(Object.keys(res.body), ['status', 'data', 'warnings']);
        assert.equal(res.body.data.status, 'active');
        assert.deepEqual(res.body.warnings, []);
      });

      it('200 con advertencia RETAINED_RELATIONSHIPS', async () => {
        useReactivation({ counts: { dependsOnOutgoing: 1, connectedTo: 2 } });
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 200);
        assert.equal(res.body.warnings.length, 1);
        assert.equal(res.body.warnings[0].code, 'RETAINED_RELATIONSHIPS');
        assert.deepEqual(res.body.warnings[0].counts, { dependsOnOutgoing: 1, dependsOnIncoming: 0, connectedTo: 2 });
        assert.equal(typeof res.body.warnings[0].message, 'string');
      });

      it('409: el elemento ya está activo', async () => {
        useReactivation({ status: 'active' });
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 409);
        assert.deepEqual(res.body, { status: 'error', message: 'El elemento ya está activo.' });
      });

      it('409: ciclo DEPENDS_ON; no se ejecuta la transición', async () => {
        useReactivation({ inCycle: true });
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 409);
        assert.match(res.body.message, /ciclo de dependencias/);
        assert.equal(db.calls.runs.length, 1);
      });

      it('404: el elemento no existe', async () => {
        useScriptedDb({ [Q.GET_REACTIVATION_STATE]: () => [] });
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 404);
      });

      it('400: UUID inválido', async () => {
        const res = await request('POST', '/api/elements/xyz/reactivate');
        assert.equal(res.status, 400);
      });

      it('500: un fallo de Neo4j no expone detalles internos', async () => {
        db = createFakeDb({ failWith: new Error('fallo en neo4j+s://usuario:clave@host') });
        currentService = createElementService({ openSession: db.openSession, writeQueue });
        const res = await request('POST', `/api/elements/${ID}/reactivate`);
        assert.equal(res.status, 500);
        assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
        assert.equal(db.calls.sessionsClosed, 1);
      });
    });

    describe('cuerpo de deactivate y reactivate', () => {
      const utf8 = (text) => new TextEncoder().encode(text);

      /** Petición con cabeceras y cuerpo exactos (sin el Content-Type automático de request()). */
      async function rawPost(path, { headers = {}, body, duplex } = {}) {
        const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body, duplex });
        return { status: res.status, body: await res.json() };
      }

      /** Cuerpo enviado con Transfer-Encoding: chunked (sin Content-Length). */
      const chunked = (text) => new ReadableStream({
        start(controller) {
          controller.enqueue(utf8(text));
          controller.close();
        },
      });

      function useBothTransitions() {
        useScriptedDb({
          [Q.GET_DEACTIVATION_STATE]: () => [{ status: 'active', pendingIncidents: 0 }],
          [Q.DEACTIVATE_ELEMENT]: () => [{ e: node({ status: 'inactive' }) }],
          [Q.GET_REACTIVATION_STATE]: () => [{
            status: 'inactive', inCycle: false, dependsOnOutgoing: 0, dependsOnIncoming: 0, connectedTo: 0,
          }],
          [Q.REACTIVATE_ELEMENT]: () => [{ e: node({ status: 'active' }) }],
        });
      }

      const NOT_ALLOWED = /no admite datos en el cuerpo/;
      const INVALID_JSON = /El cuerpo JSON no es válido/;

      for (const action of ['deactivate', 'reactivate']) {
        const path = `/api/elements/${ID}/${action}`;

        describe(action, () => {
          for (const [caso, init] of [
            ['sin cuerpo ni Content-Type', {}],
            ['Content-Type text/plain sin contenido (Content-Length: 0)', { headers: { 'content-type': 'text/plain' }, body: '' }],
            ['Content-Type JSON sin contenido (Content-Length: 0)', { headers: { 'content-type': 'application/json' }, body: '' }],
            ['JSON {}', { headers: { 'content-type': 'application/json' }, body: '{}' }],
            ['JSON {} con espacios', { headers: { 'content-type': 'application/json; charset=utf-8' }, body: ' { } ' }],
            ['JSON {} en chunked', { headers: { 'content-type': 'application/json' }, body: chunked('{}'), duplex: 'half' }],
          ]) {
            it(`200: ${caso}`, async () => {
              useBothTransitions();
              const res = await rawPost(path, init);
              assert.equal(res.status, 200, JSON.stringify(res.body));
              assert.deepEqual(res.body.warnings, []);
              assert.equal(db.calls.executeWrite.length, 1);
            });
          }

          for (const [caso, init, fragment] of [
            ['JSON null', { headers: { 'content-type': 'application/json' }, body: 'null' }, INVALID_JSON],
            ['JSON []', { headers: { 'content-type': 'application/json' }, body: '[]' }, NOT_ALLOWED],
            ['JSON de tipo string', { headers: { 'content-type': 'application/json' }, body: '"x"' }, INVALID_JSON],
            ['JSON de tipo número', { headers: { 'content-type': 'application/json' }, body: '5' }, INVALID_JSON],
            ['JSON con datos', { headers: { 'content-type': 'application/json' }, body: '{"status":"inactive"}' }, NOT_ALLOWED],
            ['text/plain con contenido', { headers: { 'content-type': 'text/plain' }, body: 'hola' }, NOT_ALLOWED],
            ['x-www-form-urlencoded con contenido', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' }, NOT_ALLOWED],
            ['application/xml con contenido', { headers: { 'content-type': 'application/xml' }, body: '<a/>' }, NOT_ALLOWED],
            ['application/octet-stream con contenido', { headers: { 'content-type': 'application/octet-stream' }, body: utf8('\u0001\u0002') }, NOT_ALLOWED],
            ['contenido sin Content-Type', { body: utf8('hola') }, NOT_ALLOWED],
            ['text/plain en chunked', { headers: { 'content-type': 'text/plain' }, body: chunked('hola'), duplex: 'half' }, NOT_ALLOWED],
            ['form en chunked', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: chunked('a=1'), duplex: 'half' }, NOT_ALLOWED],
          ]) {
            it(`400: ${caso}; no ocupa la cola ni abre sesión`, async () => {
              useBothTransitions();
              const res = await rawPost(path, init);
              assert.equal(res.status, 400);
              assert.equal(res.body.status, 'error');
              assert.match(res.body.message, fragment);
              assert.equal(db.calls.sessionsOpened, 0);
            });
          }
        });
      }

      it('POST /api/elements y PATCH conservan su comportamiento con text/plain', async () => {
        const create = await rawPost('/api/elements', { headers: { 'content-type': 'text/plain' }, body: 'hola' });
        assert.equal(create.status, 400);
        assert.match(create.body.message, /objeto JSON/);

        const res = await fetch(`${baseUrl}/api/elements/${ID}`, {
          method: 'PATCH', headers: { 'content-type': 'text/plain' }, body: '{"name":"B"}',
        });
        assert.equal(res.status, 400);
        assert.match((await res.json()).message, /objeto JSON/);
      });
    });

    it('404: otras acciones sobre un elemento no existen', async () => {
      const res = await request('POST', `/api/elements/${ID}/delete`);
      assert.equal(res.status, 404);
      assert.equal(res.body.message, 'Recurso no encontrado.');
    });
  });

  it('404: métodos no implementados (p. ej. PUT) siguen respondiendo 404', async () => {
    const res = await request('PUT', `/api/elements/${EXISTING.id}`, { name: 'X' });
    assert.equal(res.status, 404);
    assert.equal(res.body.message, 'Recurso no encontrado.');
  });
});

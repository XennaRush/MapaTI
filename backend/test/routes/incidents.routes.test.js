import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createElementIncidentsRouter, createIncidentsRouter } from '../../src/routes/incidents.routes.js';
import { createRelationshipsRouter } from '../../src/routes/relationships.routes.js';
import { createIncidentService, INCIDENT_MESSAGES as M } from '../../src/services/incident.service.js';
import { EMPTY_BODY_MESSAGE } from '../../src/validation/element.validation.js';
import { asUser } from '../helpers/test-actor.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { clockAt, createIncidentGraph } from '../helpers/fake-incident-graph.js';

/**
 * Pruebas HTTP dentro del proceso: Express, routers, servicio y middleware de
 * errores reales; solo Neo4j está simulado (grafo en memoria con la semántica
 * esperada de las consultas). No carga .env ni el driver.
 */

const EL = '11111111-1111-4111-8111-111111111111';
const EL_MISSING = '99999999-9999-4999-8999-999999999999';
const TEC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const I_OPEN = '10000000-0000-4000-8000-000000000001';
const I_RESOLVED = '10000000-0000-4000-8000-000000000003';
const I_MISSING = '10000000-0000-4000-8000-000000000099';

let server;
let baseUrl;
let graph;
let db;
let current;

function reset({ dbOptions = {}, writeQueue = new WriteQueue() } = {}) {
  graph = createIncidentGraph({
    elements: [{ id: EL, name: 'NAS-01', kind: 'storage', status: 'active' }],
    technicians: [{ id: TEC, name: 'Ana', active: true }],
    incidents: [
      { id: I_OPEN, title: 'Falla', severity: 'high', status: 'open', elementId: EL },
      { id: I_RESOLVED, title: 'Otra', severity: 'low', status: 'resolved', resolvedAt: clockAt(0), elementId: EL },
    ],
  });
  db = createFakeDb({ onRun: graph.onRun, ...dbOptions });
  current = createIncidentService({ openSession: db.openSession, writeQueue });
}

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(asUser());
  const proxy = new Proxy({}, { get: (_, name) => (...args) => current[name](...args) });
  // Mismo montaje que app.js: el router de relaciones convive bajo /api/elements.
  app.use('/api/elements', createRelationshipsRouter({}));
  app.use('/api/elements', createElementIncidentsRouter(proxy));
  app.use('/api/incidents', createIncidentsRouter(proxy));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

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

function assertError(res, status, message) {
  assert.equal(res.status, status, res.text);
  assert.equal(res.body.status, 'error');
  if (message !== undefined) assert.equal(res.body.message, message);
}

describe('API de incidentes', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => reset());

  describe('POST /api/incidents', () => {
    it('201 con Location y el incidente creado', async () => {
      const res = await request('POST', '/api/incidents', { title: 'Disco', severity: 'critical', elementId: EL });
      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'ok');
      assert.equal(res.headers.get('location'), `/api/incidents/${res.body.data.id}`);
      assert.equal(res.body.data.status, 'open');
      assert.equal(res.body.data.element.id, EL);
      assert.equal(res.body.data.technician, null);
    });

    it('404 si el elemento no existe; 400 por validación; 400 JSON inválido', async () => {
      assertError(await request('POST', '/api/incidents', { title: 'x', severity: 'low', elementId: EL_MISSING }),
        404, M.ELEMENT_NOT_FOUND);
      const bad = await request('POST', '/api/incidents', { title: 'x', severity: 'urgent', elementId: EL, status: 'closed' });
      assertError(bad, 400);
      assert.match(bad.body.message, /no se permite enviar status/);
      assert.match(bad.body.message, /severity debe ser uno de/);
      assertError(await request('POST', '/api/incidents', '{"title":'), 400, 'El cuerpo JSON no es válido.');
      assertError(await request('POST', '/api/incidents', 'title=x', { 'content-type': 'text/plain' }), 400,
        'El cuerpo de la solicitud debe ser un objeto JSON.');
    });

    it('503 cuando la cola global está llena', async () => {
      reset({ writeQueue: { enqueue: () => Promise.reject(new WriteQueueFullError()) } });
      const res = await request('POST', '/api/incidents', { title: 'x', severity: 'low', elementId: EL });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'WRITE_QUEUE_FULL');
    });
  });

  describe('GET', () => {
    it('/api/incidents/:id: 200, 404 y 400', async () => {
      const ok = await request('GET', `/api/incidents/${I_OPEN}`);
      assert.equal(ok.status, 200);
      assert.equal(ok.body.data.id, I_OPEN);
      assert.deepEqual(ok.body.data.element, { id: EL, name: 'NAS-01', kind: 'storage', status: 'active' });
      assertError(await request('GET', `/api/incidents/${I_MISSING}`), 404, M.NOT_FOUND);
      assertError(await request('GET', '/api/incidents/abc'), 400, 'El identificador del incidente no es un UUID válido.');
    });

    it('/api/incidents: data y pagination; 400 por parámetros', async () => {
      const res = await request('GET', '/api/incidents?status=open&limit=5');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((i) => i.id), [I_OPEN]);
      assert.deepEqual(res.body.pagination, { page: 1, limit: 5, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false });
      assertError(await request('GET', '/api/incidents?status=open&status=closed'), 400);
      assertError(await request('GET', '/api/incidents?foo=1'), 400);
    });

    it('/api/elements/:id/incidents: 200, filtros, 404 y 400', async () => {
      const res = await request('GET', `/api/elements/${EL}/incidents?status=resolved`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((i) => i.id), [I_RESOLVED]);
      assert.equal(res.body.pagination, undefined);
      assertError(await request('GET', `/api/elements/${EL_MISSING}/incidents`), 404, M.ELEMENT_NOT_FOUND);
      assertError(await request('GET', `/api/elements/${EL}/incidents?severity=x`), 400);
      assertError(await request('GET', '/api/elements/abc/incidents'), 400);
    });
  });

  describe('PATCH /api/incidents/:id', () => {
    it('200 al editar; 409 en resolved; 400 con status', async () => {
      const ok = await request('PATCH', `/api/incidents/${I_OPEN}`, { title: 'Nuevo' });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.data.title, 'Nuevo');
      assertError(await request('PATCH', `/api/incidents/${I_RESOLVED}`, { title: 'x' }), 409, M.NOT_EDITABLE);
      assertError(await request('PATCH', `/api/incidents/${I_OPEN}`, { status: 'closed' }), 400);
    });
  });

  describe('transiciones', () => {
    it('start, resolve y close: 200; repetir: 409', async () => {
      const start = await request('POST', `/api/incidents/${I_OPEN}/start`);
      assert.equal(start.status, 200);
      assert.equal(start.body.data.status, 'in_progress');
      assertError(await request('POST', `/api/incidents/${I_OPEN}/start`), 409, 'El incidente ya está en estado in_progress.');
      const resolve = await request('POST', `/api/incidents/${I_OPEN}/resolve`, {});
      assert.equal(resolve.body.data.status, 'resolved');
      assert.ok(resolve.body.data.resolvedAt);
      const close = await request('POST', `/api/incidents/${I_OPEN}/close`);
      assert.equal(close.body.data.status, 'closed');
    });

    it('cuerpo con datos o no JSON: 400; reopen no existe: 404', async () => {
      assertError(await request('POST', `/api/incidents/${I_OPEN}/start`, { status: 'x' }), 400, EMPTY_BODY_MESSAGE);
      assertError(await request('POST', `/api/incidents/${I_OPEN}/start`, 'x', { 'content-type': 'text/plain' }),
        400, EMPTY_BODY_MESSAGE);
      assertError(await request('POST', `/api/incidents/${I_RESOLVED}/reopen`), 404, 'Recurso no encontrado.');
    });
  });

  describe('técnico', () => {
    it('PUT asigna; DELETE desasigna; errores', async () => {
      const put = await request('PUT', `/api/incidents/${I_OPEN}/technician`, { technicianId: TEC });
      assert.equal(put.status, 200);
      assert.deepEqual(put.body.data.technician, { id: TEC, name: 'Ana', active: true });
      assertError(await request('PUT', `/api/incidents/${I_OPEN}/technician`, { technicianId: TEC }), 409, M.ALREADY_ASSIGNED);
      assertError(await request('PUT', `/api/incidents/${I_RESOLVED}/technician`, { technicianId: TEC }), 409,
        M.ASSIGNMENT_NOT_ALLOWED);
      assertError(await request('PUT', `/api/incidents/${I_OPEN}/technician`, {}), 400);

      const del = await request('DELETE', `/api/incidents/${I_OPEN}/technician`);
      assert.equal(del.status, 200);
      assert.equal(del.body.data.technician, null);
      assertError(await request('DELETE', `/api/incidents/${I_OPEN}/technician`), 404, M.NOT_ASSIGNED);
      assertError(await request('DELETE', `/api/incidents/${I_OPEN}/technician`, { technicianId: TEC }), 400, EMPTY_BODY_MESSAGE);
    });
  });

  describe('DELETE /api/incidents/:id', () => {
    it('204 sin cuerpo en open; 409 fuera de open; 404 al repetir', async () => {
      assertError(await request('DELETE', `/api/incidents/${I_RESOLVED}`), 409, M.DELETE_NOT_ALLOWED);
      const del = await request('DELETE', `/api/incidents/${I_OPEN}`);
      assert.equal(del.status, 204);
      assert.equal(del.text, '');
      assertError(await request('DELETE', `/api/incidents/${I_OPEN}`), 404, M.NOT_FOUND);
      assert.equal(graph.elements.has(EL), true);
    });
  });

  describe('errores internos', () => {
    it('500 genérico sin detalles de Neo4j', async () => {
      const original = console.error;
      const logged = [];
      console.error = (msg) => logged.push(msg);
      try {
        reset({ dbOptions: { failWith: Object.assign(new Error('bolt://host secreto'), { code: 'Neo.ClientError.X' }) } });
        const res = await request('GET', `/api/incidents/${I_OPEN}`);
        assertError(res, 500, 'Error interno del servidor.');
        assert.doesNotMatch(res.text, /secreto|bolt/);
        assert.ok(logged.every((line) => !/secreto|bolt/.test(line)));
      } finally {
        console.error = original;
      }
    });
  });
});

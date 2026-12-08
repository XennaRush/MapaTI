import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createDashboardRouter } from '../../src/routes/dashboard.routes.js';
import { createDashboardService } from '../../src/services/dashboard.service.js';
import { asUser } from '../helpers/test-actor.js';
import { createDashboardGraph, GRAPH, T } from '../helpers/fake-dashboard-graph.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/**
 * Pruebas HTTP dentro del proceso: Express, router, servicio y middleware de
 * errores reales; Neo4j simulado (helpers/fake-dashboard-graph.js). Se monta
 * en /api/dashboard, como en app.js.
 */

let server;
let baseUrl;
let db;
let current;

function reset(graph = GRAPH, dbOptions = {}) {
  db = createFakeDb({ onRun: createDashboardGraph(graph).onRun, ...dbOptions });
  current = createDashboardService({ openSession: db.openSession, now: () => new Date('2026-12-07T10:00:00.000Z') });
}

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(asUser());
  app.use('/api/dashboard', createDashboardRouter({ getSummary: (...args) => current.getSummary(...args) }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/** node:http: permite cuerpo en GET (con Content-Length explícito). */
function request(method, path, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const allHeaders = body === undefined ? headers : { ...headers, 'content-length': Buffer.byteLength(body) };
    const req = http.request(`${baseUrl}${path}`, { method, headers: allHeaders }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, body: text ? JSON.parse(text) : undefined }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function assertError(res, status, message) {
  assert.equal(res.status, status, res.text);
  assert.deepEqual(Object.keys(res.body), ['status', 'message']);
  assert.equal(res.body.status, 'error');
  if (message !== undefined) assert.equal(res.body.message, message);
}

const SUMMARY = '/api/dashboard/summary';

describe('GET /api/dashboard/summary', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => { await new Promise((resolve) => server.close(resolve)); });
  beforeEach(() => reset());

  it('200: { status: "ok", data } con las tres secciones y generatedAt', async () => {
    const res = await request('GET', SUMMARY);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(Object.keys(res.body), ['status', 'data']);
    assert.equal(res.body.status, 'ok');
    assert.deepEqual(Object.keys(res.body.data), ['generatedAt', 'elements', 'incidents', 'technicians']);
    assert.equal(res.body.data.generatedAt, '2026-12-07T10:00:00.000Z');
    assert.deepEqual(Object.keys(res.body.data.elements), ['total', 'active', 'inactive', 'byKind']);
    assert.deepEqual(Object.keys(res.body.data.incidents), ['total', 'active', 'unassignedActive', 'byStatus', 'bySeverity', 'recent']);
    assert.deepEqual(Object.keys(res.body.data.technicians), ['total', 'active', 'inactive', 'withActiveIncidents', 'workload']);
    assert.equal(res.body.data.incidents.recent.length, 5);
    assert.deepEqual(res.body.data.technicians.workload[0], { id: T.ana.id, name: 'Ana Pérez', active: true, activeIncidents: 2 });
  });

  it('200 con grafo vacío: ceros, sin errores', async () => {
    reset({});
    const res = await request('GET', SUMMARY);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.elements.total, 0);
    assert.deepEqual(res.body.data.incidents.recent, []);
    assert.deepEqual(res.body.data.technicians.workload, []);
  });

  it('la respuesta no contiene emails ni especialidades', async () => {
    const res = await request('GET', SUMMARY);
    assert.doesNotMatch(res.text, /@|email|specialty/);
  });

  it('parámetros de consulta: 400 sin consultar Neo4j', async () => {
    const res = await request('GET', `${SUMMARY}?limit=500`);
    assertError(res, 400, 'Parámetros de consulta no válidos: parámetros no reconocidos: limit.');
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('cuerpo no JSON o JSON con datos: 400; {} vacío: 200', async () => {
    assertError(await request('GET', SUMMARY, { body: 'x', headers: { 'content-type': 'text/plain' } }), 400);
    assertError(await request('GET', SUMMARY, { body: '{"a":1}', headers: { 'content-type': 'application/json' } }), 400);
    assert.equal((await request('GET', SUMMARY, { body: '{}', headers: { 'content-type': 'application/json' } })).status, 200);
  });

  it('solo GET /summary: otros métodos y rutas -> 404, sin abrir sesiones', async () => {
    for (const [method, path] of [['POST', SUMMARY], ['PUT', SUMMARY], ['DELETE', SUMMARY], ['PATCH', SUMMARY], ['GET', '/api/dashboard'], ['GET', '/api/dashboard/other']]) {
      assertError(await request(method, path), 404, 'Recurso no encontrado.');
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('error de Neo4j: 500 con mensaje genérico, sin detalles internos', async () => {
    reset(GRAPH, { failWith: Object.assign(new Error('Neo.ClientError.Statement.SyntaxError: detalle interno'), { code: 'Neo.ClientError.Statement.SyntaxError' }) });
    const original = console.error;
    console.error = () => {};
    try {
      const res = await request('GET', SUMMARY);
      assertError(res, 500, 'Error interno del servidor.');
      assert.doesNotMatch(res.text, /Neo\.|SyntaxError|detalle/);
    } finally {
      console.error = original;
    }
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(db.calls.executeWrite.length, 0);
  });
});

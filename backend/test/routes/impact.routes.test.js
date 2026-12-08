import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createElementsRouter } from '../../src/routes/elements.routes.js';
import { createImpactRouter } from '../../src/routes/impact.routes.js';
import { createElementService } from '../../src/services/element.service.js';
import { createImpactService } from '../../src/services/impact.service.js';
import { asUser } from '../helpers/test-actor.js';
import { createFakeDb, FIXED_NOW } from '../helpers/fake-neo4j.js';
import { chain, createImpactGraph, element } from '../helpers/fake-impact-graph.js';

/**
 * Pruebas HTTP dentro del proceso: Express, router, servicio y middleware de
 * errores reales; solo Neo4j está simulado (grafo de referencia en memoria,
 * con la semántica que el modelo espera de las consultas, no la de Neo4j).
 * App mínima: no carga .env ni el driver. El router de impacto se monta bajo
 * /api/elements junto al de Element, como en app.js.
 */

const NAS = 'f0000000-0000-4000-8000-000000000000';
const BD = 'b0000000-0000-4000-8000-000000000001';
const PORTAL = 'a0000000-0000-4000-8000-000000000002';
const OFF = 'c0000000-0000-4000-8000-000000000003';
const LONE = 'd0000000-0000-4000-8000-000000000004';
const MISSING = '99999999-9999-4999-8999-999999999999';

const LONG = chain('eeee', 11, LONE);

const ELEMENTS = [
  element(NAS, 'NAS-01', { kind: 'storage' }),
  element(BD, 'BD Clientes', { kind: 'database' }),
  element(PORTAL, 'Portal Web', { kind: 'application' }),
  element(OFF, 'Switch viejo', { kind: 'switch', status: 'inactive' }),
  element(LONE, 'Aislado'),
  ...LONG.elements,
];
const DEPENDS_ON = [[PORTAL, BD], [BD, NAS], [OFF, NAS], ...LONG.dependsOn];

let server;
let baseUrl;
let db;
let current;

function reset(dbOptions = {}) {
  const graph = createImpactGraph({ elements: ELEMENTS, dependsOn: DEPENDS_ON });
  db = createFakeDb({ onRun: graph.onRun, ...dbOptions });
  current = createImpactService({ openSession: db.openSession });
}

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(asUser());
  const elementDb = createFakeDb({
    onRun: () => [{ e: { labels: ['Element'], properties: { ...ELEMENTS[0], createdAt: FIXED_NOW, updatedAt: FIXED_NOW } } }],
  });
  app.use('/api/elements', createElementsRouter(createElementService({ openSession: elementDb.openSession, writeQueue: new WriteQueue() })));
  app.use('/api/elements', createImpactRouter({ analyzeImpact: (...args) => current.analyzeImpact(...args) }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * Petición con node:http (fetch no permite cuerpo en GET). En GET, node:http no
 * usa chunked por defecto: el cuerpo necesita Content-Length explícito.
 */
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

const impact = (id) => `/api/elements/${id}/impact`;

function assertError(res, status, message) {
  assert.equal(res.status, status, res.text);
  assert.deepEqual(Object.keys(res.body), ['status', 'message']);
  assert.equal(res.body.status, 'error');
  if (message !== undefined) assert.equal(res.body.message, message);
}

describe('GET /api/elements/:id/impact', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => reset());

  it('200 completo: contrato exacto, directos e indirectos, inactivos excluidos', async () => {
    const res = await request('GET', impact(NAS));
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(res.body, {
      status: 'ok',
      data: {
        elementId: NAS,
        analyzed: true,
        affected: [
          { id: BD, name: 'BD Clientes', kind: 'database', depth: 1, impactType: 'direct' },
          { id: PORTAL, name: 'Portal Web', kind: 'application', depth: 2, impactType: 'indirect' },
        ],
        depthLimit: 10,
        truncated: false,
      },
      warnings: [],
    });
  });

  it('200 vacío: elemento activo sin dependientes', async () => {
    const res = await request('GET', impact(PORTAL));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      status: 'ok',
      data: { elementId: PORTAL, analyzed: true, affected: [], depthLimit: 10, truncated: false },
      warnings: [],
    });
  });

  it('200 inactivo: no se analiza, truncated null y advertencia', async () => {
    const res = await request('GET', impact(OFF));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      status: 'ok',
      data: { elementId: OFF, analyzed: false, affected: [], depthLimit: 10, truncated: null },
      warnings: [{
        code: 'ELEMENT_INACTIVE',
        message: 'No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente.',
      }],
    });
    assert.equal(db.calls.runs.length, 1);
  });

  it('200 truncado: 10 afectados, truncated true y advertencia de resultado parcial', async () => {
    const res = await request('GET', impact(LONE));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.analyzed, true);
    assert.equal(res.body.data.truncated, true);
    assert.equal(res.body.data.affected.length, 10);
    assert.deepEqual(res.body.data.affected.map((a) => a.depth), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(res.body.warnings, [{
      code: 'IMPACT_TRUNCATED',
      message: 'El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.',
    }]);
  });

  it('normaliza el id a minúsculas', async () => {
    const res = await request('GET', impact(NAS.toUpperCase()));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.elementId, NAS);
  });

  it('400 UUID inválido, sin abrir sesión', async () => {
    for (const id of ['no-uuid', '123', `${NAS}x`]) {
      assertError(await request('GET', impact(id)), 400, 'El identificador del elemento no es un UUID válido.');
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('400 con parámetros de consulta, sin abrir sesión', async () => {
    for (const qs of ['?depth=20', '?depth=', '?a=1&a=2', '?truncated=false&depth=3']) {
      assertError(await request('GET', `${impact(NAS)}${qs}`), 400);
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('400 con cuerpo: JSON con datos o contenido no JSON; {} se admite', async () => {
    assertError(await request('GET', impact(NAS), {
      body: '{"depth":20}', headers: { 'content-type': 'application/json' },
    }), 400);
    assertError(await request('GET', impact(NAS), { body: 'depth=20', headers: { 'content-type': 'text/plain' } }), 400);
    assert.equal(db.calls.sessionsOpened, 0);
    const empty = await request('GET', impact(NAS), { body: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(empty.status, 200);
  });

  it('404 inexistente, con el formato de error común', async () => {
    assertError(await request('GET', impact(MISSING)), 404, 'Elemento no encontrado.');
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('500 ante un error inesperado de Neo4j, sin detalles del driver', async (t) => {
    const logged = [];
    t.mock.method(console, 'error', (line) => logged.push(line));
    reset({ failWith: Object.assign(new Error('bolt://host secreto usuario'), { code: 'Neo.ClientError.Statement.SyntaxError' }) });
    const res = await request('GET', impact(NAS));
    assertError(res, 500, 'Error interno del servidor.');
    assert.ok(!res.text.includes('bolt') && !res.text.includes('secreto') && !res.text.includes('Neo.'));
    assert.ok(logged.every((line) => !line.includes('secreto')));
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('500 ante un resultado con forma inesperada', async (t) => {
    t.mock.method(console, 'error', () => {});
    db = createFakeDb({ onRun: () => [{ status: 'active', truncated: 'no' }] });
    current = createImpactService({ openSession: db.openSession });
    assertError(await request('GET', impact(NAS)), 500, 'Error interno del servidor.');
  });

  it('solo lectura: una transacción executeRead y ninguna executeWrite', async () => {
    await request('GET', impact(NAS));
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
  });

  it('otros métodos sobre /impact: 404', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assertError(await request(method, impact(NAS)), 404, 'Recurso no encontrado.');
    }
  });

  it('convive con las rutas de Element: GET /api/elements/:id sigue respondiendo', async () => {
    const res = await request('GET', `/api/elements/${NAS}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.id, NAS);
    assert.equal(db.calls.sessionsOpened, 0);
  });
});

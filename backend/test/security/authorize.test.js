import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import express from 'express';

import { byIdParam, connectionByParams, dependencyByParams, newResource } from '../../src/security/audit-resources.js';
import {
  authenticated, authorize, createSecureRouter, FORBIDDEN_MESSAGE, policyOf, publicAccess,
} from '../../src/security/authorize.js';
import { TEST_REQUEST_ID, TEST_USERS } from '../helpers/test-actor.js';

const ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const ID2 = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const FORBIDDEN_BODY = { status: 'error', code: 'FORBIDDEN', message: FORBIDDEN_MESSAGE };

let server;
let baseUrl;
let denied;
let recorder;

/** App mínima: req.user lo fija la cabecera x-test-role (solo en esta prueba). */
async function start(register) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const role = req.get('x-test-role');
    if (role) req.user = { ...(TEST_USERS[role] ?? TEST_USERS.viewer), role };
    req.requestId = TEST_REQUEST_ID;
    next();
  });
  app.locals.recordDeniedAccess = (attempt) => recorder(attempt);
  const router = createSecureRouter();
  register(router);
  app.use('/api/things', router);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

function call(method, path, role, body) {
  const headers = {};
  if (role) headers['x-test-role'] = role;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

beforeEach(() => {
  denied = [];
  recorder = async (attempt) => { denied.push(attempt); };
});
afterEach(async () => {
  mock.restoreAll();
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

const ok = (req, res) => res.json({ status: 'ok' });

describe('authorize(permission)', () => {
  it('concede según la matriz y deniega con 403 y el cuerpo uniforme', async () => {
    await start((r) => {
      r.get('/', authorize('elements:read'), ok);
      r.post('/', authorize('elements:write', { resource: newResource('Element') }), ok);
      r.delete('/:id', authorize('incidents:delete', { resource: byIdParam('Incident') }), ok);
    });
    assert.equal((await call('GET', '/api/things', 'viewer')).status, 200);
    assert.equal((await call('POST', '/api/things', 'operator', {})).status, 200);
    const res = await call('POST', '/api/things', 'viewer', {});
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), FORBIDDEN_BODY);
    assert.equal((await call('DELETE', `/api/things/${ID}`, 'operator')).status, 403);
    assert.equal((await call('DELETE', `/api/things/${ID}`, 'admin')).status, 200);
  });

  it('el rol enviado por el cliente no cuenta: solo req.user (de la UserAccount)', async () => {
    await start((r) => r.post('/', authorize('elements:write'), ok));
    const res = await call('POST', '/api/things', 'viewer', { role: 'admin', user: { role: 'admin' } });
    assert.equal(res.status, 403);
    const query = await fetch(`${baseUrl}/api/things?role=admin`, {
      method: 'POST', headers: { 'x-test-role': 'viewer', 'x-role': 'admin' },
    });
    assert.equal(query.status, 403);
  });

  it('rol desconocido o sin usuario: 403', async () => {
    await start((r) => r.get('/', authorize('elements:read'), ok));
    assert.equal((await call('GET', '/api/things', 'superadmin')).status, 403);
    assert.equal((await call('GET', '/api/things')).status, 403);
  });

  it('permiso desconocido: falla de forma segura (403 para todos, también admin) y se avisa', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    await start((r) => r.get('/', authorize('elements:destroy'), ok));
    assert.equal((await call('GET', '/api/things', 'admin')).status, 403);
    assert.ok(error.mock.calls.some((c) => /Permiso desconocido/.test(c.arguments[0])));
    assert.equal(policyOf(authorize('nope')).known, false);
  });

  it('403 se decide antes del manejador: el recurso no se lee', async () => {
    let reached = 0;
    await start((r) => r.patch('/:id', authorize('elements:write'), (req, res) => { reached += 1; ok(req, res); }));
    assert.equal((await call('PATCH', `/api/things/${ID}`, 'viewer', {})).status, 403);
    assert.equal(reached, 0);
  });
});

describe('intentos de escritura denegados (authz.denied)', () => {
  it('registra actor, requestId, tipo e id de la ruta; nunca el cuerpo', async () => {
    await start((r) => r.patch('/:id', authorize('elements:write', { resource: byIdParam('Element') }), ok));
    await call('PATCH', `/api/things/${ID.toUpperCase()}`, 'viewer', { name: 'secreto', email: 'x@example.com' });
    assert.deepEqual(denied, [{
      actorId: TEST_USERS.viewer.id, requestId: TEST_REQUEST_ID, resourceType: 'Element', resourceId: ID,
    }]);
  });

  it('creación (sin id todavía) o id de ruta no válido: el evento omite resourceId (no se inventa)', async () => {
    await start((r) => {
      r.post('/', authorize('elements:write', { resource: newResource('Element') }), ok);
      r.patch('/:id', authorize('elements:write', { resource: byIdParam('Element') }), ok);
    });
    await call('POST', '/api/things', 'viewer', { id: ID });
    await call('PATCH', '/api/things/no-es-uuid', 'viewer', {});
    assert.deepEqual(denied.map((d) => d.resourceId), [null, null]);
  });

  it('id compuesto de relaciones desde los parámetros', async () => {
    await start((r) => {
      r.delete('/:id/deps/:requiredId', authorize('relationships:write', { resource: dependencyByParams }), ok);
      r.delete('/:id/conns/:otherId', authorize('relationships:write', { resource: connectionByParams }), ok);
    });
    await call('DELETE', `/api/things/${ID}/deps/${ID2}`, 'viewer');
    await call('DELETE', `/api/things/${ID}/conns/${ID2}`, 'viewer');
    assert.deepEqual(denied.map((d) => [d.resourceType, d.resourceId]), [
      ['Dependency', `${ID}:${ID2}`],
      ['Connection', `${ID2}:${ID}`], // ordenado
    ]);
  });

  it('las lecturas denegadas no se registran', async () => {
    await start((r) => r.get('/', authorize('audit:read'), ok));
    assert.equal((await call('GET', '/api/things', 'viewer')).status, 403);
    assert.deepEqual(denied, []);
  });

  it('sin usuario no se registra nada (401 lo resuelve requireAuthenticated)', async () => {
    await start((r) => r.post('/', authorize('elements:write'), ok));
    assert.equal((await call('POST', '/api/things', undefined, {})).status, 403);
    assert.deepEqual(denied, []);
  });

  it('fallo abierto: si el registro falla, la respuesta sigue siendo 403 y solo hay una advertencia sin datos', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    recorder = async () => { throw Object.assign(new Error('bolt://host-secreto:7687 caído'), { code: 'ServiceUnavailable' }); };
    await start((r) => r.post('/', authorize('elements:write', { resource: newResource('Element') }), ok));
    const res = await call('POST', '/api/things', 'viewer', {});
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), FORBIDDEN_BODY);
    assert.equal(warn.mock.callCount(), 1);
    assert.match(warn.mock.calls[0].arguments[0], /ServiceUnavailable/);
    assert.doesNotMatch(warn.mock.calls[0].arguments[0], /host-secreto/);
  });
});

describe('authenticated() y publicAccess', () => {
  it('authenticated: cualquier rol conocido; rol desconocido 403', async () => {
    await start((r) => r.get('/', authenticated(), ok));
    for (const role of ['admin', 'operator', 'viewer']) assert.equal((await call('GET', '/api/things', role)).status, 200);
    assert.equal((await call('GET', '/api/things', 'root')).status, 403);
  });

  it('las políticas quedan marcadas en los manejadores', () => {
    assert.equal(policyOf(publicAccess).kind, 'public');
    assert.equal(policyOf(authenticated()).kind, 'authenticated');
    assert.deepEqual(policyOf(authorize('audit:read')), { kind: 'permission', permission: 'audit:read', known: true });
    assert.equal(policyOf(ok), null);
  });
});

describe('createSecureRouter: denegación por defecto', () => {
  it('una ruta sin política declarada responde 403 a todos y se avisa al registrarla', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    let reached = 0;
    await start((r) => r.post('/', (req, res) => { reached += 1; ok(req, res); }));
    assert.ok(error.mock.calls.some((c) => /Ruta sin política declarada \(POST \/\)/.test(c.arguments[0])));
    for (const role of ['admin', 'operator', 'viewer']) {
      const res = await call('POST', '/api/things', role, {});
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), FORBIDDEN_BODY);
    }
    assert.equal(reached, 0);
  });

  it('una política que no va en primer lugar no cuenta: la ruta se deniega', async (t) => {
    t.mock.method(console, 'error', () => {});
    await start((r) => r.get('/', (req, res, next) => next(), authorize('elements:read'), ok));
    assert.equal((await call('GET', '/api/things', 'admin')).status, 403);
  });
});

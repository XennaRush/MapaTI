import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { SessionStore } from '../../src/auth/session-store.js';
import { createApp } from '../../src/create-app.js';
import { HttpError } from '../../src/errors/http-errors.js';
import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { AUTHORIZATION } from '../../src/security/authorize.js';
import { hasPermission, permissionsFor } from '../../src/security/policy.js';
import { createAuditService } from '../../src/services/audit.service.js';
import { createUserAccountService } from '../../src/services/user-account.service.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { TEST_ISSUER, TEST_ORIGIN } from '../helpers/fake-oidc-provider.js';
import { createUserAccountStore } from '../helpers/fake-user-account-store.js';

/**
 * RBAC V1 sobre la aplicación COMPLETA (createApp): sesión real en el almacén,
 * UserAccount sobre un doble de Neo4j (el rol sale de ahí), servicios de
 * dominio sustituidos por sondas (418 = «llegó al servicio») y el servicio de
 * auditoría real sobre su propio doble de Neo4j (para ver los authz.denied).
 */

const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const account = (n, role, extra = {}) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`, issuer: TEST_ISSUER, subject: `auth0|${role}${n}`,
  displayName: `Usuario ${role}`, role, active: true, ...extra,
});
const USERS = { admin: account(1, 'admin'), operator: account(2, 'operator'), viewer: account(3, 'viewer') };

/**
 * [método, ruta, permiso esperado, tipo de recurso del authz.denied, id esperado].
 * Transcrito de permissions-matrix-v1.md, §4 (no se deriva de policy.js).
 */
const ROUTES = [
  ['GET', '/api/elements', 'elements:read'],
  ['POST', '/api/elements', 'elements:write', 'Element', null],
  ['GET', `/api/elements/${ID}`, 'elements:read'],
  ['PATCH', `/api/elements/${ID}`, 'elements:write', 'Element', ID],
  ['POST', `/api/elements/${ID}/deactivate`, 'elements:lifecycle', 'Element', ID],
  ['POST', `/api/elements/${ID}/reactivate`, 'elements:lifecycle', 'Element', ID],
  ['GET', `/api/elements/${ID}/dependencies`, 'elements:read'],
  ['POST', `/api/elements/${ID}/dependencies`, 'relationships:write', 'Dependency', null],
  ['DELETE', `/api/elements/${ID}/dependencies/${ID2}`, 'relationships:write', 'Dependency', `${ID}:${ID2}`],
  ['GET', `/api/elements/${ID}/connections`, 'elements:read'],
  ['POST', `/api/elements/${ID}/connections`, 'relationships:write', 'Connection', null],
  ['DELETE', `/api/elements/${ID2}/connections/${ID}`, 'relationships:write', 'Connection', `${ID}:${ID2}`],
  ['GET', `/api/elements/${ID}/impact`, 'impact:run'],
  ['GET', `/api/elements/${ID}/incidents`, 'incidents:read'],
  ['GET', '/api/incidents', 'incidents:read'],
  ['POST', '/api/incidents', 'incidents:write', 'Incident', null],
  ['GET', `/api/incidents/${ID}`, 'incidents:read'],
  ['PATCH', `/api/incidents/${ID}`, 'incidents:write', 'Incident', ID],
  ['DELETE', `/api/incidents/${ID}`, 'incidents:delete', 'Incident', ID],
  ['POST', `/api/incidents/${ID}/start`, 'incidents:transition', 'Incident', ID],
  ['POST', `/api/incidents/${ID}/resolve`, 'incidents:transition', 'Incident', ID],
  ['POST', `/api/incidents/${ID}/close`, 'incidents:transition', 'Incident', ID],
  ['PUT', `/api/incidents/${ID}/technician`, 'incidents:assign', 'Incident', ID],
  ['DELETE', `/api/incidents/${ID}/technician`, 'incidents:assign', 'Incident', ID],
  ['GET', '/api/technicians', 'technicians:read'],
  ['POST', '/api/technicians', 'technicians:write', 'Technician', null],
  ['GET', `/api/technicians/${ID}`, 'technicians:read'],
  ['PATCH', `/api/technicians/${ID}`, 'technicians:write', 'Technician', ID],
  ['POST', `/api/technicians/${ID}/deactivate`, 'technicians:lifecycle', 'Technician', ID],
  ['POST', `/api/technicians/${ID}/reactivate`, 'technicians:lifecycle', 'Technician', ID],
  ['GET', '/api/dashboard/summary', 'dashboard:read'],
  ['GET', '/api/audit-events', 'audit:read'],
  ['GET', '/api/health/neo4j', 'system:health'],
];
const IS_WRITE = (method) => !['GET', 'HEAD', 'OPTIONS'].includes(method);

let server;
let baseUrl;
let ctx;

async function start({ auditDbOptions = {}, accounts = Object.values(USERS) } = {}) {
  const store = createUserAccountStore(accounts);
  const accountDb = createFakeDb({ onRun: store.onRun });
  const auditDb = createFakeDb(auditDbOptions);
  const serviceCalls = [];
  const make = () => {
    const probe = new Proxy({}, {
      get: (_, name) => (name === 'forActor' ? () => probe : async () => {
        serviceCalls.push(String(name));
        throw new HttpError(418, 'probe');
      }),
    });
    return probe;
  };
  const sessionStore = new SessionStore();
  const app = createApp({
    frontendOrigin: TEST_ORIGIN,
    secureCookies: false,
    services: {
      element: make(), relationship: make(), incident: make(), technician: make(), impact: make(), dashboard: make(),
      audit: { ...createAuditService({ openSession: auditDb.openSession, writeQueue: new WriteQueue() }), listAuditEvents: make().listAuditEvents },
    },
    auth: { authService: {}, sessionStore, accountService: createUserAccountService({ openSession: accountDb.openSession, writeQueue: new WriteQueue() }) },
    checkConnection: async () => ({ agent: 'Neo4j/5.27-aura' }),
  });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  ctx = { app, auditDb, serviceCalls, sessionStore, store };
}

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

function cookieFor(user) {
  return `mapati_session=${ctx.sessionStore.create(user.id).id}`;
}

function call(method, path, { cookie, body, headers = {} } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (IS_WRITE(method)) h.origin = TEST_ORIGIN;
  if (body !== undefined) h['content-type'] = 'application/json';
  return fetch(`${baseUrl}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

const bodyFor = (method) => (method === 'POST' || method === 'PATCH' || method === 'PUT' ? {} : undefined);

describe('RBAC V1: matriz rol × endpoint (aplicación completa)', () => {
  for (const role of ['admin', 'operator', 'viewer']) {
    it(`${role}: cada endpoint concede o deniega según la matriz; 403 sin llegar al servicio`, async () => {
      await start();
      const cookie = cookieFor(USERS[role]);
      for (const [method, path, permission] of ROUTES) {
        const before = ctx.serviceCalls.length;
        const res = await call(method, path, { cookie, body: bodyFor(method) });
        const allowed = hasPermission(role, permission);
        const expected = allowed ? (path === '/api/health/neo4j' ? 200 : 418) : 403;
        assert.equal(res.status, expected, `${role} ${method} ${path}`);
        if (!allowed) {
          assert.deepEqual(await res.json(), { status: 'error', code: 'FORBIDDEN', message: 'No tiene permiso para realizar esta operación.' });
          assert.equal(ctx.serviceCalls.length, before, 'el servicio no se llama');
        }
        assert.match(res.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
      }
    });
  }

  it('GET /api/me: cualquier rol, con sus permisos derivados de la UserAccount', async () => {
    await start();
    for (const role of ['admin', 'operator', 'viewer']) {
      const res = await call('GET', '/api/me', { cookie: cookieFor(USERS[role]) });
      assert.equal(res.status, 200);
      const { data } = await res.json();
      assert.equal(data.role, role);
      assert.deepEqual(data.permissions, permissionsFor(role));
      assert.equal(data.email, undefined);
    }
  });

  it('el rol enviado por el cliente se ignora (cuerpo, query y cabeceras)', async () => {
    await start();
    const cookie = cookieFor(USERS.viewer);
    const res = await call('POST', '/api/elements?role=admin', {
      cookie, body: { role: 'admin', name: 'x' }, headers: { 'x-role': 'admin', 'x-user-role': 'admin' },
    });
    assert.equal(res.status, 403);
    assert.deepEqual(ctx.serviceCalls, []);
  });

  it('el rol se lee de Neo4j en cada petición: un cambio de rol se aplica sin nueva sesión', async () => {
    const changing = account(4, 'operator');
    await start({ accounts: [USERS.admin, changing] });
    const cookie = cookieFor(changing);
    assert.equal((await call('POST', '/api/elements', { cookie, body: {} })).status, 418);
    // Cambio de rol directamente en la base (el doble expone sus nodos); la sesión no cambia.
    ctx.store.nodes.get(changing.id).properties.role = 'viewer';
    assert.equal((await call('POST', '/api/elements', { cookie, body: {} })).status, 403);
    assert.equal((await (await call('GET', '/api/me', { cookie })).json()).data.role, 'viewer');
  });

  it('una cuenta con un rol desconocido almacenado no obtiene ningún permiso', async () => {
    const odd = account(5, 'superadmin');
    await start({ accounts: [USERS.admin, odd] });
    const cookie = cookieFor(odd);
    assert.equal((await call('GET', '/api/elements', { cookie })).status, 403);
    assert.equal((await call('GET', '/api/me', { cookie })).status, 403, 'ni siquiera /api/me');
    assert.equal((await call('POST', '/api/elements', { cookie, body: {} })).status, 403);
    assert.deepEqual(ctx.serviceCalls, []);
  });
});

describe('Audit Trail V1: intentos de escritura denegados', () => {
  it('cada escritura denegada a viewer crea un authz.denied con actor, tipo e id de la ruta', async () => {
    await start();
    const cookie = cookieFor(USERS.viewer);
    const writes = ROUTES.filter(([method]) => IS_WRITE(method));
    for (const [method, path] of writes) {
      await call(method, path, { cookie, body: bodyFor(method) });
    }
    const events = ctx.auditDb.calls.committedAuditEvents;
    assert.equal(events.length, writes.length);
    writes.forEach(([method, path, , type, id], i) => {
      const e = events[i];
      assert.equal(e.action, 'authz.denied', `${method} ${path}`);
      assert.equal(e.outcome, 'denied');
      assert.equal(e.actorId, USERS.viewer.id);
      assert.equal(e.resourceType, type, `${method} ${path}`);
      assert.equal(e.resourceId, id, `${method} ${path}`);
      assert.match(e.requestId, /^[0-9a-f-]{36}$/);
    });
    // Cada evento en su propia transacción de escritura.
    assert.equal(ctx.auditDb.calls.executeWrite.length, writes.length);
  });

  it('lecturas denegadas (403 en GET) no se registran', async () => {
    await start();
    const cookie = cookieFor(USERS.viewer);
    assert.equal((await call('GET', '/api/audit-events', { cookie })).status, 403);
    assert.equal((await call('GET', '/api/health/neo4j', { cookie })).status, 403);
    assert.deepEqual(ctx.auditDb.calls.auditEvents, []);
  });

  it('401, 404 y escrituras autorizadas no crean authz.denied', async () => {
    await start();
    assert.equal((await call('POST', '/api/elements', { body: {} })).status, 401);
    const admin = cookieFor(USERS.admin);
    assert.equal((await call('POST', '/api/no-existe', { cookie: admin, body: {} })).status, 404);
    assert.equal((await call('POST', '/api/elements', { cookie: admin, body: {} })).status, 418);
    assert.deepEqual(ctx.auditDb.calls.auditEvents, []);
  });

  it('el evento denegado nunca contiene el cuerpo de la petición', async () => {
    await start();
    await call('PATCH', `/api/technicians/${ID}`, {
      cookie: cookieFor(USERS.operator), body: { name: 'Nombre secreto', email: 'privado@example.com' },
    });
    const [event] = ctx.auditDb.calls.committedAuditEvents;
    assert.equal(event.resourceType, 'Technician');
    assert.doesNotMatch(JSON.stringify(event), /secreto|privado@example\.com/);
  });

  it('fallo abierto: si el registro del intento falla, la respuesta sigue siendo 403', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    await start({ auditDbOptions: { auditFailsWith: Object.assign(new Error('caído'), { code: 'ServiceUnavailable' }) } });
    const res = await call('DELETE', `/api/incidents/${ID}`, { cookie: cookieFor(USERS.operator) });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'FORBIDDEN');
    assert.equal(warn.mock.callCount(), 1);
    assert.doesNotMatch(String(warn.mock.calls[0].arguments[0]), new RegExp(USERS.operator.id));
  });
});

describe('cobertura: ninguna ruta sin política declarada', () => {
  /** Recorre el árbol de rutas de Express (routers montados incluidos). */
  function collectRoutes(stack, out = []) {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          out.push({ method: method.toUpperCase(), path: layer.route.path, policy: layer.route.stack[0]?.handle?.[AUTHORIZATION] ?? null });
        }
      } else if (layer.handle?.stack) {
        collectRoutes(layer.handle.stack, out);
      }
    }
    return out;
  }

  it('cada ruta registrada lleva una política explícita como primer manejador', async () => {
    await start();
    const routes = collectRoutes(ctx.app.router.stack);
    assert.ok(routes.length >= ROUTES.length + 5, `rutas encontradas: ${routes.length}`);
    for (const r of routes) {
      assert.ok(r.policy, `ruta sin política: ${r.method} ${r.path}`);
      assert.notEqual(r.policy.kind, 'undeclared', `ruta sin política: ${r.method} ${r.path}`);
      if (r.policy.kind === 'permission') assert.equal(r.policy.known, true, `permiso desconocido en ${r.method} ${r.path}`);
    }
  });

  it('solo son públicas las rutas mínimas de autenticación y liveness; solo /api/me es «autenticada»', async () => {
    await start();
    const routes = collectRoutes(ctx.app.router.stack);
    const publics = routes.filter((r) => r.policy.kind === 'public').map((r) => `${r.method} ${r.path}`).sort();
    assert.deepEqual(publics, ['GET /', 'GET /callback', 'GET /login', 'POST /logout']);
    const authenticatedOnly = routes.filter((r) => r.policy.kind === 'authenticated');
    assert.equal(authenticatedOnly.length, 1);
  });

  it('cada permiso de ROUTES existe y cada endpoint protegido está en la lista', async () => {
    await start();
    const routes = collectRoutes(ctx.app.router.stack).filter((r) => r.policy.kind === 'permission');
    assert.equal(routes.length, ROUTES.length, 'endpoints con permiso = filas de la matriz');
    const declared = routes.map((r) => r.policy.permission).sort();
    assert.deepEqual(declared, ROUTES.map((r) => r[2]).sort());
  });
});

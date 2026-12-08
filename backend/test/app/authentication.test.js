import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import { LoginTransactionStore } from '../../src/auth/login-transactions.js';
import { createOidcClient } from '../../src/auth/oidc-client.js';
import { SessionStore } from '../../src/auth/session-store.js';
import { createApp } from '../../src/create-app.js';
import { HttpError } from '../../src/errors/http-errors.js';
import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { permissionsFor } from '../../src/security/policy.js';
import { createAuthService } from '../../src/services/auth.service.js';
import { createUserAccountService } from '../../src/services/user-account.service.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { createFakeOidcProvider, TEST_ISSUER, TEST_ORIGIN, testAuthConfig } from '../helpers/fake-oidc-provider.js';
import { createUserAccountStore } from '../helpers/fake-user-account-store.js';

/**
 * Pruebas HTTP de la aplicación COMPLETA (createApp, el mismo montaje que
 * app.js) con autenticación real: openid-client contra un proveedor OIDC
 * simulado (sin red), almacén de sesiones real y UserAccount sobre un doble de
 * Neo4j. Los servicios de dominio se sustituyen por sondas que responden 418:
 * así se distingue «bloqueado por autenticación» (401, sin llamar al servicio)
 * de «llegó al servicio».
 *
 * Las sesiones de prueba se obtienen con el flujo de login real o
 * creándolas directamente en el almacén; no hay rutas especiales de prueba.
 */

const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ADMIN = { id: 'aaaaaaaa-0000-4000-8000-000000000001', issuer: TEST_ISSUER, subject: 'auth0|admin', displayName: 'Ana Admin', role: 'admin', active: true };
const VIEWER = { id: 'aaaaaaaa-0000-4000-8000-000000000002', issuer: TEST_ISSUER, subject: 'auth0|viewer', displayName: 'Vera', role: 'viewer', active: true };
const DISABLED = { id: 'aaaaaaaa-0000-4000-8000-000000000003', issuer: TEST_ISSUER, subject: 'auth0|off', displayName: 'Off', role: 'operator', active: false };

/** Todos los endpoints de datos protegidos (33) + /api/me + /api/health/neo4j. */
const PROTECTED = [
  ['GET', '/api/elements'], ['POST', '/api/elements'], ['GET', `/api/elements/${ID}`], ['PATCH', `/api/elements/${ID}`],
  ['POST', `/api/elements/${ID}/deactivate`], ['POST', `/api/elements/${ID}/reactivate`],
  ['GET', `/api/elements/${ID}/dependencies`], ['POST', `/api/elements/${ID}/dependencies`], ['DELETE', `/api/elements/${ID}/dependencies/${ID2}`],
  ['GET', `/api/elements/${ID}/connections`], ['POST', `/api/elements/${ID}/connections`], ['DELETE', `/api/elements/${ID}/connections/${ID2}`],
  ['GET', `/api/elements/${ID}/impact`], ['GET', `/api/elements/${ID}/incidents`],
  ['GET', '/api/incidents'], ['POST', '/api/incidents'], ['GET', `/api/incidents/${ID}`], ['PATCH', `/api/incidents/${ID}`], ['DELETE', `/api/incidents/${ID}`],
  ['POST', `/api/incidents/${ID}/start`], ['POST', `/api/incidents/${ID}/resolve`], ['POST', `/api/incidents/${ID}/close`],
  ['PUT', `/api/incidents/${ID}/technician`], ['DELETE', `/api/incidents/${ID}/technician`],
  ['GET', '/api/technicians'], ['POST', '/api/technicians'], ['GET', `/api/technicians/${ID}`], ['PATCH', `/api/technicians/${ID}`],
  ['POST', `/api/technicians/${ID}/deactivate`], ['POST', `/api/technicians/${ID}/reactivate`],
  ['GET', '/api/dashboard/summary'], ['GET', '/api/audit-events'],
  ['GET', '/api/me'], ['GET', '/api/health/neo4j'],
];

let server;
let baseUrl;
let provider;
let sessionStore;
let accounts;
let serviceCalls;

function probeServices() {
  const make = () => {
    const probe = new Proxy({}, {
      // forActor (escrituras auditadas) devuelve la misma sonda con el actor fijado.
      get: (_, name) => (name === 'forActor' ? () => probe : async () => {
        serviceCalls.push(String(name));
        throw new HttpError(418, 'probe');
      }),
    });
    return probe;
  };
  return { element: make(), relationship: make(), incident: make(), technician: make(), impact: make(), dashboard: make(), audit: make() };
}

let clock;

function buildApp({ oidc = true, secure = false } = {}) {
  accounts = createUserAccountStore([ADMIN, VIEWER, DISABLED]);
  const db = createFakeDb({ onRun: accounts.onRun });
  const accountService = createUserAccountService({ openSession: db.openSession, writeQueue: new WriteQueue() });
  provider = createFakeOidcProvider();
  clock = { t: Date.now() };
  sessionStore = new SessionStore({ now: () => clock.t });
  const authService = createAuthService({
    oidcClient: oidc ? createOidcClient(testAuthConfig(), { discoveryOptions: provider.discoveryOptions }) : null,
    accountService,
    sessionStore,
    loginTransactions: new LoginTransactionStore(),
    logger: { error() {}, warn() {} },
  });
  return createApp({
    frontendOrigin: TEST_ORIGIN,
    secureCookies: secure,
    services: probeServices(),
    auth: { authService, sessionStore, accountService },
    checkConnection: async () => ({ agent: 'Neo4j/5.27-aura' }),
  });
}

async function start(options) {
  serviceCalls = [];
  const app = buildApp(options);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

async function stop() {
  await new Promise((resolve) => server.close(resolve));
}

/** Petición sin seguir redirecciones. Las escrituras llevan Origin válido salvo que se indique. */
function call(method, path, { cookie, origin = TEST_ORIGIN, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (method !== 'GET' && origin) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${baseUrl}${path}`, { method, headers, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) });
}

const setCookies = (res) => res.headers.getSetCookie();
const cookieValue = (res, name) => setCookies(res).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

/** Flujo real: /auth/login -> proveedor -> /auth/callback. Devuelve la respuesta del callback. */
async function login({ sub = ADMIN.subject, name, returnTo, tamper } = {}) {
  const res = await call('GET', `/auth/login${returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`}`);
  assert.equal(res.status, 302);
  const tx = cookieValue(res, 'mapati_login');
  const authorizeUrl = res.headers.get('location');
  const code = provider.authorize(authorizeUrl, { sub, name: name ?? 'Ana Admin' });
  const state = new URL(authorizeUrl).searchParams.get('state');
  let query = `?code=${code}&state=${state}`;
  let cookie = `mapati_login=${tx}`;
  if (tamper === 'state') query = `?code=${code}&state=otro`;
  if (tamper === 'cookie') cookie = 'mapati_login=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  if (tamper === 'no-cookie') cookie = undefined;
  const callback = await call('GET', `/auth/callback${query}`, { cookie });
  return { callback, tx, code, state };
}

async function sessionCookieFor(account) {
  return `mapati_session=${sessionStore.create(account.id).id}`;
}

describe('autenticación de la aplicación completa', () => {
  beforeEach(() => start());
  afterEach(() => stop());

  describe('GET /auth/login', () => {
    it('redirige al proveedor con PKCE S256 y fija la cookie temporal de transacción', async () => {
      const res = await call('GET', '/auth/login?returnTo=%2Felements');
      assert.equal(res.status, 302);
      const location = new URL(res.headers.get('location'));
      assert.equal(location.origin, 'https://tenant.example.test');
      assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
      assert.ok(location.searchParams.get('state') && location.searchParams.get('nonce'));
      assert.ok(!location.searchParams.has('code_verifier'));
      const [cookie] = setCookies(res);
      assert.match(cookie, /^mapati_login=[A-Za-z0-9_-]{43}; Max-Age=600; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Lax$/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });
  });

  describe('GET /auth/callback', () => {
    it('válido: cookie de sesión HttpOnly/SameSite=Lax sin Domain ni datos personales, y regreso a la ruta interna', async () => {
      const { callback } = await login({ returnTo: '/incidents?status=open' });
      assert.equal(callback.status, 302);
      assert.equal(callback.headers.get('location'), '/incidents?status=open');
      const session = setCookies(callback).find((c) => c.startsWith('mapati_session='));
      assert.match(session, /^mapati_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax$/);
      assert.ok(!/Domain|admin|Ana/i.test(session));
      assert.ok(setCookies(callback).some((c) => /^mapati_login=;/.test(c)), 'borra la cookie de transacción');
      assert.equal(sessionStore.size, 1);
    });

    it('ruta de regreso externa o de autenticación: se sustituye por «/»', async () => {
      for (const returnTo of ['https://evil.example/x', '//evil.example', '/auth/logout', '/login']) {
        const { callback } = await login({ returnTo });
        assert.equal(callback.headers.get('location'), '/', returnTo);
      }
    });

    it('state incorrecto: /login?error=auth_failed y sin sesión', async () => {
      const { callback } = await login({ tamper: 'state' });
      assert.equal(callback.headers.get('location'), '/login?error=auth_failed');
      assert.equal(cookieValue(callback, 'mapati_session'), undefined, 'no se fija cookie de sesión');
      assert.equal(sessionStore.size, 0);
      assert.equal(provider.state.tokenRequests, 0);
    });

    it('sin la cookie del navegador que inició el login, o con otra: rechazado', async () => {
      for (const tamper of ['no-cookie', 'cookie']) {
        const { callback } = await login({ tamper });
        assert.equal(callback.headers.get('location'), '/login?error=auth_failed', tamper);
      }
      assert.equal(sessionStore.size, 0);
    });

    it('callback reutilizado: la transacción es de un solo uso', async () => {
      const { tx, code, state } = await login();
      const again = await call('GET', `/auth/callback?code=${code}&state=${state}`, { cookie: `mapati_login=${tx}` });
      assert.equal(again.headers.get('location'), '/login?error=auth_failed');
      assert.equal(sessionStore.size, 1);
    });

    it('identidad válida sin UserAccount: not_registered, sin crear cuenta', async () => {
      const { callback } = await login({ sub: 'auth0|desconocido' });
      assert.equal(callback.headers.get('location'), '/login?error=not_registered');
      assert.equal(accounts.nodes.size, 3);
      assert.equal(sessionStore.size, 0);
    });

    it('cuenta desactivada: account_disabled', async () => {
      const { callback } = await login({ sub: DISABLED.subject });
      assert.equal(callback.headers.get('location'), '/login?error=account_disabled');
      assert.equal(sessionStore.size, 0);
    });

    it('error del proveedor (?error=access_denied): auth_failed', async () => {
      const res = await call('GET', '/auth/login');
      const tx = cookieValue(res, 'mapati_login');
      const state = new URL(res.headers.get('location')).searchParams.get('state');
      const callback = await call('GET', `/auth/callback?error=access_denied&state=${state}`, { cookie: `mapati_login=${tx}` });
      assert.equal(callback.headers.get('location'), '/login?error=auth_failed');
    });

    it('actualiza displayName desde el claim verificado', async () => {
      await login({ name: 'Ana María Admin' });
      assert.equal(accounts.nodes.get(ADMIN.id).properties.displayName, 'Ana María Admin');
    });

    it('rota la sesión anterior del navegador', async () => {
      const old = await sessionCookieFor(ADMIN);
      const res = await call('GET', '/auth/login');
      const tx = cookieValue(res, 'mapati_login');
      const code = provider.authorize(res.headers.get('location'), { sub: ADMIN.subject });
      const state = new URL(res.headers.get('location')).searchParams.get('state');
      const callback = await call('GET', `/auth/callback?code=${code}&state=${state}`, { cookie: `mapati_login=${tx}; ${old}` });
      const fresh = cookieValue(callback, 'mapati_session');
      assert.notEqual(`mapati_session=${fresh}`, old);
      assert.equal((await call('GET', '/api/me', { cookie: old })).status, 401);
      assert.equal((await call('GET', '/api/me', { cookie: `mapati_session=${fresh}` })).status, 200);
    });
  });

  describe('protección de /api', () => {
    it('sin sesión: 401 en todos los endpoints protegidos, sin llegar a ningún servicio', async () => {
      for (const [method, path] of PROTECTED) {
        const res = await call(method, path, { body: method === 'GET' || method === 'DELETE' ? undefined : {} });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.deepEqual(await res.json(), { status: 'error', code: 'UNAUTHENTICATED', message: 'Sesión no válida o caducada. Inicie sesión de nuevo.' });
      }
      assert.deepEqual(serviceCalls, []);
    });

    it('con sesión válida (admin, que tiene todos los permisos): todos llegan a su servicio (aquí, sondas 418) o responden', async () => {
      // La autorización por rol se prueba en test/app/authorization.test.js.
      const cookie = await sessionCookieFor(ADMIN);
      for (const [method, path] of PROTECTED) {
        const res = await call(method, path, { cookie, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
        const expected = path === '/api/me' || path === '/api/health/neo4j' ? 200 : 418;
        assert.equal(res.status, expected, `${method} ${path}`);
      }
      assert.equal(serviceCalls.length, PROTECTED.length - 2);
    });

    it('cookie inválida, desconocida o mal formada: 401 y se borra la cookie', async () => {
      for (const cookie of ['mapati_session=desconocida', 'mapati_session=', 'otra=1', 'mapati_session=%00%00']) {
        const res = await call('GET', '/api/elements', { cookie });
        assert.equal(res.status, 401, cookie);
        assert.ok(setCookies(res).some((c) => /^mapati_session=;/.test(c)));
      }
    });

    it('rutas inexistentes bajo /api sin sesión: 401 (no revelan si existen); con sesión: 404', async () => {
      assert.equal((await call('GET', '/api/no-existe')).status, 401);
      assert.equal((await call('POST', '/api/users', { body: {} })).status, 401);
      const cookie = await sessionCookieFor(ADMIN);
      assert.equal((await call('GET', '/api/no-existe', { cookie })).status, 404);
    });

    it('no existe ninguna ruta HTTP para crear o modificar cuentas', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      for (const [method, path] of [['POST', '/api/users'], ['POST', '/api/me'], ['PATCH', '/api/me'], ['POST', '/api/user-accounts'], ['POST', '/auth/register'], ['POST', '/auth/signup']]) {
        const res = await call(method, path, { cookie, body: { role: 'admin' } });
        assert.equal(res.status, 404, `${method} ${path}`);
      }
      assert.equal(accounts.nodes.size, 3);
    });

    it('cuenta desactivada con sesión abierta: pierde el acceso en la siguiente petición', async () => {
      const cookie = await sessionCookieFor(VIEWER);
      assert.equal((await call('GET', '/api/me', { cookie })).status, 200);
      accounts.nodes.get(VIEWER.id).properties.active = false;
      assert.equal((await call('GET', '/api/me', { cookie })).status, 401);
      assert.equal(sessionStore.size, 0, 'la sesión se destruye');
    });

    it('sesión caducada por inactividad o por la caducidad absoluta: 401', async () => {
      const idle = await sessionCookieFor(ADMIN);
      clock.t += 30 * 60 * 1000;
      assert.equal((await call('GET', '/api/me', { cookie: idle })).status, 401);

      const busy = await sessionCookieFor(ADMIN);
      for (let i = 0; i < 48; i += 1) {
        clock.t += 15 * 60 * 1000;
        const expected = i < 47 ? 200 : 401;
        assert.equal((await call('GET', '/api/me', { cookie: busy })).status, expected, `tras ${(i + 1) * 15} min`);
      }
    });

    it('el sondeo automático de /api/health/neo4j exige sesión pero no evita la caducidad por inactividad', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      // La barra superior consulta Neo4j cada 30 s aunque el usuario no haga nada.
      for (let i = 0; i < 59; i += 1) {
        clock.t += 30 * 1000;
        assert.equal((await call('GET', '/api/health/neo4j', { cookie })).status, 200, `sondeo ${i + 1}`);
      }
      clock.t += 30 * 1000; // 30 min sin actividad real
      assert.equal((await call('GET', '/api/health/neo4j', { cookie })).status, 401);
      assert.equal((await call('GET', '/api/me', { cookie })).status, 401);

      // Una petición real sí renueva la inactividad.
      const active = await sessionCookieFor(ADMIN);
      clock.t += 20 * 60 * 1000;
      assert.equal((await call('GET', '/api/me', { cookie: active })).status, 200);
      clock.t += 20 * 60 * 1000;
      assert.equal((await call('GET', '/api/health/neo4j', { cookie: active })).status, 200);
    });
  });

  describe('GET /api/me', () => {
    it('devuelve el usuario de la sesión: id, displayName y role (sin issuer, subject ni email); no-store', async () => {
      const { callback } = await login();
      const res = await call('GET', '/api/me', { cookie: `mapati_session=${cookieValue(callback, 'mapati_session')}` });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        status: 'ok',
        data: { id: ADMIN.id, displayName: 'Ana Admin', role: 'admin', permissions: permissionsFor('admin') },
      });
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });
  });

  describe('health', () => {
    it('GET /api/health es pública y mínima', async () => {
      const res = await call('GET', '/api/health');
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(Object.keys(body).sort(), ['service', 'status', 'timestamp']);
      assert.equal(body.status, 'ok');
    });

    it('GET /api/health/neo4j exige sesión y system:health (viewer: 403)', async () => {
      assert.equal((await call('GET', '/api/health/neo4j')).status, 401);
      const res = await call('GET', '/api/health/neo4j', { cookie: await sessionCookieFor(ADMIN) });
      assert.equal((await res.json()).server, 'Neo4j/5.27-aura');
      assert.equal((await call('GET', '/api/health/neo4j', { cookie: await sessionCookieFor(VIEWER) })).status, 403);
    });
  });

  describe('origen (CSRF)', () => {
    it('escrituras sin Origin o con otro origen: 403 antes de autenticar o llegar al servicio', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      for (const origin of [null, 'https://evil.example', 'http://localhost:5173.evil.example', 'http://127.0.0.1:5173']) {
        const res = await call('POST', '/api/elements', { cookie, origin, body: {} });
        assert.equal(res.status, 403, String(origin));
        assert.equal((await res.json()).code, 'ORIGIN_REJECTED');
      }
      assert.deepEqual(serviceCalls, []);
    });

    it('las lecturas no exigen Origin; Host y X-Forwarded-Host no sustituyen al origen', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      assert.equal((await call('GET', '/api/me', { cookie })).status, 200);
      const res = await fetch(`${baseUrl}/api/elements`, {
        method: 'POST', redirect: 'manual',
        headers: { cookie, 'x-forwarded-host': 'localhost:5173', 'content-type': 'application/json' }, body: '{}',
      });
      assert.equal(res.status, 403);
    });
  });

  describe('POST /auth/logout', () => {
    it('destruye la sesión, borra la cookie y devuelve la URL de cierre del proveedor con destino fijo', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      const res = await call('POST', '/auth/logout', { cookie });
      assert.equal(res.status, 200);
      const { data } = await res.json();
      const url = new URL(data.logoutUrl);
      assert.equal(url.origin + url.pathname, 'https://tenant.example.test/oidc/logout');
      assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'http://localhost:5173/login');
      assert.ok(setCookies(res).some((c) => /^mapati_session=;/.test(c)));
      assert.equal((await call('GET', '/api/me', { cookie })).status, 401);
    });

    it('exige Origin; ignora cualquier destino propuesto por el cliente', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      assert.equal((await call('POST', '/auth/logout', { cookie, origin: 'https://evil.example' })).status, 403);
      const res = await call('POST', '/auth/logout?returnTo=https://evil.example', { cookie, body: { returnTo: 'https://evil.example' } });
      assert.doesNotMatch((await res.json()).data.logoutUrl, /evil/);
    });

    it('la sesión local se destruye aunque el proveedor no responda', async () => {
      const cookie = await sessionCookieFor(ADMIN);
      provider.state.discoveryFails = true;
      const res = await call('POST', '/auth/logout', { cookie });
      assert.deepEqual(await res.json(), { status: 'ok', data: { logoutUrl: null } });
      assert.equal(sessionStore.size, 0);
    });

    it('proveedor caído al iniciar sesión: /login?error=provider_unavailable', async () => {
      provider.state.discoveryFails = true;
      const res = await call('GET', '/auth/login');
      assert.equal(res.headers.get('location'), '/login?error=provider_unavailable');
      assert.equal(setCookies(res).filter((c) => c.startsWith('mapati_login=')).length, 0);
    });
  });
});

describe('sin proveedor configurado (desarrollo)', () => {
  before(() => start({ oidc: false }));
  after(() => stop());

  it('login y callback informan not_configured; /api sigue protegido; logout local funciona', async () => {
    assert.equal((await call('GET', '/auth/login')).headers.get('location'), '/login?error=not_configured');
    assert.equal((await call('GET', '/auth/callback?code=x&state=y')).headers.get('location'), '/login?error=not_configured');
    assert.equal((await call('GET', '/api/elements')).status, 401);
    const cookie = `mapati_session=${sessionStore.create(ADMIN.id).id}`;
    assert.deepEqual(await (await call('POST', '/auth/logout', { cookie })).json(), { status: 'ok', data: { logoutUrl: null } });
    assert.equal(sessionStore.size, 0);
  });
});

describe('producción (cookies Secure con prefijo __Host-)', () => {
  before(() => start({ secure: true }));
  after(() => stop());

  it('login, callback, /api y logout usan __Host-mapati_login y __Host-mapati_session (Secure, Path=/, sin Domain)', async () => {
    const res = await call('GET', '/auth/login?returnTo=%2Fincidents');
    const [loginCookie] = setCookies(res);
    assert.match(loginCookie, /^__Host-mapati_login=[A-Za-z0-9_-]{43}; Max-Age=600; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/);
    const tx = cookieValue(res, '__Host-mapati_login');
    const authorizeUrl = res.headers.get('location');
    const code = provider.authorize(authorizeUrl, { sub: ADMIN.subject });
    const state = new URL(authorizeUrl).searchParams.get('state');

    const callback = await call('GET', `/auth/callback?code=${code}&state=${state}`, { cookie: `__Host-mapati_login=${tx}` });
    assert.equal(callback.headers.get('location'), '/incidents');
    const session = setCookies(callback).find((c) => c.startsWith('__Host-mapati_session='));
    assert.match(session, /^__Host-mapati_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    assert.ok(setCookies(callback).some((c) => /^__Host-mapati_login=;.*Secure/.test(c)), 'borra la cookie de transacción');

    const id = cookieValue(callback, '__Host-mapati_session');
    assert.equal((await call('GET', '/api/me', { cookie: `__Host-mapati_session=${id}` })).status, 200);
    assert.equal((await call('GET', '/api/me', { cookie: `mapati_session=${id}` })).status, 401, 'el nombre sin prefijo no vale en producción');

    const out = await call('POST', '/auth/logout', { cookie: `__Host-mapati_session=${id}` });
    assert.ok(setCookies(out).some((c) => /^__Host-mapati_session=;.*Secure/.test(c)));
    assert.equal(sessionStore.size, 0);
  });
});

describe('cobertura de rutas', () => {
  it('cada ruta declarada en src/routes está en la lista de protegidas o es pública a propósito', () => {
    const dir = new URL('../../src/routes/', import.meta.url);
    const mounts = {
      'elements.routes.js': '/api/elements', 'relationships.routes.js': '/api/elements', 'impact.routes.js': '/api/elements',
      'technicians.routes.js': '/api/technicians', 'dashboard.routes.js': '/api/dashboard', 'me.routes.js': '/api/me',
      'audit.routes.js': '/api/audit-events',
    };
    const declared = [];
    for (const file of readdirSync(dir)) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      for (const [, method, path] of source.matchAll(/router\.(get|post|patch|put|delete)\('([^']+)'/g)) declared.push({ file, method: method.toUpperCase(), path });
    }
    const normalize = (p) => p.replaceAll(ID, ':id').replaceAll(ID2, ':x').replace(/\/$/, '');
    const protectedSet = new Set(PROTECTED.map(([m, p]) => `${m} ${normalize(p).replace(/:x$/, '')}`));
    const PUBLIC = new Set(['auth.routes.js GET /login', 'auth.routes.js GET /callback', 'auth.routes.js POST /logout']);
    for (const { file, method, path } of declared) {
      if (PUBLIC.has(`${file} ${method} ${path}`)) continue;
      if (file === 'health.routes.js') continue; // pública (/) y neo4j: comprobadas arriba
      let base = mounts[file];
      if (file === 'incidents.routes.js') base = path.endsWith('/incidents') ? '/api/elements' : '/api/incidents';
      const key = `${method} ${normalize(`${base}${path === '/' ? '' : path}`).replace(/:(requiredId|otherId)$/, '')}`;
      assert.ok(protectedSet.has(key), `ruta sin prueba de protección: ${file} ${method} ${path}`);
    }
    assert.equal(declared.length, PROTECTED.length - 2 + 3 + 2 + 1, 'rutas declaradas: 34 de datos (incl. auditoría) + me + 3 de auth + 2 de health');
  });
});

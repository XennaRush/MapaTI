import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { LoginTransactionLimitError, LoginTransactionStore } from '../../src/auth/login-transactions.js';
import { SessionStore } from '../../src/auth/session-store.js';
import { AUTH_ERROR_CODES as E, createAuthService } from '../../src/services/auth.service.js';

const ACCOUNT = { id: 'aaaaaaaa-0000-4000-8000-000000000001', displayName: 'Ana', role: 'admin', active: true };

function setup({ account = ACCOUNT, findFails, refreshFails, sessionStore = new SessionStore(), loginTransactions = new LoginTransactionStore(), identity } = {}) {
  const logs = [];
  const oidcClient = {
    createLoginRequest: async () => ({ state: 'st', nonce: 'no', codeVerifier: 'cv', codeChallenge: 'cc' }),
    buildAuthorizationUrl: async () => new URL('https://idp.example.test/authorize?state=st'),
    completeLogin: async () => identity ?? { issuer: 'https://idp.example.test/', subject: 'auth0|a', name: 'Ana' },
    buildLogoutUrl: async () => 'https://idp.example.test/oidc/logout',
  };
  const accountService = {
    findByIdentity: async () => { if (findFails) throw Object.assign(new Error('db'), { code: 'ServiceUnavailable' }); return account; },
    refreshDisplayName: async () => { if (refreshFails) throw new Error('queue'); return null; },
  };
  const logger = { error: (l) => logs.push(l), warn: (l) => logs.push(l) };
  const service = createAuthService({ oidcClient, accountService, sessionStore, loginTransactions, logger });
  return { service, sessionStore, loginTransactions, logs };
}

async function loginThrough(t) {
  const start = await t.service.startLogin('/elements');
  return t.service.completeLogin({ transactionId: start.transactionId, query: '?code=c&state=st' });
}

describe('servicio de autenticación', () => {
  it('flujo correcto: sesión nueva y ruta de regreso validada', async () => {
    const t = setup();
    const result = await loginThrough(t);
    assert.equal(result.kind, 'session');
    assert.equal(result.returnTo, '/elements');
    assert.equal(t.sessionStore.get(result.sessionId).userAccountId, ACCOUNT.id);
  });

  it('base de datos no disponible al buscar la cuenta: unavailable (sin sesión)', async () => {
    const t = setup({ findFails: true });
    assert.deepEqual(await loginThrough(t), { kind: 'error', reason: E.UNAVAILABLE });
    assert.equal(t.sessionStore.size, 0);
    assert.match(t.logs.join(), /ServiceUnavailable/);
  });

  it('fallo al actualizar displayName: el inicio de sesión continúa', async () => {
    const t = setup({ refreshFails: true });
    assert.equal((await loginThrough(t)).kind, 'session');
  });

  it('límite global de sesiones: unavailable', async () => {
    const t = setup({ sessionStore: new SessionStore({ maxTotal: 1 }) });
    t.sessionStore.create('otra');
    assert.deepEqual(await loginThrough(t), { kind: 'error', reason: E.UNAVAILABLE });
  });

  it('demasiados inicios pendientes: unavailable al empezar', async () => {
    const loginTransactions = { create: () => { throw new LoginTransactionLimitError(); } };
    const t = setup({ loginTransactions });
    assert.deepEqual(await t.service.startLogin('/'), { kind: 'error', reason: E.UNAVAILABLE });
  });

  it('el state del callback debe coincidir con el de la transacción, que se consume igualmente', async () => {
    const t = setup();
    const start = await t.service.startLogin('/');
    assert.deepEqual(await t.service.completeLogin({ transactionId: start.transactionId, query: '?code=c&state=otro' }), { kind: 'error', reason: E.AUTH_FAILED });
    assert.equal(t.loginTransactions.size, 0);
  });

  it('los registros no contienen identificadores de sesión, códigos ni datos de la cuenta', async () => {
    const t = setup({ findFails: true });
    await loginThrough(t);
    const text = t.logs.join('\n');
    assert.doesNotMatch(text, /auth0\|a|code=c|Ana|st\b/);
  });
});

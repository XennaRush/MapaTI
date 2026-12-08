import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { LOGIN_TRANSACTION_TTL_MS, LoginTransactionLimitError, LoginTransactionStore } from '../../src/auth/login-transactions.js';

const data = { state: 's', nonce: 'n', codeVerifier: 'v', returnTo: '/elements' };

describe('LoginTransactionStore', () => {
  it('10 minutos de vida y un solo uso', () => {
    assert.equal(LOGIN_TRANSACTION_TTL_MS, 10 * 60 * 1000);
    const store = new LoginTransactionStore();
    const id = store.create(data);
    assert.match(id, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual({ ...store.take(id), expiresAt: undefined }, { ...data, expiresAt: undefined });
    assert.equal(store.take(id), null, 'reutilizada: ya no existe');
  });

  it('caducada: null (y se elimina)', () => {
    let t = 0;
    const store = new LoginTransactionStore({ now: () => t });
    const id = store.create(data);
    t = LOGIN_TRANSACTION_TTL_MS;
    assert.equal(store.take(id), null);
    assert.equal(store.size, 0);
  });

  it('id ausente o desconocido: null', () => {
    const store = new LoginTransactionStore();
    assert.equal(store.take(undefined), null);
    assert.equal(store.take('x'), null);
  });

  it('límite global de transacciones pendientes', () => {
    let t = 0;
    const store = new LoginTransactionStore({ now: () => t, max: 2 });
    store.create(data);
    store.create(data);
    assert.throws(() => store.create(data), LoginTransactionLimitError);
    t = LOGIN_TRANSACTION_TTL_MS;
    assert.ok(store.create(data));
  });
});

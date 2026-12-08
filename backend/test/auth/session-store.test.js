import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import {
  SESSION_ABSOLUTE_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_MS,
  SessionLimitError,
  SessionStore,
} from '../../src/auth/session-store.js';

const MIN = 60 * 1000;

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } };
  return c;
}

describe('SessionStore (en memoria)', () => {
  it('valores documentados: 30 min de inactividad y 12 h absolutas', () => {
    assert.equal(SESSION_IDLE_TIMEOUT_MS, 30 * MIN);
    assert.equal(SESSION_ABSOLUTE_TIMEOUT_MS, 12 * 60 * MIN);
  });

  it('crea una sesión solo con datos internos y un id aleatorio de 256 bits', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now });
    const s = store.create('acc-1');
    assert.deepEqual(Object.keys(s).sort(), ['createdAt', 'expiresAt', 'id', 'lastActivityAt', 'userAccountId']);
    assert.match(s.id, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(s.expiresAt, c.t + SESSION_ABSOLUTE_TIMEOUT_MS);
    assert.notEqual(store.create('acc-1').id, s.id);
    assert.deepEqual(store.get(s.id), s);
  });

  it('id desconocido o no textual: null', () => {
    const store = new SessionStore();
    assert.equal(store.get('nope'), null);
    assert.equal(store.get(undefined), null);
  });

  it('caduca por inactividad; la actividad la prolonga', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now });
    const s = store.create('acc-1');
    c.advance(29 * MIN);
    store.touch(s.id);
    c.advance(29 * MIN);
    assert.ok(store.get(s.id), 'sigue viva: hubo actividad hace 29 min');
    c.advance(1 * MIN);
    assert.equal(store.get(s.id), null);
    assert.equal(store.size, 0, 'la sesión caducada se elimina al consultarla');
  });

  it('caducidad absoluta de 12 h aunque haya actividad continua', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now });
    const s = store.create('acc-1');
    for (let i = 0; i < 12 * 4 - 1; i += 1) {
      c.advance(15 * MIN);
      store.touch(s.id);
      assert.ok(store.get(s.id));
    }
    c.advance(15 * MIN);
    assert.equal(store.get(s.id), null);
  });

  it('destroy elimina la sesión', () => {
    const store = new SessionStore();
    const s = store.create('acc-1');
    assert.equal(store.destroy(s.id), true);
    assert.equal(store.get(s.id), null);
    assert.equal(store.destroy(undefined), false);
  });

  it('límite por cuenta: al superarlo se descarta la sesión más antigua de esa cuenta', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now, maxPerAccount: 2 });
    const a = store.create('acc-1');
    c.advance(1);
    const b = store.create('acc-1');
    const other = store.create('acc-2');
    c.advance(1);
    const d = store.create('acc-1');
    assert.equal(store.get(a.id), null);
    assert.ok(store.get(b.id));
    assert.ok(store.get(d.id));
    assert.ok(store.get(other.id), 'no afecta a otras cuentas');
  });

  it('límite global: rechaza sesiones nuevas (tras intentar limpiar las caducadas)', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now, maxTotal: 2 });
    store.create('a');
    store.create('b');
    assert.throws(() => store.create('c'), SessionLimitError);
    c.advance(SESSION_IDLE_TIMEOUT_MS);
    assert.ok(store.create('c'), 'las caducadas liberan espacio');
  });

  it('sweep retira solo las caducadas', () => {
    const c = clock();
    const store = new SessionStore({ now: c.now });
    const old = store.create('a');
    c.advance(20 * MIN);
    const fresh = store.create('b');
    c.advance(15 * MIN);
    assert.equal(store.sweep(), 1);
    assert.equal(store.get(old.id), null);
    assert.ok(store.get(fresh.id));
  });

  it('limpieza periódica con temporizador; se detiene con stopCleanup', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      const c = clock();
      const store = new SessionStore({ now: c.now, cleanupIntervalMs: MIN });
      store.create('a');
      store.startCleanup();
      c.advance(SESSION_IDLE_TIMEOUT_MS);
      mock.timers.tick(MIN);
      assert.equal(store.size, 0);
      store.stopCleanup();
      store.create('b');
      c.advance(SESSION_IDLE_TIMEOUT_MS);
      mock.timers.tick(5 * MIN);
      assert.equal(store.size, 1, 'sin limpieza tras stopCleanup');
    } finally {
      mock.timers.reset();
    }
  });

  it('un reinicio del proceso invalida las sesiones: otro almacén no las conoce', () => {
    const s = new SessionStore().create('a');
    assert.equal(new SessionStore().get(s.id), null);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { withSession } from '../../src/infrastructure/neo4j-session.js';

function fakeSession({ closeFailsWith } = {}) {
  const session = {
    closed: 0,
    async close() {
      session.closed += 1;
      if (closeFailsWith) throw closeFailsWith;
    },
  };
  return session;
}

const SENSITIVE = 'neo4j+s://usuario:clave@host.databases.neo4j.io';

describe('withSession', () => {
  it('devuelve el resultado y cierra la sesión una vez', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const session = fakeSession();
    const result = await withSession(() => session, async (s) => {
      assert.equal(s, session);
      return 'ok';
    });
    assert.equal(result, 'ok');
    assert.equal(session.closed, 1);
    assert.equal(logged.mock.callCount(), 0);
  });

  it('cierra la sesión y propaga el error de la operación', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const session = fakeSession();
    const failure = new Error('fallo');
    await assert.rejects(withSession(() => session, async () => { throw failure; }), (err) => err === failure);
    assert.equal(session.closed, 1);
    assert.equal(logged.mock.callCount(), 0);
  });

  it('si fallan la operación y el cierre, propaga el error original y registra el del cierre', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const session = fakeSession({ closeFailsWith: Object.assign(new Error(SENSITIVE), { code: 'SessionExpired' }) });
    const failure = new Error('fallo original');
    await assert.rejects(withSession(() => session, async () => { throw failure; }), (err) => err === failure);
    assert.equal(logged.mock.callCount(), 1);
  });

  it('si la operación terminó bien y solo falla el cierre, devuelve el resultado y registra el fallo', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const session = fakeSession({ closeFailsWith: Object.assign(new Error(SENSITIVE), { code: 'ServiceUnavailable' }) });
    const result = await withSession(() => session, async () => 'confirmado', { tag: 'elements' });
    assert.equal(result, 'confirmado');
    assert.equal(logged.mock.callCount(), 1);
    assert.equal(
      logged.mock.calls[0].arguments.join(' '),
      '[elements] Error al cerrar la sesión de Neo4j (ServiceUnavailable).',
    );
  });

  it('el registro no incluye el mensaje del error (puede contener el host)', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const closeError = new TypeError(SENSITIVE); // sin code: se usa el nombre
    await withSession(() => fakeSession({ closeFailsWith: closeError }), async () => 1);
    const line = logged.mock.calls[0].arguments.join(' ');
    assert.equal(line, '[neo4j] Error al cerrar la sesión de Neo4j (TypeError).');
    assert.ok(!line.includes('databases.neo4j.io'));
  });

  it('si no se puede abrir la sesión, propaga el error sin intentar cerrar', async () => {
    const failure = new Error('no se pudo abrir');
    await assert.rejects(withSession(() => { throw failure; }, async () => 1), (err) => err === failure);
  });
});

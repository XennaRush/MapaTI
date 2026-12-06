import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRunWrite } from '../../src/infrastructure/run-write.js';
import {
  NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue, WriteQueueFullError,
} from '../../src/infrastructure/write-queue.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/** Cola real con registro de llamadas a enqueue. */
function spyQueue() {
  const queue = new WriteQueue();
  const original = queue.enqueue.bind(queue);
  queue.enqueueCalls = 0;
  queue.enqueue = (operation) => {
    queue.enqueueCalls += 1;
    return original(operation);
  };
  return queue;
}

describe('createRunWrite', () => {
  it('exige openSession y una cola con enqueue', () => {
    assert.throws(() => createRunWrite({}), TypeError);
    assert.throws(() => createRunWrite({ openSession: () => ({}) }), TypeError);
    assert.throws(() => createRunWrite({ openSession: () => ({}), writeQueue: {} }), TypeError);
    assert.throws(() => createRunWrite({ openSession: 'x', writeQueue: new WriteQueue() }), TypeError);
  });

  it('encola la operación, abre la sesión con la cola ocupada y usa una executeWrite con timeout', async () => {
    const queue = spyQueue();
    const db = createFakeDb({ onRun: () => [{ ok: 1 }] });
    const activeAtOpen = [];
    const runWrite = createRunWrite({
      openSession: () => {
        activeAtOpen.push(queue.getStats().active);
        return db.openSession();
      },
      writeQueue: queue,
    });

    const result = await runWrite(async (tx) => {
      const r = await tx.run('RETURN 1 AS ok', { a: 1 });
      return r.records[0].get('ok');
    });

    assert.equal(result, 1);
    assert.equal(queue.enqueueCalls, 1);
    assert.deepEqual(activeAtOpen, [1]);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.equal(db.calls.executeWrite[0].config.timeout, NEO4J_WRITE_TRANSACTION_TIMEOUT_MS);
    assert.equal(NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, 30_000);
    assert.equal(db.calls.executeRead.length, 0);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(queue.getStats().active, 0);
  });

  it('propaga el error de la operación, cierra la sesión y libera la cola', async () => {
    const queue = new WriteQueue();
    const db = createFakeDb();
    const runWrite = createRunWrite({ openSession: db.openSession, writeQueue: queue });
    const failure = new Error('rechazo de negocio');

    await assert.rejects(runWrite(async () => { throw failure; }), (error) => error === failure);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().failed, 1);
  });

  it('un fallo al cerrar la sesión no oculta el resultado ni el error de la operación', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const closeError = Object.assign(new Error('socket closed by host.example'), { code: 'ServiceUnavailable' });
    const db = createFakeDb({ closeFailsWith: closeError });
    const runWrite = createRunWrite({ openSession: db.openSession, writeQueue: new WriteQueue(), tag: 'pruebas' });

    assert.equal(await runWrite(async () => 'confirmado'), 'confirmado');
    const failure = new Error('fallo de la operación');
    await assert.rejects(runWrite(async () => { throw failure; }), (error) => error === failure);

    assert.equal(db.calls.sessionsClosed, 2);
    assert.equal(logged.mock.callCount(), 2);
    for (const call of logged.mock.calls) {
      const line = call.arguments.join(' ');
      assert.match(line, /^\[pruebas\] /);
      assert.ok(line.includes('ServiceUnavailable'));
      assert.ok(!line.includes('host.example'));
    }
  });

  it('un error de la cola (503) se propaga sin abrir sesión', async () => {
    const db = createFakeDb();
    const runWrite = createRunWrite({
      openSession: db.openSession,
      writeQueue: { enqueue: () => Promise.reject(new WriteQueueFullError()) },
    });
    await assert.rejects(runWrite(async () => 'nunca'), WriteQueueFullError);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('serializa operaciones concurrentes: nunca dos transacciones a la vez', async () => {
    const db = createFakeDb();
    let running = 0;
    let maxRunning = 0;
    const order = [];
    const runWrite = createRunWrite({ openSession: db.openSession, writeQueue: new WriteQueue() });
    const work = (name, delay) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      order.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, delay));
      order.push(`end ${name}`);
      running -= 1;
      return name;
    };

    const results = await Promise.all([runWrite(work('a', 10)), runWrite(work('b', 1)), runWrite(work('c', 1))]);
    assert.deepEqual(results, ['a', 'b', 'c']);
    assert.equal(maxRunning, 1);
    assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import {
  WRITE_QUEUE_MAX_PENDING,
  WRITE_QUEUE_TIMEOUT_MS,
  WriteQueue,
  WriteQueueError,
  WriteQueueFullError,
  WriteQueueTimeoutError,
  writeQueue,
} from '../../src/infrastructure/write-queue.js';

/** Promesa controlable desde fuera, para bloquear la cola a voluntad. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('WriteQueue', () => {
  it('ejecuta las operaciones en orden FIFO', async () => {
    const queue = new WriteQueue();
    const order = [];
    // Duraciones decrecientes: si no hubiera orden, terminarían al revés.
    const tasks = [30, 20, 10, 0].map((ms, i) =>
      queue.enqueue(async () => {
        order.push(`start-${i}`);
        await delay(ms);
        order.push(`end-${i}`);
      }),
    );
    await Promise.all(tasks);
    assert.deepEqual(order, [
      'start-0', 'end-0', 'start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3',
    ]);
  });

  it('nunca ejecuta más de una operación a la vez', async () => {
    const queue = new WriteQueue();
    let running = 0;
    let maxRunning = 0;
    const tasks = Array.from({ length: 10 }, (_, i) =>
      queue.enqueue(async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        assert.equal(queue.getStats().active, 1);
        await delay(i % 3);
        running -= 1;
      }),
    );
    await Promise.all(tasks);
    assert.equal(maxRunning, 1);
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().pending, 0);
  });

  it('devuelve a cada solicitante el resultado de su operación', async () => {
    const queue = new WriteQueue();
    const results = await Promise.all([
      queue.enqueue(async () => ({ id: 'a' })),
      queue.enqueue(() => 42), // también admite funciones síncronas
      queue.enqueue(async () => {
        await delay(5);
        return 'c';
      }),
    ]);
    assert.deepEqual(results, [{ id: 'a' }, 42, 'c']);
  });

  it('propaga el error de la operación a quien la solicitó', async () => {
    const queue = new WriteQueue();
    const failure = new Error('fallo de la operación');
    await assert.rejects(queue.enqueue(async () => { throw failure; }), (err) => err === failure);
    // Los errores síncronos también se propagan como rechazo.
    await assert.rejects(queue.enqueue(() => { throw new RangeError('sync'); }), RangeError);
  });

  it('sigue procesando solicitudes después de una operación fallida', async () => {
    const queue = new WriteQueue();
    const first = queue.enqueue(async () => { throw new Error('falla'); });
    const second = queue.enqueue(async () => 'ok-2');
    const third = queue.enqueue(async () => 'ok-3');

    await assert.rejects(first, /falla/);
    assert.equal(await second, 'ok-2');
    assert.equal(await third, 'ok-3');

    const stats = queue.getStats();
    assert.equal(stats.failed, 1);
    assert.equal(stats.completed, 2);
    assert.equal(stats.active, 0);
  });

  it('rechaza nuevas solicitudes cuando la cola de espera está llena', async () => {
    const queue = new WriteQueue({ maxPending: 2 });
    const gate = deferred();
    const ran = [];

    const active = queue.enqueue(() => gate.promise); // en ejecución, no cuenta como espera
    const waiting = [1, 2].map((n) => queue.enqueue(() => ran.push(n)));
    assert.equal(queue.getStats().active, 1);
    assert.equal(queue.getStats().pending, 2);

    await assert.rejects(queue.enqueue(() => ran.push('extra')), (err) => {
      assert.ok(err instanceof WriteQueueFullError);
      assert.ok(err instanceof WriteQueueError);
      assert.equal(err.code, 'WRITE_QUEUE_FULL');
      assert.equal(err.status, 503);
      return true;
    });

    gate.resolve();
    await active;
    await Promise.all(waiting);
    assert.deepEqual(ran, [1, 2]); // la rechazada nunca se ejecutó
    assert.equal(queue.getStats().rejectedFull, 1);

    // Con la cola vacía vuelve a aceptar solicitudes.
    assert.equal(await queue.enqueue(() => 'de nuevo'), 'de nuevo');
  });

  it('rechaza por tiempo de espera las operaciones que no comienzan a tiempo', async () => {
    const queue = new WriteQueue({ queueTimeoutMs: 20 });
    const gate = deferred();

    const blocker = queue.enqueue(() => gate.promise);
    const waitingOp = queue.enqueue(() => 'no debería ejecutarse');

    await assert.rejects(waitingOp, (err) => {
      assert.ok(err instanceof WriteQueueTimeoutError);
      assert.ok(err instanceof WriteQueueError);
      assert.equal(err.code, 'WRITE_QUEUE_TIMEOUT');
      assert.equal(err.status, 503);
      return true;
    });
    const stats = queue.getStats();
    assert.equal(stats.pending, 0); // se retiró de la espera
    assert.equal(stats.rejectedTimeout, 1);

    gate.resolve('hecho');
    assert.equal(await blocker, 'hecho');
  });

  it('no cancela una operación ya iniciada aunque supere el tiempo de espera en cola', async () => {
    const queue = new WriteQueue({ queueTimeoutMs: 10 });
    const result = await queue.enqueue(async () => {
      await delay(40); // dura más que el tiempo de espera en cola
      return 'terminada';
    });
    assert.equal(result, 'terminada');
    assert.equal(queue.getStats().rejectedTimeout, 0);
  });

  it('no ejecuta después las operaciones expiradas', async () => {
    const queue = new WriteQueue({ queueTimeoutMs: 20 });
    const gate = deferred();
    const executed = [];

    const blocker = queue.enqueue(() => gate.promise);
    const expired = queue.enqueue(() => executed.push('expirada'));
    await assert.rejects(expired, WriteQueueTimeoutError);

    // Entra una nueva después de la expiración y luego se libera la cola.
    const later = queue.enqueue(() => executed.push('posterior'));
    gate.resolve();
    await blocker;
    await later;
    await delay(30); // margen por si algo quedara pendiente

    assert.deepEqual(executed, ['posterior']);
    assert.equal(queue.getStats().completed, 2); // blocker + posterior
  });

  it('rechaza operaciones que no son funciones', async () => {
    const queue = new WriteQueue();
    await assert.rejects(queue.enqueue('no es función'), TypeError);
  });

  it('exporta una instancia global con los parámetros iniciales', () => {
    assert.ok(writeQueue instanceof WriteQueue);
    const stats = writeQueue.getStats();
    assert.equal(stats.maxConcurrency, 1);
    assert.equal(stats.maxPending, WRITE_QUEUE_MAX_PENDING);
    assert.equal(stats.maxPending, 50);
    assert.equal(stats.queueTimeoutMs, WRITE_QUEUE_TIMEOUT_MS);
    assert.equal(stats.queueTimeoutMs, 15_000);
  });
});

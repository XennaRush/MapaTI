import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRunWrite } from '../../src/infrastructure/run-write.js';
import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { AUDIT_QUERIES } from '../../src/repositories/audit.repository.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/**
 * Escrituras auditadas (modelo v0.4): el AuditEvent se crea dentro de la misma
 * transacción executeWrite que el cambio del dominio, con fallo cerrado.
 */
const ACTOR = { actorId: 'aaaaaaaa-0000-4000-8000-000000000001', requestId: 'req-1' };
const RES = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function setup(dbOptions) {
  const queue = new WriteQueue();
  const original = queue.enqueue.bind(queue);
  queue.enqueueCalls = 0;
  queue.enqueue = (operation) => {
    queue.enqueueCalls += 1;
    return original(operation);
  };
  const db = createFakeDb(dbOptions);
  return { db, queue, runWrite: createRunWrite({ openSession: db.openSession, writeQueue: queue }) };
}

describe('runWrite con auditoría', () => {
  it('cambio y evento en UNA executeWrite, por la cola, con el evento al final', async () => {
    const { db, queue, runWrite } = setup({ onRun: () => [{ ok: 1 }] });
    const result = await runWrite(async (tx, audit) => {
      await tx.run('CAMBIO', {});
      audit.record({ action: 'element.updated', resourceType: 'Element', resourceId: RES.toUpperCase() });
      return 'hecho';
    }, { audit: ACTOR });
    assert.equal(result, 'hecho');
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.deepEqual(db.calls.runs.map((r) => r.query), ['CAMBIO', AUDIT_QUERIES.CREATE_AUDIT_EVENT]);
    const event = db.calls.committedAuditEvents[0];
    assert.match(event.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual({ ...event, id: 'x' }, {
      id: 'x', actorId: ACTOR.actorId, requestId: 'req-1', action: 'element.updated',
      resourceType: 'Element', resourceId: RES, outcome: 'success',
    });
  });

  it('el texto de la consulta del evento es fijo: actor y recurso viajan como parámetros', () => {
    const q = AUDIT_QUERIES.CREATE_AUDIT_EVENT;
    assert.match(q, /MERGE \(a:AuditEvent \{id: \$id\}\)/);
    assert.match(q, /a\.occurredAt = datetime\(\)/, 'la fecha la pone la base, no el cliente');
    for (const p of ['actorId', 'action', 'resourceType', 'resourceId', 'outcome', 'requestId']) {
      assert.match(q, new RegExp(`\\$${p}\\b`));
    }
  });

  it('fallo cerrado: si la escritura del evento falla, la transacción entera falla', async () => {
    const failure = Object.assign(new Error('fallo del evento'), { code: 'Neo.TransientError' });
    const { db, queue, runWrite } = setup({ auditFailsWith: failure });
    await assert.rejects(runWrite(async (tx, audit) => {
      await tx.run('CAMBIO', {});
      audit.record({ action: 'element.created', resourceType: 'Element', resourceId: RES });
      return 'no debe llegar';
    }, { audit: ACTOR }), /fallo del evento/);
    assert.deepEqual(db.calls.committedAuditEvents, []);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(queue.getStats().active, 0);
  });

  it('fallo cerrado: una escritura auditada que no declara evento se revierte', async () => {
    const { runWrite } = setup();
    await assert.rejects(
      runWrite(async (tx) => { await tx.run('CAMBIO', {}); }, { audit: ACTOR }),
      /sin evento de auditoría/,
    );
  });

  it('fallo cerrado: acción, tipo o id fuera de catálogo revierten la operación', async () => {
    const { db, runWrite } = setup();
    for (const event of [
      { action: 'element.destroyed', resourceType: 'Element', resourceId: RES },
      { action: 'element.created', resourceType: 'Planeta', resourceId: RES },
      { action: 'element.created', resourceType: 'Element', resourceId: 'texto libre' },
    ]) {
      await assert.rejects(runWrite(async (tx, audit) => { audit.record(event); }, { audit: ACTOR }));
    }
    assert.deepEqual(db.calls.auditEvents, []);
  });

  it('sin actor no hay escritura auditada (y no se abre sesión)', async () => {
    const { db, runWrite } = setup();
    for (const audit of [{}, { actorId: '' }, { actorId: 42 }, null]) {
      assert.throws(() => runWrite(async () => {}, { audit }), /sin actor/);
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('un error del dominio (409) revierte también el evento declarado antes', async () => {
    const { db, runWrite } = setup();
    await assert.rejects(runWrite(async (tx, audit) => {
      audit.record({ action: 'element.created', resourceType: 'Element', resourceId: RES });
      throw Object.assign(new Error('conflicto'), { status: 409 });
    }, { audit: ACTOR }), /conflicto/);
    assert.deepEqual(db.calls.auditEvents, []);
  });

  it('reintento del driver: el evento usa el mismo id en los dos intentos (sin duplicados)', async () => {
    const { db, runWrite } = setup({ replayWrite: true });
    await runWrite(async (tx, audit) => {
      audit.record({ action: 'element.created', resourceType: 'Element', resourceId: RES });
    }, { audit: ACTOR });
    assert.equal(db.calls.auditEvents.length, 2);
    assert.equal(db.calls.auditEvents[0].id, db.calls.auditEvents[1].id);
    assert.equal(db.calls.committedAuditEvents.length, 1);
  });

  it('requestId ausente: el evento lo omite (null), nunca uno inventado', async () => {
    const { db, runWrite } = setup();
    await runWrite(async (tx, audit) => {
      audit.record({ action: 'user.created', resourceType: 'UserAccount', resourceId: RES });
    }, { audit: { actorId: 'system' } });
    assert.equal(db.calls.committedAuditEvents[0].requestId, null);
    assert.equal(db.calls.committedAuditEvents[0].actorId, 'system');
  });

  it('el registrador no admite datos fuera del contrato (descripciones, emails, cuerpos)', async () => {
    const { db, runWrite } = setup();
    await runWrite(async (tx, audit) => {
      audit.record({
        action: 'incident.updated', resourceType: 'Incident', resourceId: RES, description: 'texto', email: 'a@b.c',
      });
    }, { audit: ACTOR });
    assert.deepEqual(Object.keys(db.calls.committedAuditEvents[0]).sort(),
      ['action', 'actorId', 'id', 'outcome', 'requestId', 'resourceId', 'resourceType']);
  });

  it('sin opción audit, runWrite se comporta como antes (escrituras no auditadas: refreshDisplayName)', async () => {
    const { db, runWrite } = setup();
    await runWrite(async (tx) => { await tx.run('CAMBIO', {}); });
    assert.deepEqual(db.calls.auditEvents, []);
  });
});

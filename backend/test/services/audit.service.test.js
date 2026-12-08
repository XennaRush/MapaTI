import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { AUDIT_QUERIES, toAuditEvent } from '../../src/repositories/audit.repository.js';
import { createAuditService } from '../../src/services/audit.service.js';
import {
  AUDIT_ACTIONS, connectionResourceId, dependencyResourceId, validateListAuditEventsQuery,
} from '../../src/validation/audit.validation.js';
import { createFakeDb, FIXED_NOW, scriptedQueries } from '../helpers/fake-neo4j.js';

const ACTOR = 'aaaaaaaa-0000-4000-8000-000000000001';
const RES = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const RES2 = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

function eventNode(props = {}) {
  return {
    labels: ['AuditEvent'],
    properties: {
      id: 'cccccccc-0000-4000-8000-000000000001', actorId: ACTOR, action: 'element.created',
      resourceType: 'Element', resourceId: RES, occurredAt: FIXED_NOW, outcome: 'success', requestId: 'req-1', ...props,
    },
  };
}

describe('validateListAuditEventsQuery', () => {
  it('valores por defecto: página 1, 20 por página, sin filtros', () => {
    assert.deepEqual(validateListAuditEventsQuery({}), {
      page: 1, limit: 20, skip: 0, actorId: null, resourceType: null, resourceId: null,
      outcome: null, action: null, from: null, to: null,
    });
  });

  it('filtros válidos normalizados', () => {
    const q = validateListAuditEventsQuery({
      page: '2', limit: '50', actorId: ACTOR.toUpperCase(), resourceType: 'Element', resourceId: RES.toUpperCase(),
      outcome: 'denied', action: 'authz.denied', from: '2026-12-01T00:00:00Z', to: '2026-12-08T10:00:00+01:00',
    });
    assert.equal(q.skip, 50);
    assert.equal(q.actorId, ACTOR);
    assert.equal(q.resourceId, RES);
    assert.equal(q.from, '2026-12-01T00:00:00.000Z');
    assert.equal(q.to, '2026-12-08T09:00:00.000Z');
  });

  it('actorId «system» y resourceId compuesto de relaciones', () => {
    const q = validateListAuditEventsQuery({ actorId: 'system', resourceId: `${RES}:${RES2}` });
    assert.equal(q.actorId, 'system');
    assert.equal(q.resourceId, `${RES}:${RES2}`);
  });

  it('límite máximo 100 y valores no válidos: 400', () => {
    for (const query of [
      { limit: '101' }, { limit: '0' }, { page: '0' }, { actorId: 'ana@example.com' }, { actorId: 'texto' },
      { resourceType: 'Planeta' }, { resourceId: 'abc' }, { outcome: 'ok' }, { action: 'x.y' },
      { from: '2026-12-01' }, { from: 'ayer' }, { from: '2026-12-08T00:00:00Z', to: '2026-12-01T00:00:00Z' },
      { email: 'a@b.c' }, { page: ['1', '2'] },
    ]) {
      assert.throws(() => validateListAuditEventsQuery(query), (e) => e.status === 400, JSON.stringify(query));
    }
  });

  it('ids compuestos: dependencia dirigida; conexión ordenada', () => {
    assert.equal(dependencyResourceId(RES2, RES), `${RES2}:${RES}`);
    assert.equal(connectionResourceId(RES, RES2), connectionResourceId(RES2, RES));
  });

  it('el catálogo incluye todas las operaciones auditadas y authz.denied', () => {
    for (const a of ['element.created', 'element.updated', 'element.deactivated', 'element.reactivated',
      'dependency.created', 'dependency.deleted', 'connection.created', 'connection.deleted',
      'incident.created', 'incident.updated', 'incident.started', 'incident.resolved', 'incident.closed',
      'incident.deleted', 'incident.assigned', 'incident.reassigned', 'incident.unassigned',
      'technician.created', 'technician.updated', 'technician.deactivated', 'technician.reactivated',
      'user.created', 'authz.denied']) {
      assert.ok(AUDIT_ACTIONS.includes(a), a);
    }
    assert.ok(!AUDIT_ACTIONS.some((a) => /read|list|impact|query/.test(a)), 'no se auditan lecturas ni el análisis de impacto');
  });
});

describe('audit.repository', () => {
  it('solo crea y lee: ninguna consulta modifica ni elimina eventos existentes', () => {
    for (const [name, q] of Object.entries(AUDIT_QUERIES)) {
      assert.doesNotMatch(q, /\bDELETE\b|\bREMOVE\b|DETACH/, name);
      if (name !== 'CREATE_AUDIT_EVENT') assert.doesNotMatch(q, /\b(SET|MERGE|CREATE)\b/, name);
    }
    assert.match(AUDIT_QUERIES.CREATE_AUDIT_EVENT, /ON CREATE SET/, 'un MERGE repetido no sobrescribe');
  });

  it('AuditEvent sin relaciones con el grafo de infraestructura', () => {
    for (const q of Object.values(AUDIT_QUERIES)) assert.doesNotMatch(q, /-\[|\]-/);
  });

  it('el listado ordena por occurredAt descendente y lee solo displayName de la cuenta (nunca email)', () => {
    const q = AUDIT_QUERIES.LIST_AUDIT_EVENTS;
    assert.match(q, /ORDER BY a\.occurredAt DESC, a\.id DESC/);
    assert.match(q, /OPTIONAL MATCH \(u:UserAccount \{id: a\.actorId\}\)/);
    assert.match(q, /u\.displayName AS actorDisplayName/);
    assert.doesNotMatch(q, /email|issuer|subject/);
  });

  it('toAuditEvent: contrato público sin datos ajenos al modelo', () => {
    const node = eventNode({ email: 'no@debe.salir', description: 'x' });
    assert.deepEqual(toAuditEvent(node, 'Ana Admin'), {
      id: 'cccccccc-0000-4000-8000-000000000001',
      actor: { id: ACTOR, displayName: 'Ana Admin' },
      action: 'element.created', resourceType: 'Element', resourceId: RES,
      occurredAt: FIXED_NOW.toString(), outcome: 'success', requestId: 'req-1',
    });
    assert.deepEqual(toAuditEvent(eventNode({ resourceId: undefined, requestId: undefined }), null).actor,
      { id: ACTOR, displayName: null });
  });
});

describe('auditService', () => {
  function setup(handlers = {}, dbOptions = {}) {
    const db = createFakeDb({ onRun: scriptedQueries(handlers), ...dbOptions });
    const queue = new WriteQueue();
    return { db, queue, service: createAuditService({ openSession: db.openSession, writeQueue: queue }) };
  }

  it('exige openSession y writeQueue', () => {
    assert.throws(() => createAuditService({}), TypeError);
  });

  it('listAuditEvents: conteo y página en una lectura, filtros como parámetros, displayName del actor', async () => {
    const { db, service } = setup({
      [AUDIT_QUERIES.COUNT_AUDIT_EVENTS]: () => [{ total: neo4j.int(21) }],
      [AUDIT_QUERIES.LIST_AUDIT_EVENTS]: () => [{ a: eventNode(), actorDisplayName: 'Ana Admin' }],
    });
    const result = await service.listAuditEvents({ page: '2', limit: '20', outcome: 'success', resourceType: 'Element' });
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0, 'consultar no escribe (no se audita la consulta)');
    assert.deepEqual(result.pagination, { page: 2, limit: 20, total: 21, totalPages: 2, hasNextPage: false, hasPreviousPage: true });
    assert.equal(result.items[0].actor.displayName, 'Ana Admin');
    const list = db.calls.runs[1].params;
    assert.equal(list.outcome, 'success');
    assert.equal(list.resourceType, 'Element');
    assert.equal(list.actorId, null);
    assert.equal(neo4j.integer.toNumber(list.skip), 20);
    assert.equal(neo4j.integer.toNumber(list.limit), 20);
  });

  it('página fuera de rango: no consulta la lista', async () => {
    const { db, service } = setup({ [AUDIT_QUERIES.COUNT_AUDIT_EVENTS]: () => [{ total: neo4j.int(3) }] });
    const result = await service.listAuditEvents({ page: '5' });
    assert.deepEqual(result.items, []);
    assert.equal(db.calls.runs.length, 1);
  });

  it('parámetros no válidos: 400 sin abrir sesión', async () => {
    const { db, service } = setup();
    await assert.rejects(service.listAuditEvents({ limit: '500' }), (e) => e.status === 400);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('recordDenied: evento authz.denied/denied en su propia transacción por la cola', async () => {
    const { db, queue, service } = setup();
    const enqueue = queue.enqueue.bind(queue);
    let enqueued = 0;
    queue.enqueue = (op) => { enqueued += 1; return enqueue(op); };
    await service.recordDenied({ actorId: ACTOR, requestId: 'req-9', resourceType: 'Incident', resourceId: RES });
    assert.equal(enqueued, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.deepEqual({ ...db.calls.committedAuditEvents[0], id: 'x' }, {
      id: 'x', actorId: ACTOR, requestId: 'req-9', action: 'authz.denied',
      resourceType: 'Incident', resourceId: RES, outcome: 'denied',
    });
  });

  it('recordDenied sin resourceId (creación): lo omite', async () => {
    const { db, service } = setup();
    await service.recordDenied({ actorId: ACTOR, requestId: 'r', resourceType: 'Element' });
    assert.equal(db.calls.committedAuditEvents[0].resourceId, null);
  });

  it('recordDenied rechaza datos fuera de contrato (el llamador aplica el fallo abierto)', async () => {
    const { db, service } = setup();
    await assert.rejects(service.recordDenied({ actorId: ACTOR, resourceType: 'Planeta' }));
    await assert.rejects(service.recordDenied({ actorId: ACTOR, resourceType: 'Element', resourceId: 'a@b.c' }));
    await assert.rejects(service.recordDenied({ resourceType: 'Element' }), /sin actor/);
    assert.deepEqual(db.calls.auditEvents, []);
  });

  it('no ofrece operaciones para modificar ni eliminar eventos', () => {
    const { service } = setup();
    assert.deepEqual(Object.keys(service).sort(), ['listAuditEvents', 'recordDenied']);
  });
});

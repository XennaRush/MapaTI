import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import * as repo from '../../src/repositories/incident.repository.js';
import { createFakeDb, FIXED_NOW } from '../helpers/fake-neo4j.js';

/**
 * Pruebas del repositorio: texto de las consultas (inspección estática) y
 * traducción de resultados con un driver simulado. No demuestran que Neo4j
 * acepte las consultas ni lo que calcularía: eso queda pendiente de AuraDB.
 */

const Q = repo.INCIDENT_QUERIES;
const ID = '11111111-1111-4111-8111-111111111111';
const EL = '22222222-2222-4222-8222-222222222222';
const TEC = '33333333-3333-4333-8333-333333333333';

const allQueries = () => Object.entries(Q).flatMap(([name, q]) =>
  (typeof q === 'string' ? [[name, q]] : Object.entries(q).map(([k, v]) => [`${name}.${k}`, v])));

const incidentNode = (extra = {}) => ({
  labels: ['Incident'],
  properties: {
    id: ID, title: 'Falla', severity: 'high', status: 'open', reportedAt: FIXED_NOW, updatedAt: FIXED_NOW, ...extra,
  },
});

async function run(fn, rows) {
  const db = createFakeDb({ onRun: () => rows });
  const session = db.openSession();
  const result = await session.executeWrite((tx) => fn(tx));
  return { result, db };
}

describe('INCIDENT_QUERIES: inspección estática', () => {
  it('ninguna consulta usa DETACH DELETE, apoc ni concatena valores del usuario', () => {
    for (const [name, q] of allQueries()) {
      assert.doesNotMatch(q, /DETACH/i, name);
      assert.doesNotMatch(q, /apoc\./i, name);
      assert.doesNotMatch(q, /\$\{/, name); // ninguna plantilla sin resolver
    }
  });

  it('OCCURRED_ON y ASSIGNED_TO solo en su dirección del modelo', () => {
    for (const [name, q] of allQueries()) {
      assert.doesNotMatch(q, /<-\[:?\w*:?(OCCURRED_ON|ASSIGNED_TO)/, name);
      for (const m of q.matchAll(/-\[[^\]]*(OCCURRED_ON|ASSIGNED_TO)[^\]]*\]-(?!>)/g)) {
        assert.fail(`${name}: relación sin dirección: ${m[0]}`);
      }
    }
  });

  it('CREATE_INCIDENT: MATCH del elemento, MERGE idempotente, status open y fechas del servidor', () => {
    const q = Q.CREATE_INCIDENT;
    assert.match(q, /MATCH \(e:Element \{id: \$elementId\}\)/);
    assert.match(q, /MERGE \(i:Incident \{id: \$id\}\)\s+ON CREATE SET/);
    assert.doesNotMatch(q, /ON MATCH/);
    assert.match(q, /i\.status = 'open'/);
    assert.match(q, /i\.reportedAt = now,\s+i\.updatedAt = now/);
    assert.doesNotMatch(q, /resolvedAt/);
    assert.match(q, /MERGE \(i\)-\[:OCCURRED_ON\]->\(e\)/);
    assert.doesNotMatch(q, /SET e\.|MERGE \(e/); // nunca modifica ni crea el elemento
  });

  it('transiciones protegidas por el estado de origen (6.10)', () => {
    assert.match(Q.START_INCIDENT, /WHERE i\.status = 'open'\s+SET i\.status = 'in_progress', i\.updatedAt = datetime\(\)/);
    assert.match(Q.RESOLVE_INCIDENT, /WHERE i\.status = 'in_progress'/);
    assert.match(Q.RESOLVE_INCIDENT, /SET i\.status = 'resolved', i\.resolvedAt = now, i\.updatedAt = now/);
    assert.match(Q.CLOSE_INCIDENT, /WHERE i\.status = 'resolved'\s+SET i\.status = 'closed', i\.updatedAt = datetime\(\)/);
    assert.doesNotMatch(Q.CLOSE_INCIDENT, /resolvedAt/);
    assert.doesNotMatch(Q.START_INCIDENT, /resolvedAt/);
  });

  it('edición protegida por estado; no toca status ni fechas del cliente', () => {
    assert.match(Q.UPDATE_INCIDENT, /WHERE i\.status IN \['open', 'in_progress'\]/);
    assert.match(Q.UPDATE_INCIDENT, /SET i \+= \$changes, i\.updatedAt = datetime\(\)/);
  });

  it('asignación: MATCH (nunca MERGE) del técnico, activo, sustitución en la misma consulta', () => {
    const q = Q.ASSIGN_TECHNICIAN;
    assert.match(q, /WHERE i\.status IN \['open', 'in_progress'\]/);
    assert.match(q, /MATCH \(t:Technician \{id: \$technicianId\}\)\s+WHERE t\.active = true/);
    assert.doesNotMatch(q, /MERGE \(t/);
    assert.match(q, /OPTIONAL MATCH \(i\)-\[old:ASSIGNED_TO\]->\(:Technician\)\s+DELETE old/);
    assert.match(q, /MERGE \(i\)-\[:ASSIGNED_TO\]->\(t\)/);
    assert.match(q, /SET i\.updatedAt = datetime\(\)/);
    assert.match(Q.UNASSIGN_TECHNICIAN, /WHERE i\.status IN \['open', 'in_progress'\]\s+DELETE r/);
    assert.match(Q.UNASSIGN_TECHNICIAN, /SET i\.updatedAt = datetime\(\)/);
  });

  it('eliminación: solo open, sin otras relaciones, borra solo OCCURRED_ON/ASSIGNED_TO salientes y el incidente', () => {
    const q = Q.DELETE_INCIDENT;
    assert.match(q, /WHERE i\.status = 'open'/);
    assert.match(q, /COUNT \{ \(i\)--\(\) \} =/);
    assert.match(q, /OPTIONAL MATCH \(i\)-\[r:OCCURRED_ON\|ASSIGNED_TO\]->\(\)/);
    assert.match(q, /FOREACH \(rel IN relationships \| DELETE rel\)\s+DELETE i/);
    assert.doesNotMatch(q, /DELETE (e|t)\b/);
  });

  it('listado: diez variantes fijas, parámetros, desempate por id y orden repetido tras collect', () => {
    const keys = Object.keys(Q.LIST_INCIDENTS).sort();
    assert.deepEqual(keys, [
      'reportedAt:asc', 'reportedAt:desc', 'severity:asc', 'severity:desc', 'status:asc', 'status:desc',
      'title:asc', 'title:desc', 'updatedAt:asc', 'updatedAt:desc',
    ]);
    for (const q of Object.values(Q.LIST_INCIDENTS)) {
      assert.match(q, /SKIP \$skip\s+LIMIT \$limit/);
      const orders = [...q.matchAll(/ORDER BY (.+)/g)].map((m) => m[1]);
      assert.equal(orders.length, 2);
      assert.equal(orders[0], orders[1]);
      assert.match(orders[0], /i\.id ASC$/);
    }
    assert.match(Q.LIST_INCIDENTS['severity:desc'], /WHEN 'critical' THEN 4 END DESC/);
    assert.match(Q.COUNT_INCIDENTS, /toLower\(i\.title\) CONTAINS toLower\(\$search\)/);
    assert.match(Q.COUNT_INCIDENTS, /EXISTS \{ \(i\)-\[:OCCURRED_ON\]->\(:Element \{id: \$elementId\}\) \}/);
  });

  it('incidentes de un elemento: (Incident)-[:OCCURRED_ON]->(Element) y orden estable', () => {
    assert.match(Q.LIST_ELEMENT_INCIDENTS, /OPTIONAL MATCH \(i:Incident\)-\[:OCCURRED_ON\]->\(e\)/);
    assert.match(Q.LIST_ELEMENT_INCIDENTS, /ORDER BY i\.reportedAt DESC, i\.id ASC/);
  });
});

describe('traducción de resultados', () => {
  it('createIncident envía los parámetros y devuelve el id o null', async () => {
    const data = { id: ID, elementId: EL, title: 'T', severity: 'low', optional: { description: 'd' } };
    const { result, db } = await run((tx) => repo.createIncident(tx, data), [{ id: ID }]);
    assert.equal(result, ID);
    assert.deepEqual(db.calls.runs[0].params, data);
    assert.equal((await run((tx) => repo.createIncident(tx, data), [])).result, null);
  });

  it('findIncidentById: fechas ISO, resolvedAt null, element y technician', async () => {
    const rows = [{
      i: incidentNode({ description: 'd' }),
      elements: [{ name: 'NAS', id: EL, kind: 'storage', status: 'inactive' }],
      technicians: [{ name: 'Ana', id: TEC, active: false }],
    }];
    const { result } = await run((tx) => repo.findIncidentById(tx, ID), rows);
    assert.deepEqual(result, {
      id: ID, title: 'Falla', description: 'd', severity: 'high', status: 'open',
      reportedAt: FIXED_NOW.toString(), updatedAt: FIXED_NOW.toString(), resolvedAt: null,
      element: { id: EL, name: 'NAS', kind: 'storage', status: 'inactive' },
      technician: { id: TEC, name: 'Ana', active: false },
    });
    assert.deepEqual(Object.keys(result.element), ['id', 'name', 'kind', 'status']);
  });

  it('findIncidentById: sin técnico, sin description, resolvedAt presente; sin filas => null', async () => {
    const rows = [{ i: incidentNode({ status: 'resolved', resolvedAt: FIXED_NOW }), elements: [], technicians: [] }];
    const { result } = await run((tx) => repo.findIncidentById(tx, ID), rows);
    assert.equal(result.technician, null);
    assert.equal(result.element, null);
    assert.equal(result.resolvedAt, FIXED_NOW.toString());
    assert.equal('description' in result, false);
    assert.equal((await run((tx) => repo.findIncidentById(tx, ID), [])).result, null);
  });

  it('toIncident no expone propiedades ajenas al modelo', () => {
    const out = repo.toIncident(incidentNode({ secret: 'x' }));
    assert.equal('secret' in out, false);
  });

  it('countIncidents y listIncidents: filtros a null, SKIP/LIMIT enteros de Neo4j', async () => {
    const { result: total, db } = await run((tx) => repo.countIncidents(tx, { status: 'open' }), [{ total: neo4j.int(7) }]);
    assert.equal(total, 7);
    assert.deepEqual(db.calls.runs[0].params, { status: 'open', severity: null, elementId: null, search: null });

    const rows = [{ i: incidentNode(), elements: [], technicians: [] }];
    const listed = await run(
      (tx) => repo.listIncidents(tx, { sortBy: 'title', sortOrder: 'asc', skip: 20, limit: 10, search: 'x' }),
      rows,
    );
    const { query, params } = listed.db.calls.runs[0];
    assert.equal(query, Q.LIST_INCIDENTS['title:asc']);
    assert.ok(neo4j.isInt(params.skip) && neo4j.isInt(params.limit));
    assert.equal(params.skip.toNumber(), 20);
    assert.equal(params.limit.toNumber(), 10);
    assert.equal(params.search, 'x');
    assert.equal(listed.result.length, 1);

    await assert.rejects(
      run((tx) => repo.listIncidents(tx, { sortBy: 'id', sortOrder: 'asc', skip: 0, limit: 1 }), []),
      /Criterio de ordenación no soportado/,
    );
  });

  it('listElementIncidents: null si el elemento no existe; lista de incidentes', async () => {
    assert.equal((await run((tx) => repo.listElementIncidents(tx, EL), [])).result, null);
    const { result, db } = await run(
      (tx) => repo.listElementIncidents(tx, EL, { status: 'open' }),
      [{ elementId: EL, incidents: [incidentNode()] }],
    );
    assert.deepEqual(db.calls.runs[0].params, { elementId: EL, status: 'open', severity: null });
    assert.equal(result[0].id, ID);
  });

  it('getIncidentState convierte enteros; getTechnicianState', async () => {
    const { result } = await run((tx) => repo.getIncidentState(tx, ID), [{
      status: 'open', technicianIds: [TEC], occurredOn: neo4j.int(1), assignedTo: neo4j.int(1), relationships: neo4j.int(2),
    }]);
    assert.deepEqual(result, { status: 'open', technicianIds: [TEC], occurredOn: 1, assignedTo: 1, relationships: 2 });
    assert.equal((await run((tx) => repo.getIncidentState(tx, ID), [])).result, null);
    assert.deepEqual((await run((tx) => repo.getTechnicianState(tx, TEC), [{ active: true }])).result, { active: true });
    assert.equal((await run((tx) => repo.getTechnicianState(tx, TEC), [])).result, null);
  });

  it('escrituras protegidas: true si devolvieron fila, false si no', async () => {
    const cases = [
      [(tx) => repo.updateIncident(tx, ID, { title: 'x' }), Q.UPDATE_INCIDENT],
      [(tx) => repo.transitionIncident(tx, ID, 'start'), Q.START_INCIDENT],
      [(tx) => repo.transitionIncident(tx, ID, 'resolve'), Q.RESOLVE_INCIDENT],
      [(tx) => repo.transitionIncident(tx, ID, 'close'), Q.CLOSE_INCIDENT],
      [(tx) => repo.assignTechnician(tx, ID, TEC), Q.ASSIGN_TECHNICIAN],
      [(tx) => repo.unassignTechnician(tx, ID), Q.UNASSIGN_TECHNICIAN],
    ];
    for (const [fn, query] of cases) {
      const ok = await run(fn, [{ id: ID }]);
      assert.equal(ok.result, true);
      assert.equal(ok.db.calls.runs[0].query, query);
      assert.equal((await run(fn, [])).result, false);
    }
    assert.throws(() => repo.transitionIncident({}, ID, 'reopen'), /Transición no soportada/);
  });

  it('deleteIncident: número de relaciones borradas o null', async () => {
    assert.equal((await run((tx) => repo.deleteIncident(tx, ID), [{ deletedRelationships: neo4j.int(2) }])).result, 2);
    assert.equal((await run((tx) => repo.deleteIncident(tx, ID), [])).result, null);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import * as repo from '../../src/repositories/dashboard.repository.js';
import { DASHBOARD_LIST_LIMIT, DASHBOARD_QUERIES as Q } from '../../src/repositories/dashboard.repository.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/*
 * Texto de las consultas (lo que el doble no puede comprobar) y conversión de
 * filas. Que Neo4j 5.27 las acepta, sin productos cartesianos y como consultas
 * de solo lectura, se comprobó con EXPLAIN en AuraDB (api-dashboard.md).
 */

const ALL = Object.values(Q);
const oneLine = (q) => q.replace(/\s+/g, ' ').trim();

describe('dashboard.repository: texto de las consultas', () => {
  it('son cinco y todas de solo lectura (sin CREATE, MERGE, SET, DELETE, REMOVE ni procedimientos)', () => {
    assert.equal(ALL.length, 5);
    for (const q of ALL) {
      assert.doesNotMatch(q, /\b(CREATE|MERGE|SET|DELETE|DETACH|REMOVE|FOREACH|LOAD\s+CSV)\b/i);
      assert.doesNotMatch(q, /\bCALL\b/i);
    }
  });

  it('cada consulta tiene un único MATCH principal (sin MATCH independientes ni productos cartesianos)', () => {
    for (const q of ALL) {
      const topLevel = q.replace(/EXISTS\s*\{[\s\S]*?\}/g, '').match(/^\s*MATCH\b/gm) ?? [];
      assert.equal(topLevel.length, 1, q);
    }
  });

  it('nunca leen ni devuelven email, specialty ni description', () => {
    for (const q of ALL) assert.doesNotMatch(q, /email|specialty|description/i);
  });

  it('recientes: orden determinista (reportedAt DESC, id ASC) y LIMIT 5 antes de leer elemento y técnico', () => {
    const q = oneLine(Q.RECENT_INCIDENTS);
    assert.equal(DASHBOARD_LIST_LIMIT, 5);
    assert.match(q, /WITH i ORDER BY i\.reportedAt DESC, i\.id ASC LIMIT 5 RETURN/);
    assert.match(q, /\[\(i\)-\[:OCCURRED_ON\]->\(e:Element\) \| e \{ \.id, \.name \}\]/);
    assert.match(q, /\[\(i\)-\[:ASSIGNED_TO\]->\(t:Technician\) \| t \{ \.id, \.name \}\]/);
    assert.match(q, /ORDER BY i\.reportedAt DESC, i\.id ASC$/);
  });

  it('carga: count(DISTINCT i) de incidentes activos, orden por carga, nombre e id, LIMIT 5', () => {
    const q = oneLine(Q.TECHNICIAN_WORKLOAD);
    assert.match(q, /^MATCH \(i:Incident\)-\[:ASSIGNED_TO\]->\(t:Technician\) WHERE i\.status IN \$activeStatuses/);
    assert.match(q, /count\(DISTINCT i\) AS activeIncidents/);
    assert.match(q, /ORDER BY activeIncidents DESC, toLower\(t\.name\) ASC, t\.name ASC, t\.id ASC LIMIT 5/);
    assert.match(q, /RETURN t\.id AS id, t\.name AS name, t\.active AS active, activeIncidents/);
  });

  it('incidentes sin técnico y técnicos con carga: EXISTS por nodo (sí/no), dirección (Incident)->(Technician)', () => {
    assert.match(oneLine(Q.INCIDENT_COUNTS), /count\(CASE WHEN NOT EXISTS \{ \(i\)-\[:ASSIGNED_TO\]->\(:Technician\) \} THEN 1 END\) AS unassigned/);
    assert.match(oneLine(Q.TECHNICIAN_COUNTS), /EXISTS \{ MATCH \(i:Incident\)-\[:ASSIGNED_TO\]->\(t\) WHERE i\.status IN \$activeStatuses \}/);
  });

  it('los estados activos llegan como parámetro, no en el texto', () => {
    for (const q of [Q.TECHNICIAN_COUNTS, Q.TECHNICIAN_WORKLOAD]) {
      assert.match(q, /\$activeStatuses/);
      assert.doesNotMatch(q, /'open'|'in_progress'/);
    }
  });
});

describe('dashboard.repository: conversión de filas', () => {
  const run = (rows) => createFakeDb({ onRun: () => rows });
  const withTx = async (rows, fn) => {
    const { openSession } = run(rows);
    return openSession().executeRead((tx) => fn(tx));
  };

  it('Integer del driver -> number; agrupaciones tal cual', async () => {
    assert.deepEqual(await withTx([{ kind: 'server', status: 'active', total: neo4j.int(3) }], repo.countElements), [{ kind: 'server', status: 'active', total: 3 }]);
    assert.deepEqual(await withTx([{ status: 'open', severity: 'low', total: neo4j.int(2), unassigned: neo4j.int(1) }], repo.countIncidents), [{ status: 'open', severity: 'low', total: 2, unassigned: 1 }]);
    assert.deepEqual(await withTx([{ active: false, total: 4, withActiveIncidents: neo4j.int(1) }], (tx) => repo.countTechnicians(tx, { activeStatuses: [] })), [{ active: false, total: 4, withActiveIncidents: 1 }]);
    assert.deepEqual(await withTx([{ id: 'x', name: 'Ana', active: true, activeIncidents: neo4j.int(2) }], (tx) => repo.findTechnicianWorkload(tx, { activeStatuses: [] })), [{ id: 'x', name: 'Ana', active: true, activeIncidents: 2 }]);
  });

  it('recientes: DateTime -> ISO; elemento y técnico solo id y name (cualquier otra clave se descarta); sin técnico -> null', async () => {
    const reportedAt = new neo4j.types.DateTime(2026, 12, 7, 9, 0, 0, 0, 0);
    const [row, unassigned] = await withTx([
      { id: 'i1', title: 'T', status: 'open', severity: 'low', reportedAt, elements: [{ id: 'e1', name: 'E', kind: 'server' }], technicians: [{ id: 't1', name: 'Ana', email: 'a@b.test' }] },
      { id: 'i2', title: 'U', status: 'open', severity: 'low', reportedAt: null, elements: [], technicians: [] },
    ], repo.findRecentIncidents);
    assert.deepEqual(row, { id: 'i1', title: 'T', status: 'open', severity: 'low', reportedAt: reportedAt.toString(), element: { id: 'e1', name: 'E' }, technician: { id: 't1', name: 'Ana' } });
    assert.deepEqual(unassigned, { id: 'i2', title: 'U', status: 'open', severity: 'low', reportedAt: null, element: null, technician: null });
  });

  it('cada función ejecuta solo su consulta y los parámetros previstos', async () => {
    const db = run([]);
    await db.openSession().executeRead(async (tx) => {
      await repo.countElements(tx);
      await repo.countIncidents(tx);
      await repo.findRecentIncidents(tx);
      await repo.countTechnicians(tx, { activeStatuses: ['open'] });
      await repo.findTechnicianWorkload(tx, { activeStatuses: ['open'] });
    });
    assert.deepEqual(db.calls.runs.map((r) => [r.query, r.params]), [
      [Q.ELEMENT_COUNTS, undefined], [Q.INCIDENT_COUNTS, undefined], [Q.RECENT_INCIDENTS, undefined],
      [Q.TECHNICIAN_COUNTS, { activeStatuses: ['open'] }], [Q.TECHNICIAN_WORKLOAD, { activeStatuses: ['open'] }],
    ]);
  });
});

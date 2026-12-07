import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import * as repo from '../../src/repositories/technician.repository.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/**
 * Texto de las consultas (inspección estática) y traducción de resultados con
 * un driver simulado. No demuestra que Neo4j acepte las consultas.
 */

const Q = repo.TECHNICIAN_QUERIES;
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const all = () => Object.entries(Q).flatMap(([name, q]) =>
  (typeof q === 'string' ? [[name, q]] : Object.entries(q).map(([k, v]) => [`${name}.${k}`, v])));

async function run(fn, rows) {
  const db = createFakeDb({ onRun: () => rows });
  const result = await db.openSession().executeWrite((tx) => fn(tx));
  return { result, db };
}

const node = (props) => ({ labels: ['Technician'], properties: props });

describe('TECHNICIAN_QUERIES: inspección estática', () => {
  it('sin DELETE, sin relaciones, sin plantillas sin resolver', () => {
    for (const [name, q] of all()) {
      assert.doesNotMatch(q, /DELETE|REMOVE/i, name);
      assert.doesNotMatch(q, /-\[/, name);
      assert.doesNotMatch(q, /\$\{/, name);
    }
  });

  it('registro idempotente con active = true', () => {
    assert.match(Q.CREATE_TECHNICIAN, /MERGE \(t:Technician \{id: \$id\}\)\s+ON CREATE SET/);
    assert.doesNotMatch(Q.CREATE_TECHNICIAN, /ON MATCH/);
    assert.match(Q.CREATE_TECHNICIAN, /t\.active = true/);
    assert.match(Q.EMAIL_IN_USE, /MATCH \(t:Technician \{email: \$email\}\)\s+WHERE t\.id <> \$id/);
  });

  it('edición (PATCH): MATCH sin crear nodos, SET += $changes, sin tocar active, fechas ni relaciones', () => {
    assert.match(Q.UPDATE_TECHNICIAN, /^\s*MATCH \(t:Technician \{id: \$id\}\)\s+SET t \+= \$changes\s+RETURN t\s*$/);
    assert.doesNotMatch(Q.UPDATE_TECHNICIAN, /MERGE|CREATE|active|updatedAt|createdAt|DETACH/);
  });

  it('transiciones de active protegidas por el valor de origen', () => {
    assert.match(Q.DEACTIVATE_TECHNICIAN, /WHERE t\.active = true\s+SET t\.active = false/);
    assert.match(Q.REACTIVATE_TECHNICIAN, /WHERE t\.active = false\s+SET t\.active = true/);
  });

  it('listado: búsqueda solo en name, variantes fijas, desempate por id', () => {
    assert.deepEqual(Object.keys(Q.LIST_TECHNICIANS).sort(), ['name:asc', 'name:desc']);
    assert.match(Q.COUNT_TECHNICIANS, /toLower\(t\.name\) CONTAINS toLower\(\$search\)/);
    assert.doesNotMatch(Q.COUNT_TECHNICIANS, /email/);
    for (const q of Object.values(Q.LIST_TECHNICIANS)) {
      assert.match(q, /t\.id ASC\s+SKIP \$skip\s+LIMIT \$limit/);
    }
  });
});

describe('traducción de resultados', () => {
  it('toTechnician: solo propiedades del modelo; opcionales ausentes omitidas', () => {
    assert.deepEqual(repo.toTechnician(node({ id: ID, name: 'Ana', active: true, extra: 1 })),
      { id: ID, name: 'Ana', active: true });
    assert.deepEqual(repo.toTechnician(node({ id: ID, name: 'Ana', active: false, specialty: 'Redes', email: 'a@b.co' })),
      { id: ID, name: 'Ana', specialty: 'Redes', email: 'a@b.co', active: false });
  });

  it('createTechnician y emailInUse envían los parámetros', async () => {
    const created = await run((tx) => repo.createTechnician(tx, { id: ID, name: 'Ana', optional: {} }),
      [{ t: node({ id: ID, name: 'Ana', active: true }) }]);
    assert.deepEqual(created.db.calls.runs[0].params, { id: ID, name: 'Ana', optional: {} });
    assert.equal(created.result.active, true);

    const inUse = await run((tx) => repo.emailInUse(tx, 'a@b.co', ID), [{ inUse: true }]);
    assert.equal(inUse.result, true);
    assert.deepEqual(inUse.db.calls.runs[0].params, { email: 'a@b.co', id: ID });
    assert.equal((await run((tx) => repo.emailInUse(tx, 'a@b.co', ID), [{ inUse: null }])).result, false);
  });

  it('find, count, list, active, transiciones', async () => {
    assert.equal((await run((tx) => repo.findTechnicianById(tx, ID), [])).result, null);
    assert.equal((await run((tx) => repo.countTechnicians(tx, {}), [{ total: neo4j.int(3) }])).result, 3);

    const listed = await run((tx) => repo.listTechnicians(tx, { sortBy: 'name', sortOrder: 'desc', skip: 0, limit: 5, active: true }),
      [{ t: node({ id: ID, name: 'Ana', active: true }) }]);
    assert.equal(listed.db.calls.runs[0].query, Q.LIST_TECHNICIANS['name:desc']);
    assert.ok(neo4j.isInt(listed.db.calls.runs[0].params.limit));
    assert.deepEqual(listed.db.calls.runs[0].params.active, true);
    assert.equal(listed.db.calls.runs[0].params.search, null);
    await assert.rejects(run((tx) => repo.listTechnicians(tx, { sortBy: 'email', sortOrder: 'asc', skip: 0, limit: 1 }), []),
      /no soportado/);

    assert.deepEqual((await run((tx) => repo.getTechnicianActive(tx, ID), [{ active: false }])).result, { active: false });
    assert.equal((await run((tx) => repo.getTechnicianActive(tx, ID), [])).result, null);
    assert.equal((await run((tx) => repo.deactivateTechnician(tx, ID), [])).result, null);
    assert.equal((await run((tx) => repo.reactivateTechnician(tx, ID), [{ t: node({ id: ID, name: 'A', active: true }) }])).result.active, true);
  });
});

describe('updateTechnician', () => {
  it('envía id y changes tal cual (null = eliminar) y devuelve el técnico; sin filas: null', async () => {
    const changes = { name: 'Ana P.', specialty: null, email: 'ana@b.co' };
    const updated = await run((tx) => repo.updateTechnician(tx, ID, changes),
      [{ t: node({ id: ID, name: 'Ana P.', email: 'ana@b.co', active: false }) }]);
    assert.equal(updated.db.calls.runs[0].query, Q.UPDATE_TECHNICIAN);
    assert.deepEqual(updated.db.calls.runs[0].params, { id: ID, changes });
    assert.deepEqual(updated.result, { id: ID, name: 'Ana P.', email: 'ana@b.co', active: false });
    assert.equal((await run((tx) => repo.updateTechnician(tx, ID, { name: 'X' }), [])).result, null);
  });
});

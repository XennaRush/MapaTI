import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import * as repository from '../../src/repositories/relationship.repository.js';
import { RELATIONSHIP_QUERIES as Q } from '../../src/repositories/relationship.repository.js';
import { fakeRecord } from '../helpers/fake-neo4j.js';

/**
 * Pruebas del texto Cypher y de la lectura de resultados. No ejecutan Cypher:
 * que Neo4j acepte estas consultas y lo que realmente almacene se comprueba
 * contra una base real (integración con AuraDB, etapa posterior).
 */

const A = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const B = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

/** Transacción simulada: registra la consulta y devuelve las filas dadas. */
function fakeTx(rows = []) {
  const runs = [];
  return {
    runs,
    async run(query, params) {
      runs.push({ query, params });
      return { records: rows.map(fakeRecord) };
    },
  };
}

const normalize = (q) => q.replace(/\s+/g, ' ').trim();
const ALL = Object.entries(Q);
const WRITES = ['CREATE_DEPENDENCY', 'DELETE_DEPENDENCY', 'CREATE_CONNECTION', 'DELETE_CONNECTION'];

describe('consultas de relaciones (texto Cypher)', () => {
  it('son textos fijos: solo parámetros, sin interpolación', () => {
    for (const [name, query] of ALL) {
      assert.equal(typeof query, 'string', name);
      assert.ok(!query.includes('${'), name);
      const params = [...query.matchAll(/\$([A-Za-z]+)/g)].map((m) => m[1]);
      assert.ok(params.length > 0, `${name} no usa parámetros`);
      for (const p of params) {
        assert.ok(['firstId', 'secondId', 'fromId', 'toId', 'lowId', 'highId', 'elementId', 'otherId', 'id'].includes(p), `${name}: $${p}`);
      }
    }
  });

  it('localizan siempre nodos :Element por id con MATCH; nunca crean, fusionan ni borran nodos', () => {
    for (const [name, query] of ALL) {
      assert.ok(/\(\w+:Element \{id: \$\w+\}\)/.test(query), name);
      assert.ok(!/CREATE\s*\(/.test(query), `${name}: CREATE de nodo`);
      assert.ok(!/MERGE\s*\(\w+:/.test(query), `${name}: MERGE de nodo`);
      assert.ok(!/DETACH/.test(query), `${name}: DETACH`);
      assert.ok(!/DELETE\s+(a|b|e|first|second|low|high)\b/.test(query), `${name}: borra un nodo`);
    }
  });

  it('ninguna consulta asigna propiedades a nodos ni a relaciones', () => {
    for (const [name, query] of ALL) {
      assert.ok(!/\bSET\b/.test(query), name);
      assert.ok(!/\bREMOVE\b/.test(query), name);
      assert.ok(!/-\[\w*:(DEPENDS_ON|CONNECTED_TO) \{/.test(query), `${name}: relación con propiedades`);
    }
  });

  it('las de solo lectura no escriben', () => {
    for (const [name, query] of ALL.filter(([n]) => !WRITES.includes(n))) {
      assert.ok(!/\b(MERGE|CREATE|DELETE|SET)\b/.test(query), name);
    }
  });

  it('GET_PAIR_STATE devuelve siempre una fila, aunque falte algún elemento', () => {
    assert.equal(normalize(Q.GET_PAIR_STATE), normalize(`
      OPTIONAL MATCH (first:Element {id: $firstId})
      OPTIONAL MATCH (second:Element {id: $secondId})
      RETURN first IS NOT NULL AS firstExists, first.status AS firstStatus,
             second IS NOT NULL AS secondExists, second.status AS secondStatus`));
  });

  describe('DEPENDS_ON (dependiente -> requerido)', () => {
    it('WOULD_CREATE_CYCLE es la consulta del modelo (6.3): b llega a a, sin límite ni filtro de estado', () => {
      assert.equal(normalize(Q.WOULD_CREATE_CYCLE), normalize(`
        MATCH (a:Element {id: $fromId})
        MATCH (b:Element {id: $toId})
        RETURN EXISTS { MATCH (b)-[:DEPENDS_ON*1..]->(a) } AS wouldCreateCycle`));
      assert.ok(!/status/.test(Q.WOULD_CREATE_CYCLE));
      assert.ok(!/\*1\.\.\d/.test(Q.WOULD_CREATE_CYCLE));
    });

    it('DEPENDENCY_EXISTS busca la misma dirección que se crea', () => {
      assert.match(normalize(Q.DEPENDENCY_EXISTS), /EXISTS \{ MATCH \(a\)-\[:DEPENDS_ON\]->\(b\) \} AS alreadyExists/);
    });

    it('CREATE_DEPENDENCY: MERGE solo de la relación a -> b, con defensa de estado activo', () => {
      assert.equal(normalize(Q.CREATE_DEPENDENCY), normalize(`
        MATCH (a:Element {id: $fromId})
        MATCH (b:Element {id: $toId})
        WHERE a.status = 'active' AND b.status = 'active'
        MERGE (a)-[:DEPENDS_ON]->(b)
        RETURN a.id AS dependentId, b.id AS requiredId`));
    });

    it('DELETE_DEPENDENCY elimina solo la relación dirigida, sin condición de estado (6.15)', () => {
      assert.equal(normalize(Q.DELETE_DEPENDENCY), normalize(`
        MATCH (a:Element {id: $fromId})-[r:DEPENDS_ON]->(b:Element {id: $toId})
        DELETE r
        RETURN count(r) AS deleted`));
    });

    it('LIST_DEPENDENCIES: salientes (dependsOn) y entrantes (dependents), sin filtrar estado, en orden estable', () => {
      const q = normalize(Q.LIST_DEPENDENCIES);
      assert.match(q, /OPTIONAL MATCH \(e\)-\[:DEPENDS_ON\]->\(required:Element\)/);
      assert.match(q, /OPTIONAL MATCH \(dependent:Element\)-\[:DEPENDS_ON\]->\(e\)/);
      assert.match(q, /ORDER BY toLower\(required\.name\), required\.id/);
      assert.match(q, /ORDER BY toLower\(dependent\.name\), dependent\.id/);
      assert.match(q, /collect\(required \{ \.id, \.name, \.kind, \.status \}\) AS dependsOn/);
      assert.match(q, /collect\(dependent \{ \.id, \.name, \.kind, \.status \}\) AS dependents/);
      assert.ok(!/status\s*=/.test(q));
    });
  });

  describe('CONNECTED_TO (sin dirección de negocio)', () => {
    it('CONNECTION_EXISTS busca en cualquier dirección', () => {
      assert.match(normalize(Q.CONNECTION_EXISTS), /EXISTS \{ MATCH \(a\)-\[:CONNECTED_TO\]-\(b\) \} AS alreadyExists/);
    });

    it('CREATE_CONNECTION almacena del UUID menor al mayor, con defensa de estado activo (4.2)', () => {
      assert.equal(normalize(Q.CREATE_CONNECTION), normalize(`
        MATCH (low:Element {id: $lowId})
        MATCH (high:Element {id: $highId})
        WHERE low.status = 'active' AND high.status = 'active'
        MERGE (low)-[:CONNECTED_TO]->(high)
        RETURN low.id AS lowId, high.id AS highId`));
    });

    it('DELETE_CONNECTION y LIST_CONNECTIONS usan el patrón sin dirección', () => {
      assert.match(normalize(Q.DELETE_CONNECTION), /MATCH \(a:Element \{id: \$elementId\}\)-\[r:CONNECTED_TO\]-\(b:Element \{id: \$otherId\}\) DELETE r RETURN count\(r\) AS deleted/);
      const list = normalize(Q.LIST_CONNECTIONS);
      assert.match(list, /OPTIONAL MATCH \(e\)-\[:CONNECTED_TO\]-\(neighbor:Element\)/);
      assert.match(list, /ORDER BY toLower\(neighbor\.name\), neighbor\.id/);
      assert.match(list, /collect\(neighbor \{ \.id, \.name, \.kind, \.status \}\) AS connections/);
    });

    it('ninguna consulta de conexiones usa un patrón dirigido salvo la creación canónica', () => {
      for (const name of ['CONNECTION_EXISTS', 'DELETE_CONNECTION', 'LIST_CONNECTIONS']) {
        assert.ok(!/CONNECTED_TO\]->|<-\[\w*:CONNECTED_TO/.test(Q[name]), name);
      }
    });
  });
});

describe('funciones del repositorio de relaciones', () => {
  it('getPairState envía los dos id y lee las cuatro columnas', async () => {
    const tx = fakeTx([{ firstExists: true, firstStatus: 'active', secondExists: false, secondStatus: null }]);
    const state = await repository.getPairState(tx, A, B);
    assert.deepEqual(tx.runs, [{ query: Q.GET_PAIR_STATE, params: { firstId: A, secondId: B } }]);
    assert.deepEqual(state, { firstExists: true, firstStatus: 'active', secondExists: false, secondStatus: null });
  });

  it('las funciones de DEPENDS_ON envían fromId = dependiente y toId = requerido', async () => {
    for (const [fn, query, row] of [
      ['dependencyExists', Q.DEPENDENCY_EXISTS, { alreadyExists: false }],
      ['wouldCreateCycle', Q.WOULD_CREATE_CYCLE, { wouldCreateCycle: false }],
      ['createDependency', Q.CREATE_DEPENDENCY, { dependentId: A, requiredId: B }],
      ['deleteDependency', Q.DELETE_DEPENDENCY, { deleted: 1 }],
    ]) {
      const tx = fakeTx([row]);
      await repository[fn](tx, A, B);
      assert.deepEqual(tx.runs, [{ query, params: { fromId: A, toId: B } }], fn);
    }
  });

  it('dependencyExists, connectionExists y wouldCreateCycle devuelven el valor tal cual, o undefined sin filas', async () => {
    assert.equal(await repository.dependencyExists(fakeTx([{ alreadyExists: true }]), A, B), true);
    assert.equal(await repository.dependencyExists(fakeTx([]), A, B), undefined);
    assert.equal(await repository.wouldCreateCycle(fakeTx([{ wouldCreateCycle: null }]), A, B), null);
    assert.equal(await repository.wouldCreateCycle(fakeTx([]), A, B), undefined);
    assert.equal(await repository.connectionExists(fakeTx([{ alreadyExists: false }]), A, B), false);
  });

  it('createDependency y createConnection devuelven null sin filas', async () => {
    assert.equal(await repository.createDependency(fakeTx([]), A, B), null);
    assert.equal(await repository.createConnection(fakeTx([]), A, B), null);
    assert.deepEqual(await repository.createDependency(fakeTx([{ dependentId: A, requiredId: B }]), A, B), { dependentId: A, requiredId: B });
    const tx = fakeTx([{ lowId: A, highId: B }]);
    assert.deepEqual(await repository.createConnection(tx, A, B), { lowId: A, highId: B });
    assert.deepEqual(tx.runs[0].params, { lowId: A, highId: B });
  });

  it('las eliminaciones devuelven el número de relaciones borradas y aceptan Integer de Neo4j', async () => {
    assert.equal(await repository.deleteDependency(fakeTx([{ deleted: neo4j.int(1) }]), A, B), 1);
    assert.equal(await repository.deleteDependency(fakeTx([{ deleted: 0 }]), A, B), 0);
    const tx = fakeTx([{ deleted: 2 }]);
    assert.equal(await repository.deleteConnection(tx, B, A), 2);
    assert.deepEqual(tx.runs[0], { query: Q.DELETE_CONNECTION, params: { elementId: B, otherId: A } });
  });

  it('los listados devuelven null si el elemento no existe y las listas tal como llegan', async () => {
    assert.equal(await repository.listDependencies(fakeTx([]), A), null);
    assert.equal(await repository.listConnections(fakeTx([]), A), null);
    const deps = { elementId: A, dependsOn: [{ id: B }], dependents: [] };
    const tx = fakeTx([deps]);
    assert.deepEqual(await repository.listDependencies(tx, A), deps);
    assert.deepEqual(tx.runs[0], { query: Q.LIST_DEPENDENCIES, params: { id: A } });
    assert.deepEqual(await repository.listConnections(fakeTx([{ elementId: A, connections: [] }]), A), { elementId: A, connections: [] });
  });

  it('una columna ausente es un error, como en el driver', async () => {
    await assert.rejects(repository.getPairState(fakeTx([{ firstExists: true }]), A, B), /no field with key/);
    await assert.rejects(repository.listDependencies(fakeTx([{ elementId: A, dependsOn: [] }]), A), /no field with key/);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { classify, EXPECTED_CONSTRAINTS, label } from '../../src/scripts/neo4j-constraints.js';

const byName = (name) => EXPECTED_CONSTRAINTS.find((c) => c.name === name);
const existing = (name, label_, properties, type = 'UNIQUENESS') => ({ name, type, entityType: 'NODE', labels: [label_], properties });

describe('restricciones de db:init', () => {
  it('conserva las cuatro de v0.3 sin cambios y añade las dos de UserAccount', () => {
    assert.deepEqual(EXPECTED_CONSTRAINTS.map((c) => c.name), [
      'element_id_unique', 'incident_id_unique', 'technician_id_unique', 'technician_email_unique',
      'user_account_id_unique', 'user_account_identity_unique',
    ]);
    assert.equal(byName('technician_email_unique').cypher, 'CREATE CONSTRAINT technician_email_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.email IS UNIQUE');
    for (const c of EXPECTED_CONSTRAINTS) assert.match(c.cypher, /^CREATE CONSTRAINT \w+ IF NOT EXISTS /, 'aditivas e idempotentes');
    assert.equal(byName('user_account_identity_unique').cypher,
      'CREATE CONSTRAINT user_account_identity_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE');
    assert.ok(!EXPECTED_CONSTRAINTS.some((c) => /AuditEvent/.test(c.cypher)), 'AuditEvent todavía no se implementa');
  });

  it('restricción compuesta: equivalente solo con las mismas propiedades en el mismo orden', () => {
    const identity = byName('user_account_identity_unique');
    assert.equal(classify(identity, [existing('user_account_identity_unique', 'UserAccount', ['issuer', 'subject'])]).status, 'ok');
    assert.equal(classify(identity, [existing('otra', 'UserAccount', ['issuer', 'subject'], 'NODE_PROPERTY_UNIQUENESS')]).status, 'equivalent');
    assert.equal(classify(identity, [existing('otra', 'UserAccount', ['subject'])]).status, 'missing');
    assert.equal(classify(identity, [existing('user_account_identity_unique', 'UserAccount', ['subject', 'issuer'])]).status, 'conflict');
    assert.equal(label(identity), 'user_account_identity_unique -> (:UserAccount).(issuer, subject) IS UNIQUE');
  });

  it('las de una propiedad se clasifican como antes', () => {
    const id = byName('element_id_unique');
    assert.equal(classify(id, [existing('element_id_unique', 'Element', ['id'])]).status, 'ok');
    assert.equal(classify(id, [existing('element_id_unique', 'Element', ['name'])]).status, 'conflict');
    assert.equal(classify(id, []).status, 'missing');
    assert.equal(label(id), 'element_id_unique -> (:Element).id IS UNIQUE');
  });
});

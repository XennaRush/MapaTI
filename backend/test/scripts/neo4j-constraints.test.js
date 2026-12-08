import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classify, classifyIndex, EXPECTED_CONSTRAINTS, EXPECTED_INDEXES, indexLabel, label,
} from '../../src/scripts/neo4j-constraints.js';

const byName = (name) => EXPECTED_CONSTRAINTS.find((c) => c.name === name);
const existing = (name, label_, properties, type = 'UNIQUENESS') => ({ name, type, entityType: 'NODE', labels: [label_], properties });

describe('restricciones de db:init', () => {
  it('conserva las cuatro de v0.3 sin cambios y añade las de UserAccount y AuditEvent', () => {
    assert.deepEqual(EXPECTED_CONSTRAINTS.map((c) => c.name), [
      'element_id_unique', 'incident_id_unique', 'technician_id_unique', 'technician_email_unique',
      'user_account_id_unique', 'user_account_identity_unique', 'audit_event_id_unique',
    ]);
    assert.equal(byName('technician_email_unique').cypher, 'CREATE CONSTRAINT technician_email_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.email IS UNIQUE');
    for (const c of EXPECTED_CONSTRAINTS) assert.match(c.cypher, /^CREATE CONSTRAINT \w+ IF NOT EXISTS /, 'aditivas e idempotentes');
    assert.equal(byName('user_account_identity_unique').cypher,
      'CREATE CONSTRAINT user_account_identity_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE');
    assert.equal(byName('audit_event_id_unique').cypher,
      'CREATE CONSTRAINT audit_event_id_unique IF NOT EXISTS FOR (a:AuditEvent) REQUIRE a.id IS UNIQUE');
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

describe('índices de AuditEvent en db:init', () => {
  const index = (name, properties, extra = {}) => ({
    name, type: 'RANGE', entityType: 'NODE', labels: ['AuditEvent'], properties, owningConstraint: null, ...extra,
  });
  const byIndexName = (name) => EXPECTED_INDEXES.find((i) => i.name === name);

  it('actorId, occurredAt y el compuesto (resourceType, resourceId); aditivos e idempotentes', () => {
    assert.deepEqual(EXPECTED_INDEXES.map((i) => [i.name, i.properties]), [
      ['audit_event_actor_id', ['actorId']],
      ['audit_event_occurred_at', ['occurredAt']],
      ['audit_event_resource', ['resourceType', 'resourceId']],
    ]);
    for (const i of EXPECTED_INDEXES) assert.match(i.cypher, /^CREATE INDEX \w+ IF NOT EXISTS FOR \(a:AuditEvent\) ON /);
    assert.equal(byIndexName('audit_event_resource').cypher,
      'CREATE INDEX audit_event_resource IF NOT EXISTS FOR (a:AuditEvent) ON (a.resourceType, a.resourceId)');
    assert.equal(indexLabel(byIndexName('audit_event_resource')), 'audit_event_resource -> INDEX (:AuditEvent)(resourceType, resourceId)');
  });

  it('clasificación: ok, equivalente, conflicto y ausente', () => {
    const resource = byIndexName('audit_event_resource');
    assert.equal(classifyIndex(resource, [index('audit_event_resource', ['resourceType', 'resourceId'])]).status, 'ok');
    assert.equal(classifyIndex(resource, [index('otro', ['resourceType', 'resourceId'])]).status, 'equivalent');
    assert.equal(classifyIndex(resource, [index('otro', ['resourceId', 'resourceType'])]).status, 'missing', 'el orden importa');
    assert.equal(classifyIndex(resource, [index('audit_event_resource', ['actorId'])]).status, 'conflict');
    assert.equal(classifyIndex(resource, []).status, 'missing');
  });

  it('no cuentan como equivalentes: índices de otro tipo, de relaciones o de respaldo de una restricción', () => {
    const actor = byIndexName('audit_event_actor_id');
    assert.equal(classifyIndex(actor, [index('x', ['actorId'], { type: 'TEXT' })]).status, 'missing');
    assert.equal(classifyIndex(actor, [index('x', ['actorId'], { entityType: 'RELATIONSHIP' })]).status, 'missing');
    assert.equal(classifyIndex(actor, [index('x', ['actorId'], { owningConstraint: 'alguna' })]).status, 'missing');
  });

  it('la restricción audit_event_id_unique se clasifica como las demás', () => {
    const id = byName('audit_event_id_unique');
    assert.equal(classify(id, [existing('audit_event_id_unique', 'AuditEvent', ['id'])]).status, 'ok');
  });
});

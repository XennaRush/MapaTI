import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { USER_ACCOUNT_QUERIES } from '../../src/repositories/user-account.repository.js';

const ALL = Object.entries(USER_ACCOUNT_QUERIES);

describe('consultas de UserAccount', () => {
  it('texto fijo y parametrizado: sin interpolación de valores', () => {
    for (const [name, query] of ALL) {
      assert.doesNotMatch(query, /\$\{/, name);
      assert.match(query, /\$[a-zA-Z]+/, name);
    }
  });

  it('la identidad externa es issuer + subject, nunca email', () => {
    assert.match(USER_ACCOUNT_QUERIES.FIND_BY_IDENTITY, /\{issuer: \$issuer, subject: \$subject\}/);
    for (const [name, query] of ALL) assert.doesNotMatch(query, /email/i, name);
  });

  it('no se almacenan credenciales: ninguna consulta escribe contraseñas ni tokens', () => {
    for (const [name, query] of ALL) assert.doesNotMatch(query, /password|token|secret/i, name);
    const create = USER_ACCOUNT_QUERIES.CREATE_USER_ACCOUNT;
    const assigned = [...create.matchAll(/u\.(\w+) =/g)].map((m) => m[1]).sort();
    assert.deepEqual(assigned, ['active', 'createdAt', 'displayName', 'issuer', 'role', 'subject', 'updatedAt']);
  });

  it('el alta es idempotente respecto al id (MERGE sin ON MATCH)', () => {
    const create = USER_ACCOUNT_QUERIES.CREATE_USER_ACCOUNT;
    assert.match(create, /^\s*MERGE \(u:UserAccount \{id: \$id\}\)/);
    assert.match(create, /ON CREATE SET/);
    assert.doesNotMatch(create, /ON MATCH/);
  });

  it('ninguna consulta toca Technician ni crea relaciones o AuditEvent', () => {
    for (const [name, query] of ALL) {
      assert.doesNotMatch(query, /Technician|AuditEvent|REPRESENTS|\]->|<-\[|DELETE/, name);
    }
  });
});

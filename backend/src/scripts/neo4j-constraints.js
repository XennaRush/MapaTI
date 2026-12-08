/**
 * Restricciones de unicidad esperadas por db:init (modelo v0.3, 6.1, y modelo
 * v0.4, UserAccount). Módulo puro: sin conexión, para poder probarlo.
 *
 * Los nombres, etiquetas y propiedades son constantes del código (nunca
 * entrada externa): Cypher no admite parámetros en sentencias de esquema, por
 * eso las sentencias se escriben literalmente. Todas son aditivas e
 * idempotentes (IF NOT EXISTS); ninguna modifica restricciones existentes.
 */
export const EXPECTED_CONSTRAINTS = Object.freeze([
  {
    name: 'element_id_unique',
    label: 'Element',
    properties: ['id'],
    cypher: 'CREATE CONSTRAINT element_id_unique IF NOT EXISTS FOR (e:Element) REQUIRE e.id IS UNIQUE',
  },
  {
    name: 'incident_id_unique',
    label: 'Incident',
    properties: ['id'],
    cypher: 'CREATE CONSTRAINT incident_id_unique IF NOT EXISTS FOR (i:Incident) REQUIRE i.id IS UNIQUE',
  },
  {
    name: 'technician_id_unique',
    label: 'Technician',
    properties: ['id'],
    cypher: 'CREATE CONSTRAINT technician_id_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.id IS UNIQUE',
  },
  {
    name: 'technician_email_unique',
    label: 'Technician',
    properties: ['email'],
    cypher: 'CREATE CONSTRAINT technician_email_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.email IS UNIQUE',
  },
  // Modelo v0.4: identificar cuentas y evitar identidades externas duplicadas.
  {
    name: 'user_account_id_unique',
    label: 'UserAccount',
    properties: ['id'],
    cypher: 'CREATE CONSTRAINT user_account_id_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE u.id IS UNIQUE',
  },
  {
    name: 'user_account_identity_unique',
    label: 'UserAccount',
    properties: ['issuer', 'subject'],
    cypher: 'CREATE CONSTRAINT user_account_identity_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE',
  },
  // Modelo v0.4: registro de auditoría.
  {
    name: 'audit_event_id_unique',
    label: 'AuditEvent',
    properties: ['id'],
    cypher: 'CREATE CONSTRAINT audit_event_id_unique IF NOT EXISTS FOR (a:AuditEvent) REQUIRE a.id IS UNIQUE',
  },
]);

/**
 * Índices de consulta del registro de auditoría (modelo v0.4, AuditEvent):
 * filtros por actor, por fecha (orden) y por recurso. Índices RANGE aditivos
 * e idempotentes (IF NOT EXISTS).
 */
export const EXPECTED_INDEXES = Object.freeze([
  {
    name: 'audit_event_actor_id',
    label: 'AuditEvent',
    properties: ['actorId'],
    cypher: 'CREATE INDEX audit_event_actor_id IF NOT EXISTS FOR (a:AuditEvent) ON (a.actorId)',
  },
  {
    name: 'audit_event_occurred_at',
    label: 'AuditEvent',
    properties: ['occurredAt'],
    cypher: 'CREATE INDEX audit_event_occurred_at IF NOT EXISTS FOR (a:AuditEvent) ON (a.occurredAt)',
  },
  {
    name: 'audit_event_resource',
    label: 'AuditEvent',
    properties: ['resourceType', 'resourceId'],
    cypher: 'CREATE INDEX audit_event_resource IF NOT EXISTS FOR (a:AuditEvent) ON (a.resourceType, a.resourceId)',
  },
]);

/**
 * Un índice existente es equivalente al esperado si es RANGE, sobre nodos, con
 * esa única etiqueta y esas propiedades en el mismo orden, y no pertenece a una
 * restricción (los índices de respaldo de las restricciones no cuentan).
 */
export function isEquivalentIndex(index, expected) {
  return (
    index.type === 'RANGE' &&
    index.entityType === 'NODE' &&
    !index.owningConstraint &&
    index.labels.length === 1 &&
    index.labels[0] === expected.label &&
    index.properties.length === expected.properties.length &&
    index.properties.every((property, i) => property === expected.properties[i])
  );
}

/**
 * Valores de la columna `type` de SHOW CONSTRAINTS que corresponden a una
 * restricción de unicidad de propiedad de nodo:
 * - 'UNIQUENESS': Neo4j 5.x (Cypher 5).
 * - 'NODE_PROPERTY_UNIQUENESS': versiones posteriores (Cypher 25).
 */
const NODE_UNIQUENESS_TYPES = new Set(['UNIQUENESS', 'NODE_PROPERTY_UNIQUENESS']);

/**
 * Una restricción existente es equivalente a la esperada si es de unicidad,
 * sobre nodos, con exactamente esa única etiqueta y exactamente esas
 * propiedades en el mismo orden. El nombre no interviene.
 */
export function isEquivalent(constraint, expected) {
  return (
    constraint.entityType === 'NODE' &&
    NODE_UNIQUENESS_TYPES.has(constraint.type) &&
    constraint.labels.length === 1 &&
    constraint.labels[0] === expected.label &&
    constraint.properties.length === expected.properties.length &&
    constraint.properties.every((property, i) => property === expected.properties[i])
  );
}

function describe(constraint) {
  return `${constraint.type} ${constraint.entityType} ` +
    `(${constraint.labels.join(', ')}).[${constraint.properties.join(', ')}]`;
}

/**
 * Clasifica cada restricción esperada frente al esquema real:
 * - 'ok':         existe con el nombre esperado y el esquema correcto.
 * - 'equivalent': existe una restricción equivalente con otro nombre.
 * - 'conflict':   el nombre esperado está ocupado por una restricción distinta.
 * - 'missing':    no existe nada equivalente; hay que crearla.
 */
export function classify(expected, constraints, { equivalent = isEquivalent, noun = 'restricción' } = {}) {
  const byName = constraints.find((c) => c.name === expected.name);
  const equivalents = constraints.filter((c) => equivalent(c, expected));

  if (byName && !equivalent(byName, expected)) {
    return {
      status: 'conflict',
      detail: `el nombre "${expected.name}" corresponde a otro elemento del esquema (${noun}): ${describe(byName)}`,
    };
  }
  if (byName) {
    return { status: 'ok', detail: `existe con el nombre esperado` };
  }
  if (equivalents.length > 0) {
    const names = equivalents.map((c) => `"${c.name}"`).join(', ');
    return { status: 'equivalent', detail: `cubierta por ${noun} equivalente con otro nombre: ${names}` };
  }
  return { status: 'missing', detail: 'no existe' };
}

/** Clasificación de un índice esperado frente a SHOW INDEXES (mismos estados que classify). */
export function classifyIndex(expected, indexes) {
  return classify(expected, indexes, { equivalent: isEquivalentIndex, noun: 'índice' });
}

export function label(expected) {
  const props = expected.properties.length === 1 ? expected.properties[0] : `(${expected.properties.join(', ')})`;
  return `${expected.name} -> (:${expected.label}).${props} IS UNIQUE`;
}

export function indexLabel(expected) {
  return `${expected.name} -> INDEX (:${expected.label})(${expected.properties.join(', ')})`;
}

import { closeDriver, getDatabaseName, getDriver } from '../config/neo4j.js';

/**
 * Inicializa las restricciones de unicidad del modelo de grafo v0.3 (sección 6.1).
 *
 * Solo ejecuta sentencias de esquema (CREATE CONSTRAINT ... IF NOT EXISTS) y
 * consultas de lectura (SHOW CONSTRAINTS). No crea, modifica ni elimina nodos,
 * relaciones ni restricciones existentes.
 *
 * Es idempotente: puede ejecutarse varias veces con el mismo resultado.
 */

const TAG = '[db:init]';

/**
 * Restricciones esperadas. Los nombres, etiquetas y propiedades son constantes
 * del código (nunca entrada externa): Cypher no admite parámetros en sentencias
 * de esquema, por eso las sentencias se escriben literalmente.
 */
const EXPECTED_CONSTRAINTS = Object.freeze([
  {
    name: 'element_id_unique',
    label: 'Element',
    property: 'id',
    cypher: 'CREATE CONSTRAINT element_id_unique IF NOT EXISTS FOR (e:Element) REQUIRE e.id IS UNIQUE',
  },
  {
    name: 'incident_id_unique',
    label: 'Incident',
    property: 'id',
    cypher: 'CREATE CONSTRAINT incident_id_unique IF NOT EXISTS FOR (i:Incident) REQUIRE i.id IS UNIQUE',
  },
  {
    name: 'technician_id_unique',
    label: 'Technician',
    property: 'id',
    cypher: 'CREATE CONSTRAINT technician_id_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.id IS UNIQUE',
  },
  {
    name: 'technician_email_unique',
    label: 'Technician',
    property: 'email',
    cypher: 'CREATE CONSTRAINT technician_email_unique IF NOT EXISTS FOR (t:Technician) REQUIRE t.email IS UNIQUE',
  },
]);

/**
 * Valores de la columna `type` de SHOW CONSTRAINTS que corresponden a una
 * restricción de unicidad de propiedad de nodo:
 * - 'UNIQUENESS': Neo4j 5.x (Cypher 5).
 * - 'NODE_PROPERTY_UNIQUENESS': versiones posteriores (Cypher 25).
 */
const NODE_UNIQUENESS_TYPES = new Set(['UNIQUENESS', 'NODE_PROPERTY_UNIQUENESS']);

/** Consulta de solo lectura del esquema real de restricciones. */
async function fetchConstraints(driver, database) {
  const { records } = await driver.executeQuery(
    'SHOW CONSTRAINTS YIELD name, type, entityType, labelsOrTypes, properties ' +
      'RETURN name, type, entityType, labelsOrTypes, properties',
    {},
    { database, routing: 'READ' },
  );
  return records.map((record) => ({
    name: record.get('name'),
    type: record.get('type'),
    entityType: record.get('entityType'),
    labels: record.get('labelsOrTypes') ?? [],
    properties: record.get('properties') ?? [],
  }));
}

/**
 * Una restricción existente es equivalente a la esperada si es de unicidad,
 * sobre nodos, con exactamente esa única etiqueta y esa única propiedad.
 * El nombre no interviene.
 */
function isEquivalent(constraint, expected) {
  return (
    constraint.entityType === 'NODE' &&
    NODE_UNIQUENESS_TYPES.has(constraint.type) &&
    constraint.labels.length === 1 &&
    constraint.labels[0] === expected.label &&
    constraint.properties.length === 1 &&
    constraint.properties[0] === expected.property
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
function classify(expected, constraints) {
  const byName = constraints.find((c) => c.name === expected.name);
  const equivalents = constraints.filter((c) => isEquivalent(c, expected));

  if (byName && !isEquivalent(byName, expected)) {
    return {
      status: 'conflict',
      detail: `el nombre "${expected.name}" corresponde a otra restricción: ${describe(byName)}`,
    };
  }
  if (byName) {
    return { status: 'ok', detail: `existe con el nombre esperado` };
  }
  if (equivalents.length > 0) {
    const names = equivalents.map((c) => `"${c.name}"`).join(', ');
    return { status: 'equivalent', detail: `cubierta por restricción equivalente con otro nombre: ${names}` };
  }
  return { status: 'missing', detail: 'no existe' };
}

function label(expected) {
  return `${expected.name} -> (:${expected.label}).${expected.property} IS UNIQUE`;
}

async function main() {
  const driver = getDriver();
  const database = getDatabaseName();
  let step = 'conexión';

  try {
    await driver.verifyConnectivity({ database });

    // 1. Estado inicial del esquema.
    step = 'consulta inicial de restricciones';
    const before = await fetchConstraints(driver, database);
    const plan = EXPECTED_CONSTRAINTS.map((expected) => ({ expected, ...classify(expected, before) }));

    console.log(`${TAG} Restricciones existentes en la base de datos: ${before.length}.`);
    for (const { expected, status, detail } of plan) {
      console.log(`${TAG}   [${status}] ${label(expected)}: ${detail}`);
    }

    // 2. Ante cualquier conflicto no se modifica nada.
    const conflicts = plan.filter((p) => p.status === 'conflict');
    if (conflicts.length > 0) {
      console.error(`${TAG} Se detectaron ${conflicts.length} conflicto(s). No se creó ninguna restricción.`);
      console.error(`${TAG} Revise el esquema manualmente antes de volver a ejecutar el script.`);
      process.exitCode = 1;
      return;
    }

    // 3. Crear solo las que faltan.
    const missing = plan.filter((p) => p.status === 'missing');
    for (const { expected } of missing) {
      step = `creación de ${expected.name}`;
      await driver.executeQuery(expected.cypher, {}, { database, routing: 'WRITE' });
      console.log(`${TAG} Creada: ${label(expected)}`);
    }
    if (missing.length === 0) {
      console.log(`${TAG} No hay restricciones que crear.`);
    }

    // 4. Verificación final contra el esquema real.
    step = 'verificación final de restricciones';
    const after = await fetchConstraints(driver, database);
    const results = EXPECTED_CONSTRAINTS.map((expected) => ({ expected, ...classify(expected, after) }));
    const failed = results.filter((r) => r.status === 'conflict' || r.status === 'missing');

    console.log(`${TAG} Resumen de verificación:`);
    for (const { expected, status, detail } of results) {
      const mark = status === 'ok' || status === 'equivalent' ? 'OK   ' : 'FALLO';
      console.log(`${TAG}   ${mark} ${label(expected)}: ${detail}`);
    }

    if (failed.length > 0) {
      console.error(`${TAG} ${failed.length} restricción(es) no verificada(s).`);
      process.exitCode = 1;
    } else {
      console.log(`${TAG} Las ${results.length} restricciones de unicidad están verificadas.`);
      process.exitCode = 0;
    }
  } catch (error) {
    // Solo se informa el paso y el código del error: el mensaje del driver
    // puede incluir la dirección del servidor u otros datos del entorno.
    console.error(`${TAG} Error durante ${step} (${error.code ?? error.name}).`);
    process.exitCode = 1;
  } finally {
    await closeDriver();
  }
}

main();

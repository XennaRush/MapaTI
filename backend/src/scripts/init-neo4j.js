import { closeDriver, getDatabaseName, getDriver } from '../config/neo4j.js';
import { classify, classifyIndex, EXPECTED_CONSTRAINTS, EXPECTED_INDEXES, indexLabel, label } from './neo4j-constraints.js';

/**
 * Inicializa las restricciones de unicidad del modelo de grafo v0.3 (sección 6.1)
 * y las de UserAccount y AuditEvent del modelo v0.4, más los índices de consulta
 * de AuditEvent (listas en neo4j-constraints.js).
 *
 * Solo ejecuta sentencias de esquema (CREATE CONSTRAINT/INDEX ... IF NOT EXISTS)
 * y consultas de lectura (SHOW CONSTRAINTS, SHOW INDEXES). No crea, modifica ni
 * elimina nodos, relaciones, restricciones ni índices existentes.
 *
 * Es idempotente: puede ejecutarse varias veces con el mismo resultado.
 */

const TAG = '[db:init]';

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

/** Consulta de solo lectura de los índices reales. */
async function fetchIndexes(driver, database) {
  const { records } = await driver.executeQuery(
    'SHOW INDEXES YIELD name, type, entityType, labelsOrTypes, properties, owningConstraint ' +
      'RETURN name, type, entityType, labelsOrTypes, properties, owningConstraint',
    {},
    { database, routing: 'READ' },
  );
  return records.map((record) => ({
    name: record.get('name'),
    type: record.get('type'),
    entityType: record.get('entityType'),
    labels: record.get('labelsOrTypes') ?? [],
    properties: record.get('properties') ?? [],
    owningConstraint: record.get('owningConstraint') ?? null,
  }));
}

/** Plan común de restricciones e índices. */
async function inspectSchema(driver, database) {
  const constraints = await fetchConstraints(driver, database);
  const indexes = await fetchIndexes(driver, database);
  return [
    ...EXPECTED_CONSTRAINTS.map((expected) => ({ expected, text: label(expected), ...classify(expected, constraints) })),
    ...EXPECTED_INDEXES.map((expected) => ({ expected, text: indexLabel(expected), ...classifyIndex(expected, indexes) })),
  ];
}

async function main() {
  const driver = getDriver();
  const database = getDatabaseName();
  let step = 'conexión';

  try {
    await driver.verifyConnectivity({ database });

    // 1. Estado inicial del esquema.
    step = 'consulta inicial del esquema';
    const plan = await inspectSchema(driver, database);

    for (const { text, status, detail } of plan) {
      console.log(`${TAG}   [${status}] ${text}: ${detail}`);
    }

    // 2. Ante cualquier conflicto no se modifica nada.
    const conflicts = plan.filter((p) => p.status === 'conflict');
    if (conflicts.length > 0) {
      console.error(`${TAG} Se detectaron ${conflicts.length} conflicto(s). No se creó ninguna restricción ni índice.`);
      console.error(`${TAG} Revise el esquema manualmente antes de volver a ejecutar el script.`);
      process.exitCode = 1;
      return;
    }

    // 3. Crear solo las que faltan.
    const missing = plan.filter((p) => p.status === 'missing');
    for (const { expected, text } of missing) {
      step = `creación de ${expected.name}`;
      await driver.executeQuery(expected.cypher, {}, { database, routing: 'WRITE' });
      console.log(`${TAG} Creado: ${text}`);
    }
    if (missing.length === 0) {
      console.log(`${TAG} No hay restricciones ni índices que crear.`);
    }

    // 4. Verificación final contra el esquema real.
    step = 'verificación final del esquema';
    const results = await inspectSchema(driver, database);
    const failed = results.filter((r) => r.status === 'conflict' || r.status === 'missing');

    console.log(`${TAG} Resumen de verificación:`);
    for (const { text, status, detail } of results) {
      const mark = status === 'ok' || status === 'equivalent' ? 'OK   ' : 'FALLO';
      console.log(`${TAG}   ${mark} ${text}: ${detail}`);
    }

    if (failed.length > 0) {
      console.error(`${TAG} ${failed.length} elemento(s) del esquema no verificado(s).`);
      process.exitCode = 1;
    } else {
      console.log(`${TAG} Las ${EXPECTED_CONSTRAINTS.length} restricciones y los ${EXPECTED_INDEXES.length} índices están verificados.`);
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

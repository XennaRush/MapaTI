import { closeDriver, getDatabaseName, getDriver } from '../config/neo4j.js';
import { classify, EXPECTED_CONSTRAINTS, label } from './neo4j-constraints.js';

/**
 * Inicializa las restricciones de unicidad del modelo de grafo v0.3 (sección 6.1)
 * y las de UserAccount del modelo v0.4 (lista en neo4j-constraints.js).
 *
 * Solo ejecuta sentencias de esquema (CREATE CONSTRAINT ... IF NOT EXISTS) y
 * consultas de lectura (SHOW CONSTRAINTS). No crea, modifica ni elimina nodos,
 * relaciones ni restricciones existentes.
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

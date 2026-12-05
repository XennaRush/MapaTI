import { checkConnection, closeDriver, getDatabaseName, getDriver } from '../config/neo4j.js';

async function main() {
  const driver = getDriver();
  try {
    await driver.verifyConnectivity({ database: getDatabaseName() });
    const info = await checkConnection();

    // Consulta de solo lectura: versión y edición del servidor.
    const { records } = await driver.executeQuery(
      'CALL dbms.components() YIELD name, versions, edition RETURN name, versions[0] AS version, edition',
      {},
      { database: getDatabaseName(), routing: 'READ' },
    );
    const component = records[0];

    console.log('[db:check] Conexión con Neo4j establecida correctamente.');
    console.log(`[db:check] Servidor: ${info.agent}`);
    if (component) {
      console.log(`[db:check] Componente: ${component.get('name')} ${component.get('version')} (${component.get('edition')})`);
    }
    console.log(`[db:check] Protocolo Bolt: ${info.protocolVersion}`);
    process.exitCode = 0;
  } catch (error) {
    console.error(`[db:check] Fallo de conexión con Neo4j (${error.code ?? error.name}).`);
    process.exitCode = 1;
  } finally {
    await closeDriver();
  }
}

main();

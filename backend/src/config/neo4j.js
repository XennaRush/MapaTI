import neo4j from 'neo4j-driver';
import { env } from './env.js';

let driver = null;

/**
 * Devuelve la instancia única y compartida del driver de Neo4j.
 * Se crea de forma perezosa la primera vez que se solicita.
 */
export function getDriver() {
  if (!driver) {
    driver = neo4j.driver(
      env.neo4j.uri,
      neo4j.auth.basic(env.neo4j.username, env.neo4j.password),
      { disableLosslessIntegers: true },
    );
  }
  return driver;
}

export function getDatabaseName() {
  return env.neo4j.database;
}

/**
 * Comprueba la conectividad y devuelve información no sensible del servidor.
 */
export async function checkConnection() {
  const info = await getDriver().getServerInfo({ database: env.neo4j.database });
  return {
    agent: info.agent,
    protocolVersion: info.protocolVersion?.toString(),
  };
}

export async function closeDriver() {
  if (driver) {
    const current = driver;
    driver = null;
    await current.close();
  }
}

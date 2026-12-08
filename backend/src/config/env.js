import dotenv from 'dotenv';

import { loadAuthConfig } from './auth-config.js';

// quiet: evita que dotenv escriba en consola información sobre el archivo cargado.
dotenv.config({ quiet: true });

const REQUIRED = ['NEO4J_URI', 'NEO4J_USERNAME', 'NEO4J_PASSWORD', 'FRONTEND_ORIGIN'];

const missing = REQUIRED.filter((key) => !process.env[key]?.trim());
if (missing.length > 0) {
  // Solo se informan los nombres, nunca los valores.
  throw new Error(`Faltan variables de entorno obligatorias: ${missing.join(', ')}`);
}

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('La variable PORT debe ser un número de puerto válido (1-65535).');
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const frontendOrigin = process.env.FRONTEND_ORIGIN.trim();

export const env = Object.freeze({
  nodeEnv,
  port,
  /** Origen del frontend. Con el diseño de mismo origen es también el origen de la aplicación (APP_ORIGIN). */
  frontendOrigin,
  /** Auth0/OIDC. En producción, una configuración incompleta impide el arranque (lanza aquí). */
  auth: loadAuthConfig(process.env, { nodeEnv, appOrigin: frontendOrigin }),
  neo4j: Object.freeze({
    uri: process.env.NEO4J_URI.trim(),
    username: process.env.NEO4J_USERNAME.trim(),
    password: process.env.NEO4J_PASSWORD,
    database: process.env.NEO4J_DATABASE?.trim() || 'neo4j',
  }),
});

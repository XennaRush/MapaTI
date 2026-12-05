import dotenv from 'dotenv';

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

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port,
  frontendOrigin: process.env.FRONTEND_ORIGIN.trim(),
  neo4j: Object.freeze({
    uri: process.env.NEO4J_URI.trim(),
    username: process.env.NEO4J_USERNAME.trim(),
    password: process.env.NEO4J_PASSWORD,
    database: process.env.NEO4J_DATABASE?.trim() || 'neo4j',
  }),
});

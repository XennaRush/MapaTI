import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de UserAccount (modelo v0.4). Cada función recibe una
 * transacción abierta (`tx`) y ejecuta Cypher de texto fijo y parametrizado.
 * UserAccount no tiene relaciones en esta fase (REPRESENTS está pendiente) y
 * no toca ningún nodo ni relación del modelo v0.3.
 *
 * Nunca se almacenan contraseñas, tokens ni email: solo las propiedades del
 * modelo (id, issuer, subject, displayName, role, active, createdAt, updatedAt).
 */

const FIND_BY_IDENTITY = `
MATCH (u:UserAccount {issuer: $issuer, subject: $subject})
RETURN u
`;

const FIND_BY_ID = `
MATCH (u:UserAccount {id: $id})
RETURN u
`;

/**
 * ¿Hay OTRA cuenta con esta identidad externa? Excluye el propio id para que el
 * reintento de un alta ya confirmada no se detecte como duplicado.
 */
const IDENTITY_IN_USE = `
RETURN EXISTS {
  MATCH (u:UserAccount {issuer: $issuer, subject: $subject})
  WHERE u.id <> $id
} AS inUse
`;

/** Cuentas admin activas, excluyendo el propio id (reintentos). */
const COUNT_OTHER_ACTIVE_ADMINS = `
MATCH (u:UserAccount)
WHERE u.role = 'admin' AND u.active = true AND u.id <> $id
RETURN count(u) AS total
`;

/**
 * Alta idempotente respecto a su `id` (generado por el servicio fuera de la
 * función transaccional): un reintento tras un resultado ambiguo encuentra el
 * nodo y lo devuelve sin modificarlo. active es siempre true al registrarla.
 */
const CREATE_USER_ACCOUNT = `
MERGE (u:UserAccount {id: $id})
  ON CREATE SET
    u.issuer = $issuer,
    u.subject = $subject,
    u.displayName = $displayName,
    u.role = $role,
    u.active = true,
    u.createdAt = datetime(),
    u.updatedAt = datetime()
RETURN u
`;

/** Solo escribe si el nombre cambió. Sin filas: no existe o no hay cambio. */
const UPDATE_DISPLAY_NAME = `
MATCH (u:UserAccount {id: $id})
WHERE u.displayName <> $displayName
SET u.displayName = $displayName,
    u.updatedAt = datetime()
RETURN u
`;

export const USER_ACCOUNT_QUERIES = Object.freeze({
  FIND_BY_IDENTITY,
  FIND_BY_ID,
  IDENTITY_IN_USE,
  COUNT_OTHER_ACTIVE_ADMINS,
  CREATE_USER_ACCOUNT,
  UPDATE_DISPLAY_NAME,
});

function serializeDateTime(value) {
  return neo4j.isDateTime(value) ? value.toString() : null;
}

/** Nodo -> objeto interno. Solo las propiedades del modelo. */
export function toUserAccount(node) {
  const p = node.properties;
  return {
    id: p.id,
    issuer: p.issuer,
    subject: p.subject,
    displayName: p.displayName,
    role: p.role,
    active: p.active,
    createdAt: serializeDateTime(p.createdAt),
    updatedAt: serializeDateTime(p.updatedAt),
  };
}

function firstAccount(result) {
  const record = result.records[0];
  return record ? toUserAccount(record.get('u')) : null;
}

export async function findByIdentity(tx, { issuer, subject }) {
  return firstAccount(await tx.run(FIND_BY_IDENTITY, { issuer, subject }));
}

export async function findById(tx, id) {
  return firstAccount(await tx.run(FIND_BY_ID, { id }));
}

export async function identityInUse(tx, { issuer, subject, id }) {
  const result = await tx.run(IDENTITY_IN_USE, { issuer, subject, id });
  return result.records[0]?.get('inUse') === true;
}

export async function countOtherActiveAdmins(tx, id) {
  const result = await tx.run(COUNT_OTHER_ACTIVE_ADMINS, { id });
  return Number(result.records[0]?.get('total') ?? 0);
}

export async function createUserAccount(tx, { id, issuer, subject, displayName, role }) {
  return firstAccount(await tx.run(CREATE_USER_ACCOUNT, { id, issuer, subject, displayName, role }));
}

export async function updateDisplayName(tx, { id, displayName }) {
  return firstAccount(await tx.run(UPDATE_DISPLAY_NAME, { id, displayName }));
}

/**
 * Ejecuta `work(session)` sobre una sesión nueva y la cierra siempre.
 *
 * Un fallo al cerrar la sesión es secundario y nunca sustituye al resultado de
 * la operación:
 * - Si la operación falló, se propaga SU error (no el del cierre).
 * - Si la operación terminó bien (por ejemplo, la transacción ya se confirmó),
 *   se devuelve su resultado.
 * En ambos casos el fallo del cierre se registra con la convención del backend:
 * solo el código o el nombre del error, nunca su mensaje (puede incluir el host).
 *
 * No importa la configuración: recibe `openSession`, así se puede probar sin Neo4j.
 *
 * @template T
 * @param {() => import('neo4j-driver').Session} openSession
 * @param {(session: import('neo4j-driver').Session) => Promise<T>} work
 * @param {{ tag?: string }} [options] Prefijo del registro, p. ej. 'elements'.
 * @returns {Promise<T>}
 */
export async function withSession(openSession, work, { tag = 'neo4j' } = {}) {
  const session = openSession();
  let result;
  try {
    result = await work(session);
  } catch (error) {
    await closeQuietly(session, tag);
    throw error;
  }
  await closeQuietly(session, tag);
  return result;
}

async function closeQuietly(session, tag) {
  try {
    await session.close();
  } catch (closeError) {
    console.error(`[${tag}] Error al cerrar la sesión de Neo4j (${closeError.code ?? closeError.name}).`);
  }
}

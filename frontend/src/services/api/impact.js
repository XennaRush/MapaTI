import { unexpectedResponse } from './client.js';

/**
 * Análisis de impacto (docs/arquitectura/api-impacto.md).
 *
 * GET /api/elements/:id/impact → 200 { status, data, warnings }. Es una
 * lectura: no pasa por la cola de escritura del backend. El resultado es el
 * de UNA ejecución concreta (impacto potencial según las dependencias
 * registradas en ese momento), no un estado en tiempo real.
 *
 * La respuesta se valida contra el contrato documentado: una respuesta 2xx
 * con otra forma es un error (unexpectedResponse), nunca datos.
 */

export const IMPACT_TYPES = Object.freeze(['direct', 'indirect']);
export const IMPACT_WARNINGS = Object.freeze({
  TRUNCATED: 'IMPACT_TRUNCATED',
  INACTIVE: 'ELEMENT_INACTIVE',
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isWarning = (value) => isObject(value) && typeof value.code === 'string' && typeof value.message === 'string';

/** Afectado: { id, name, kind, depth (entero 1..depthLimit), impactType } con impactType coherente con depth. */
function isAffected(value, depthLimit) {
  return isObject(value)
    && typeof value.id === 'string' && value.id !== ''
    && typeof value.name === 'string'
    && typeof value.kind === 'string'
    && Number.isSafeInteger(value.depth) && value.depth >= 1 && value.depth <= depthLimit
    && value.impactType === (value.depth === 1 ? 'direct' : 'indirect');
}

/**
 * Comprueba `data` y `warnings`. Reglas del contrato:
 * - analyzed: true → truncated booleano; analyzed: false (elemento inactivo)
 *   → affected vacío y truncated null.
 * - Cada afectado aparece una sola vez (identificado por id).
 * - elementId corresponde al elemento pedido.
 */
function readImpact(body, requestedId) {
  const data = body?.data;
  if (!isObject(body) || !isObject(data)) throw unexpectedResponse();
  const { elementId, analyzed, affected, depthLimit, truncated } = data;
  if (typeof elementId !== 'string' || elementId.toLowerCase() !== requestedId) throw unexpectedResponse();
  if (typeof analyzed !== 'boolean' || !Number.isSafeInteger(depthLimit) || depthLimit < 1) throw unexpectedResponse();
  if (!Array.isArray(affected) || !affected.every((a) => isAffected(a, depthLimit))) throw unexpectedResponse();
  if (new Set(affected.map((a) => a.id)).size !== affected.length) throw unexpectedResponse();
  if (analyzed ? typeof truncated !== 'boolean' : (truncated !== null || affected.length > 0)) throw unexpectedResponse();
  if (!Array.isArray(body.warnings) || !body.warnings.every(isWarning)) throw unexpectedResponse();
  return {
    elementId: elementId.toLowerCase(),
    analyzed,
    // Mismo orden que el backend (depth, name, id): no se reordena.
    affected: affected.map(({ id, name, kind, depth, impactType }) => ({ id, name, kind, depth, impactType })),
    depthLimit,
    truncated,
    warnings: body.warnings.map(({ code, message }) => ({ code, message })),
  };
}

/**
 * GET /api/elements/:id/impact.
 * @returns {Promise<ImpactResult>}
 */
export async function getImpact(client, id, { signal } = {}) {
  const requestedId = String(id).toLowerCase();
  const body = await client.request(`/api/elements/${encodeURIComponent(requestedId)}/impact`, { signal });
  return readImpact(body, requestedId);
}

/**
 * @typedef {object} ImpactResult
 * @property {string} elementId Elemento analizado (F), en minúsculas.
 * @property {boolean} analyzed false si F está inactivo (no se ejecutó el análisis).
 * @property {{ id: string, name: string, kind: string, depth: number, impactType: 'direct'|'indirect' }[]} affected
 * @property {number} depthLimit
 * @property {boolean|null} truncated null si no se analizó.
 * @property {{ code: string, message: string }[]} warnings
 */

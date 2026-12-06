import { NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import * as impactRepository from '../repositories/impact.repository.js';
import { IMPACT_DEPTH_LIMIT, ImpactResultError } from '../repositories/impact.repository.js';
import { validateImpactRequest } from '../validation/impact.validation.js';

/**
 * Análisis de impacto (modelo v0.3, secciones 7 y 8): si falla el elemento F,
 * qué elementos activos dependen de él, directa o indirectamente, hasta 10
 * niveles de DEPENDS_ON.
 *
 * Es una LECTURA: no usa la cola global de escritura (7.8), ni runWrite, ni
 * executeWrite. Las tres consultas (comprobación previa, consulta principal y
 * truncamiento) se ejecutan en la misma sesión y en una única transacción
 * executeRead (8). La sesión se cierra siempre (withSession).
 *
 * Dependencias inyectadas para probar sin Neo4j:
 * - openSession(): sesión del driver compartido (app.js).
 * - repository: por defecto, repositories/impact.repository.js.
 */
const LOG_TAG = 'impact';

export const IMPACT_MESSAGES = Object.freeze({
  ELEMENT_NOT_FOUND: 'Elemento no encontrado.',
});

export const IMPACT_WARNINGS = Object.freeze({
  IMPACT_TRUNCATED: Object.freeze({
    code: 'IMPACT_TRUNCATED',
    message: 'El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.',
  }),
  ELEMENT_INACTIVE: Object.freeze({
    code: 'ELEMENT_INACTIVE',
    message: 'No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente.',
  }),
});

export function createImpactService({ openSession, repository = impactRepository }) {
  if (typeof openSession !== 'function') {
    throw new TypeError('createImpactService requiere openSession.');
  }

  /**
   * GET /api/elements/:id/impact.
   * @returns {Promise<{ data: object, warnings: object[] }>}
   * @throws {ValidationError} UUID, parámetros o cuerpo no válidos (sin abrir sesión).
   * @throws {NotFoundError} F no existe.
   */
  async function analyzeImpact(rawId, rawQuery, body) {
    const elementId = validateImpactRequest({ id: rawId, query: rawQuery, body });

    const outcome = await withSession(
      openSession,
      (session) => session.executeRead(async (tx) => {
        const state = await repository.getElementStatus(tx, elementId);
        if (!state) return { found: false };
        if (state.status === 'inactive') return { found: true, active: false };
        if (state.status !== 'active') {
          // Dato fuera del modelo (A8): no se puede decidir si F es vigente.
          throw new ImpactResultError('Estado del elemento no reconocido.');
        }
        const affected = await repository.findAffected(tx, elementId);
        const truncated = await repository.detectTruncation(tx, elementId);
        return { found: true, active: true, affected, truncated };
      }),
      { tag: LOG_TAG },
    );

    if (!outcome.found) {
      throw new NotFoundError(IMPACT_MESSAGES.ELEMENT_NOT_FOUND);
    }
    if (!outcome.active) {
      return {
        data: buildImpactData(elementId, { analyzed: false, affected: [], truncated: null }),
        warnings: [{ ...IMPACT_WARNINGS.ELEMENT_INACTIVE }],
      };
    }

    assertNoDuplicates(outcome.affected);
    return {
      data: buildImpactData(elementId, {
        analyzed: true,
        affected: outcome.affected,
        truncated: outcome.truncated,
      }),
      warnings: outcome.truncated ? [{ ...IMPACT_WARNINGS.IMPACT_TRUNCATED }] : [],
    };
  }

  return Object.freeze({ analyzeImpact });
}

/** Cuerpo `data` del contrato, con el orden de propiedades documentado. */
export function buildImpactData(elementId, { analyzed, affected, truncated }) {
  return {
    elementId,
    analyzed,
    affected,
    depthLimit: IMPACT_DEPTH_LIMIT,
    truncated,
  };
}

/** La consulta agrupa por dependiente: un id repetido indica un resultado inesperado. */
function assertNoDuplicates(affected) {
  const ids = new Set();
  for (const { id } of affected) {
    if (ids.has(id)) throw new ImpactResultError('Elemento afectado repetido en el resultado del análisis.');
    ids.add(id);
  }
}

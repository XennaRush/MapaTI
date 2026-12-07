import { IMPACT_WARNINGS } from '../../services/api/impact.js';

/**
 * Transformaciones puras del resultado de GET /api/elements/:id/impact
 * (ver services/api/impact.js). No reordenan ni completan el resultado: solo
 * lo agrupan y lo cruzan con los nodos cargados en el mapa, siempre por UUID.
 */

/** Enlace al mapa que empieza en `rootId` con el análisis de `impactId` resaltado. */
export const mapWithImpact = (rootId, impactId = rootId) => `/relationships?rootId=${encodeURIComponent(rootId)}&impactId=${encodeURIComponent(impactId)}`;

/** Advertencia del backend con ese código, o null. */
export const warningOf = (result, code) => result?.warnings.find((w) => w.code === code) ?? null;

export const inactiveWarning = (result) => warningOf(result, IMPACT_WARNINGS.INACTIVE);
export const truncatedWarning = (result) => warningOf(result, IMPACT_WARNINGS.TRUNCATED);

/** Afectados directos e indirectos, conservando el orden del backend. */
export function splitByType(affected) {
  return {
    direct: affected.filter((a) => a.impactType === 'direct'),
    indirect: affected.filter((a) => a.impactType === 'indirect'),
  };
}

/**
 * Cifras del resumen, solo las que da el resultado: totales por tipo,
 * profundidad máxima ENCONTRADA (0 si no hay afectados) y límite. Si el
 * análisis está truncado, `total` son los afectados encontrados, no todos los
 * existentes (el backend no informa cuántos se omitieron).
 * null si el análisis no se ejecutó (elemento inactivo).
 */
export function summarizeImpact(result) {
  if (!result?.analyzed) return null;
  const { direct, indirect } = splitByType(result.affected);
  return {
    total: result.affected.length,
    direct: direct.length,
    indirect: indirect.length,
    maxDepth: result.affected.reduce((max, a) => Math.max(max, a.depth), 0),
    depthLimit: result.depthLimit,
    truncated: result.truncated === true,
  };
}

/**
 * Índice del resultado para el overlay del mapa: elemento analizado y, por
 * UUID, tipo y profundidad de cada afectado. No depende de los nodos
 * cargados: un nodo que se incorpore después (al expandir) se clasifica con
 * el mismo índice. null si no hay análisis ejecutado.
 * @returns {{ analyzedId: string, byId: Record<string, { impactType: string, depth: number }> } | null}
 */
export function impactLookup(result) {
  if (!result?.analyzed) return null;
  const byId = {};
  for (const a of result.affected) byId[a.id] = { impactType: a.impactType, depth: a.depth };
  return { analyzedId: result.elementId, byId };
}

/**
 * Clasificación de un nodo frente al índice:
 * 'analyzed' | 'direct' | 'indirect' | 'none' (sin impacto detectado), o null
 * si no hay overlay. El elemento analizado prevalece.
 */
export function impactRole(lookup, id) {
  if (!lookup) return null;
  if (id === lookup.analyzedId) return 'analyzed';
  return lookup.byId[id]?.impactType ?? 'none';
}

/**
 * Cruce del resultado con los nodos cargados en el mapa (por UUID; nunca por
 * nombre). Devuelve los ids de los afectados directos e indirectos que están
 * en el mapa, la profundidad de cada afectado, los afectados en el mapa y
 * fuera de él (en el orden del backend) y si el elemento analizado está en el
 * mapa. No crea nodos ni relaciones: los afectados fuera del mapa solo se listan.
 */
export function classifyLoaded(result, nodes) {
  const empty = { direct: [], indirect: [], outsideIds: [], depthById: {}, inMap: [], outside: [], analyzedInMap: false };
  if (!result?.analyzed) return { ...empty, analyzedInMap: Boolean(result && nodes[result.elementId]) };
  const out = { ...empty, analyzedInMap: Boolean(nodes[result.elementId]) };
  for (const a of result.affected) {
    out.depthById[a.id] = a.depth;
    if (nodes[a.id]) {
      out.inMap.push(a);
      out[a.impactType].push(a.id);
    } else {
      out.outside.push(a);
      out.outsideIds.push(a.id);
    }
  }
  return out;
}

/** Texto de la profundidad. */
export const depthText = (depth) => `Nivel ${depth}`;

/** Texto de la clasificación de un afectado (no depende del color). */
export const impactTypeText = (impactType) => (impactType === 'direct' ? 'Impacto directo' : 'Impacto indirecto');

/** Texto de la clasificación de un nodo en el mapa. */
export function roleText(role, depth) {
  switch (role) {
    case 'analyzed': return 'Elemento analizado';
    case 'direct': return `Impacto directo · ${depthText(depth)}`;
    case 'indirect': return `Impacto indirecto · ${depthText(depth)}`;
    case 'none': return 'Sin impacto detectado';
    default: return null;
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Frase del resultado para la región viva. */
export function describeResult(result, name) {
  if (!result.analyzed) return `No se ejecutó el análisis de «${name}»: el elemento está inactivo.`;
  const s = summarizeImpact(result);
  if (s.total === 0) return `Análisis de impacto de «${name}»: ningún elemento afectado.`;
  const text = `Análisis de impacto de «${name}»: ${plural(s.total, 'elemento afectado', 'elementos afectados')} (${s.direct} ${s.direct === 1 ? 'directo' : 'directos'}, ${s.indirect} ${s.indirect === 1 ? 'indirecto' : 'indirectos'}).`;
  return s.truncated ? `${text} Resultado parcial: límite de ${s.depthLimit} niveles.` : text;
}

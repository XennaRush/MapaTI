import neo4j from 'neo4j-driver';

import { IMPACT_DEPTH_LIMIT, IMPACT_QUERIES } from '../../src/repositories/impact.repository.js';

/**
 * Grafo en memoria que responde a las consultas del análisis de impacto,
 * reconocidas por su texto EXACTO, con la semántica que el modelo v0.3 (7 y 8)
 * ESPERA de ellas. NO interpreta Cypher y no demuestra que Neo4j calcule lo
 * mismo: es una implementación de referencia en JavaScript que sirve para
 * probar las decisiones del servicio y de las rutas, y para fijar de antemano
 * el resultado esperado de cada caso que se validará después en AuraDB.
 *
 * Semántica de referencia:
 * - d(X): longitud de la ruta activa más corta de X a F, siguiendo DEPENDS_ON
 *   (dependiente -> requerido); todos los nodos de la ruta, F y X incluidos,
 *   activos. Se calcula con una búsqueda en anchura desde F por las aristas
 *   invertidas, pasando solo por elementos activos.
 * - Afectados: 1 <= d(X) <= 10, ordenados por depth, name e id (comparación
 *   por código de carácter, como ORDER BY de Cypher con cadenas).
 * - truncated: existe X con d(X) = 11.
 * - Solo DEPENDS_ON: CONNECTED_TO e incidentes se aceptan como datos para
 *   comprobar que no influyen, pero nunca se recorren.
 *
 * Limitación conocida: no reproduce el comportamiento de Cypher con ciclos
 * (el modelo los prohíbe, 6.3); con un ciclo, Neo4j podría devolver a F como
 * su propio dependiente.
 */

/**
 * @param {object} graph
 * @param {{ id: string, name: string, kind: string, status: string }[]} graph.elements
 * @param {[string, string][]} [graph.dependsOn] Pares [dependiente, requerido].
 * @param {[string, string][]} [graph.connectedTo] Ignorado por el análisis.
 * @param {{ id: string, elementId: string, status: string }[]} [graph.incidents] Ignorados.
 * @param {boolean} [graph.integers] Devuelve depth como Integer de Neo4j (por defecto true).
 */
export function createImpactGraph({ elements, dependsOn = [], connectedTo = [], incidents = [], integers = true }) {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const runs = [];

  /** Distancias mínimas activas hasta F, sin límite (para comprobar 7.5). */
  function minimumDistances(failedId) {
    const failed = byId.get(failedId);
    const distances = new Map();
    if (!failed || failed.status !== 'active') return distances;
    const dependentsOf = new Map();
    for (const [dependent, required] of dependsOn) {
      if (!dependentsOf.has(required)) dependentsOf.set(required, []);
      dependentsOf.get(required).push(dependent);
    }
    const visited = new Set([failedId]);
    let frontier = [failedId];
    for (let depth = 1; frontier.length > 0; depth += 1) {
      const next = [];
      for (const node of frontier) {
        for (const dependent of dependentsOf.get(node) ?? []) {
          if (visited.has(dependent) || byId.get(dependent)?.status !== 'active') continue;
          visited.add(dependent);
          distances.set(dependent, depth);
          next.push(dependent);
        }
      }
      frontier = next;
    }
    return distances;
  }

  function affectedRows(failedId) {
    const rows = [];
    for (const [id, depth] of minimumDistances(failedId)) {
      if (depth > IMPACT_DEPTH_LIMIT) continue;
      const { name, kind } = byId.get(id);
      rows.push({ id, name, kind, depth, impactType: depth === 1 ? 'direct' : 'indirect' });
    }
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    rows.sort((a, b) => a.depth - b.depth || cmp(a.name, b.name) || cmp(a.id, b.id));
    return rows.map((row) => ({ ...row, depth: integers ? neo4j.int(row.depth) : row.depth }));
  }

  function onRun(query, params) {
    runs.push({ query, params });
    const { elementId } = params;
    if (query === IMPACT_QUERIES.GET_ELEMENT_STATUS) {
      return byId.has(elementId) ? [{ status: byId.get(elementId).status }] : [];
    }
    if (query === IMPACT_QUERIES.FIND_AFFECTED) {
      return affectedRows(elementId);
    }
    if (query === IMPACT_QUERIES.DETECT_TRUNCATION) {
      if (!byId.has(elementId)) return [];
      const truncated = [...minimumDistances(elementId).values()].some((d) => d === IMPACT_DEPTH_LIMIT + 1);
      return [{ truncated }];
    }
    throw new Error('Doble de prueba: consulta no esperada.');
  }

  return { onRun, runs, minimumDistances, connectedTo, incidents };
}

/** Elemento de prueba activo o inactivo. */
export function element(id, name, { kind = 'server', status = 'active' } = {}) {
  return { id, name, kind, status };
}

/** UUID v4 determinista para los nodos generados de una cadena: prefijo + índice. */
export function chainId(prefix, index) {
  return `${prefix}${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`;
}

/**
 * Cadena lineal C(n) -> C(n-1) -> ... -> C(1) -> F: C(k) está a distancia k de F.
 * @returns {{ elements: object[], dependsOn: [string, string][], ids: string[] }}
 *   ids[k - 1] es el elemento situado a k saltos.
 */
export function chain(prefix, length, failedId, { inactive = [] } = {}) {
  const ids = Array.from({ length }, (_, i) => chainId(prefix, i + 1));
  const elements = ids.map((id, i) => element(id, `${prefix}-${String(i + 1).padStart(2, '0')}`, {
    status: inactive.includes(i + 1) ? 'inactive' : 'active',
  }));
  const dependsOn = ids.map((id, i) => [id, i === 0 ? failedId : ids[i - 1]]);
  return { elements, dependsOn, ids };
}

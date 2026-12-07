/**
 * Modelo del explorador gráfico: transformaciones PURAS de las respuestas de
 * la API a nodos y relaciones. No conoce Cytoscape ni React.
 *
 * Autoridad: docs/modelo-datos/modelo-grafo-v0.3.md (4.1, 4.2) y
 * docs/arquitectura/api-relaciones.md.
 *
 * - GraphNode: { id, name, kind, status, isRoot }. El UUID es la identidad;
 *   los nombres pueden repetirse y nunca se usan para identificar ni deducir.
 * - GraphEdge: { id, type, source, target, directed }.
 *   - DEPENDS_ON (dirigida): source = dependiente, target = requerido.
 *     `dependsOn` de A → A → B; `dependents` de A → C → A.
 *   - CONNECTED_TO (no dirigida): id canónico CONNECTED_TO:<uuid menor>:<uuid mayor>.
 *     source/target son ese orden canónico, que solo evita duplicados y no
 *     tiene significado funcional.
 *
 * Estado del grafo (inmutable): { rootId, nodes: { [id]: GraphNode },
 * edges: { [id]: GraphEdge }, expanded: { [id]: true } }.
 */

export const DEPENDS_ON = 'DEPENDS_ON';
export const CONNECTED_TO = 'CONNECTED_TO';
export const EDGE_TYPES = Object.freeze([DEPENDS_ON, CONNECTED_TO]);

/** @typedef {{ id: string, name: string, kind: string, status: string, isRoot: boolean }} GraphNode */
/** @typedef {{ id: string, type: 'DEPENDS_ON'|'CONNECTED_TO', source: string, target: string, directed: boolean }} GraphEdge */
/** @typedef {{ dependsOn: object[], dependents: object[], connections: object[] }} Neighborhood */

const normalizeId = (id) => String(id).toLowerCase();

export function dependencyEdge(dependentId, requiredId) {
  const source = normalizeId(dependentId);
  const target = normalizeId(requiredId);
  return { id: `${DEPENDS_ON}:${source}:${target}`, type: DEPENDS_ON, source, target, directed: true };
}

export function connectionEdge(idA, idB) {
  const a = normalizeId(idA);
  const b = normalizeId(idB);
  const [low, high] = a < b ? [a, b] : [b, a];
  return { id: `${CONNECTED_TO}:${low}:${high}`, type: CONNECTED_TO, source: low, target: high, directed: false };
}

/** Nodo a partir de un Element o de un vecino ({ id, name, kind, status }); solo esas propiedades. */
export function toGraphNode(element, rootId) {
  const id = normalizeId(element.id);
  return { id, name: element.name, kind: element.kind, status: element.status, isRoot: id === normalizeId(rootId) };
}

/**
 * Convierte la vecindad de un elemento (dependencias y conexiones) en nodos
 * vecinos y relaciones, sin duplicados. El propio elemento no se incluye
 * como nodo (ya está en el grafo); un vecino igual a él se ignora.
 * @param {string} elementId
 * @param {Neighborhood} neighborhood
 * @returns {{ nodes: GraphNode[], edges: GraphEdge[] }}
 */
export function neighborhoodToGraph(elementId, { dependsOn, dependents, connections }, rootId = null) {
  const self = normalizeId(elementId);
  const nodes = new Map();
  const edges = new Map();
  const visit = (neighbor, makeEdge) => {
    const node = toGraphNode(neighbor, rootId);
    if (node.id === self) return;
    nodes.set(node.id, node);
    const edge = makeEdge(node.id);
    edges.set(edge.id, edge);
  };
  for (const n of dependsOn) visit(n, (other) => dependencyEdge(self, other));
  for (const n of dependents) visit(n, (other) => dependencyEdge(other, self));
  for (const n of connections) visit(n, (other) => connectionEdge(self, other));
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Grafo con solo el elemento raíz, sin relaciones consultadas. */
export function createGraph(rootElement) {
  const root = toGraphNode(rootElement, rootElement.id);
  return { rootId: root.id, nodes: { [root.id]: root }, edges: {}, expanded: {} };
}

/** «Restablecer mapa»: vuelve a dejar solo el elemento raíz. */
export function resetGraph(graph) {
  return createGraph(graph.nodes[graph.rootId]);
}

const touches = (edge, id) => edge.source === id || edge.target === id;

/**
 * Incorpora la vecindad consultada de `elementId`.
 *
 * - Una vecindad contiene TODAS las relaciones del elemento, así que las
 *   relaciones del grafo que lo tocan se sustituyen por las recibidas: una
 *   relación que ya no existe desaparece al actualizar.
 * - Nodos: uno por UUID. Un nodo ya cargado conserva su identidad y su marca
 *   de raíz y toma el nombre, tipo y estado recién recibidos.
 * - Un nodo que se queda sin relaciones en el mapa se retira si no es la raíz
 *   ni se ha explorado (solo estaba por una relación que ya no existe).
 * - El elemento queda marcado como explorado.
 *
 * @returns {{ graph, added: { nodes: string[], edges: string[] }, removed: { nodes: string[], edges: string[] } }}
 */
export function applyNeighborhood(graph, elementId, neighborhood) {
  const self = normalizeId(elementId);
  if (!graph.nodes[self]) return { graph, added: { nodes: [], edges: [] }, removed: { nodes: [], edges: [] } };
  const fragment = neighborhoodToGraph(self, neighborhood, graph.rootId);

  const nodes = { ...graph.nodes };
  const addedNodes = [];
  for (const node of fragment.nodes) {
    const existing = nodes[node.id];
    if (existing) nodes[node.id] = { ...existing, name: node.name, kind: node.kind, status: node.status };
    else {
      nodes[node.id] = node;
      addedNodes.push(node.id);
    }
  }

  const edges = {};
  const removedEdges = [];
  for (const [id, edge] of Object.entries(graph.edges)) {
    if (touches(edge, self)) removedEdges.push(id);
    else edges[id] = edge;
  }
  const addedEdges = [];
  for (const edge of fragment.edges) {
    edges[edge.id] = edge;
    const index = removedEdges.indexOf(edge.id);
    if (index === -1) addedEdges.push(edge.id);
    else removedEdges.splice(index, 1); // seguía existiendo
  }

  const expanded = { ...graph.expanded, [self]: true };
  const removedNodes = [];
  const connected = new Set(Object.values(edges).flatMap((e) => [e.source, e.target]));
  for (const id of Object.keys(nodes)) {
    if (id !== graph.rootId && !expanded[id] && !connected.has(id)) {
      delete nodes[id];
      removedNodes.push(id);
    }
  }

  return {
    graph: { rootId: graph.rootId, nodes, edges, expanded },
    added: { nodes: addedNodes, edges: addedEdges },
    removed: { nodes: removedNodes, edges: removedEdges },
  };
}

const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id);

/** Nodos para la lista textual: la raíz primero y después por nombre e id. */
export function sortedNodes(graph) {
  const others = Object.values(graph.nodes).filter((n) => !n.isRoot).sort(byName);
  return [graph.nodes[graph.rootId], ...others];
}

/**
 * Relaciones cargadas de un nodo, desde su punto de vista:
 * - dependsOn: lo que necesita (él → otro);
 * - dependents: lo que lo necesita (otro → él);
 * - connections: conectados, sin dirección.
 * @returns {{ dependsOn: { edge, node }[], dependents: { edge, node }[], connections: { edge, node }[] }}
 */
export function relationsOf(graph, nodeId) {
  const result = { dependsOn: [], dependents: [], connections: [] };
  for (const edge of Object.values(graph.edges)) {
    if (!touches(edge, nodeId)) continue;
    const otherId = edge.source === nodeId ? edge.target : edge.source;
    const entry = { edge, node: graph.nodes[otherId] };
    if (edge.type === CONNECTED_TO) result.connections.push(entry);
    else if (edge.source === nodeId) result.dependsOn.push(entry);
    else result.dependents.push(entry);
  }
  for (const list of Object.values(result)) list.sort((a, b) => byName(a.node, b.node));
  return result;
}

/** Número de nodos y relaciones cargados, y relaciones por tipo. */
export function graphCounts(graph) {
  const edges = Object.values(graph.edges);
  return {
    nodes: Object.keys(graph.nodes).length,
    edges: edges.length,
    [DEPENDS_ON]: edges.filter((e) => e.type === DEPENDS_ON).length,
    [CONNECTED_TO]: edges.filter((e) => e.type === CONNECTED_TO).length,
  };
}

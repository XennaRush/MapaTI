import { describe, expect, it } from 'vitest';

import {
  applyNeighborhood,
  connectionEdge,
  CONNECTED_TO,
  createGraph,
  dependencyEdge,
  DEPENDS_ON,
  graphCounts,
  neighborhoodToGraph,
  relationsOf,
  resetGraph,
  sortedNodes,
} from './graphModel.js';

const el = (id, name, extra = {}) => ({ id, name, kind: 'server', status: 'active', ...extra });
const A = el('aaaaaaaa-0000-4000-8000-000000000001', 'Portal', { kind: 'application' });
const B = el('bbbbbbbb-0000-4000-8000-000000000002', 'DB', { kind: 'database' });
const C = el('cccccccc-0000-4000-8000-000000000003', 'API');
const D = el('dddddddd-0000-4000-8000-000000000004', 'SW', { kind: 'switch', status: 'inactive' });
const empty = { dependsOn: [], dependents: [], connections: [] };
const hood = (h) => ({ ...empty, ...h });

describe('neighborhoodToGraph: dirección de las relaciones', () => {
  it('dependsOn de A: A → B (A depende de B)', () => {
    const { nodes, edges } = neighborhoodToGraph(A.id, hood({ dependsOn: [B] }));
    expect(nodes.map((n) => n.id)).toEqual([B.id]);
    expect(edges).toEqual([{ id: `DEPENDS_ON:${A.id}:${B.id}`, type: DEPENDS_ON, source: A.id, target: B.id, directed: true }]);
  });

  it('dependents de A: C → A (C depende de A); nunca se invierte', () => {
    const { edges } = neighborhoodToGraph(A.id, hood({ dependents: [C] }));
    expect(edges).toEqual([{ id: `DEPENDS_ON:${C.id}:${A.id}`, type: DEPENDS_ON, source: C.id, target: A.id, directed: true }]);
  });

  it('connections: sin dirección, id canónico del par (UUID menor primero) sea cual sea el extremo', () => {
    const fromA = neighborhoodToGraph(A.id, hood({ connections: [D] })).edges[0];
    const fromD = neighborhoodToGraph(D.id, hood({ connections: [A] })).edges[0];
    expect(fromA).toEqual({ id: `CONNECTED_TO:${A.id}:${D.id}`, type: CONNECTED_TO, source: A.id, target: D.id, directed: false });
    expect(fromD).toEqual(fromA);
    expect(connectionEdge(D.id, A.id)).toEqual(connectionEdge(A.id, D.id));
  });

  it('un vecino en varias listas es un solo nodo con una relación por tipo y sentido', () => {
    const { nodes, edges } = neighborhoodToGraph(A.id, hood({ dependsOn: [B], connections: [B] }));
    expect(nodes).toHaveLength(1);
    expect(edges.map((e) => e.id).sort()).toEqual([`CONNECTED_TO:${A.id}:${B.id}`, `DEPENDS_ON:${A.id}:${B.id}`]);
  });

  it('UUID repetido en la respuesta: un nodo y una relación', () => {
    const { nodes, edges } = neighborhoodToGraph(A.id, hood({ dependsOn: [B, { ...B }] }));
    expect(nodes).toHaveLength(1);
    expect(edges).toHaveLength(1);
  });

  it('nombres repetidos con UUID distintos: dos nodos (la identidad es el UUID)', () => {
    const twin = el('eeeeeeee-0000-4000-8000-000000000005', 'DB', { kind: 'database' });
    const { nodes } = neighborhoodToGraph(A.id, hood({ dependsOn: [B, twin] }));
    expect(nodes.map((n) => n.id)).toEqual([B.id, twin.id]);
  });

  it('solo id, name, kind y status; los inactivos se conservan con su estado', () => {
    const { nodes } = neighborhoodToGraph(A.id, hood({ connections: [{ ...D, description: 'x', location: 'y' }] }));
    expect(nodes).toEqual([{ id: D.id, name: 'SW', kind: 'switch', status: 'inactive', isRoot: false }]);
  });

  it('normaliza UUID a minúsculas e ignora al propio elemento', () => {
    const { nodes, edges } = neighborhoodToGraph(A.id.toUpperCase(), hood({ dependsOn: [{ ...B, id: B.id.toUpperCase() }, A] }));
    expect(nodes.map((n) => n.id)).toEqual([B.id]);
    expect(edges[0]).toEqual(dependencyEdge(A.id, B.id));
  });
});

describe('applyNeighborhood', () => {
  it('incorpora nodos y relaciones, marca el nodo como explorado y conserva la raíz', () => {
    const { graph, added } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B], dependents: [C], connections: [D] }));
    expect(Object.keys(graph.nodes).sort()).toEqual([A.id, B.id, C.id, D.id].sort());
    expect(graph.nodes[A.id].isRoot).toBe(true);
    expect(graph.expanded).toEqual({ [A.id]: true });
    expect(added.nodes).toHaveLength(3);
    expect(added.edges).toHaveLength(3);
  });

  it('relaciones recibidas desde ambos extremos: una sola instancia (dedupe)', () => {
    let { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B], connections: [D] }));
    const before = Object.keys(graph.edges).sort();
    const second = applyNeighborhood(graph, B.id, hood({ dependents: [A] }));
    expect(second.added).toEqual({ nodes: [], edges: [] });
    ({ graph } = applyNeighborhood(second.graph, D.id, hood({ connections: [A] })));
    expect(Object.keys(graph.edges).sort()).toEqual(before);
    expect(graphCounts(graph)).toMatchObject({ nodes: 3, edges: 2, DEPENDS_ON: 1, CONNECTED_TO: 1 });
  });

  it('expansión de varios nodos: conserva lo cargado y añade lo nuevo', () => {
    let { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B] }));
    ({ graph } = applyNeighborhood(graph, B.id, hood({ dependents: [A], dependsOn: [C] })));
    expect(Object.keys(graph.edges).sort()).toEqual([`DEPENDS_ON:${A.id}:${B.id}`, `DEPENDS_ON:${B.id}:${C.id}`]);
    expect(graph.expanded).toEqual({ [A.id]: true, [B.id]: true });
  });

  it('actualizar: las relaciones del nodo se sustituyen; las que ya no existen desaparecen', () => {
    let { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B], connections: [D] }));
    const result = applyNeighborhood(graph, A.id, hood({ dependsOn: [B] }));
    graph = result.graph;
    expect(Object.keys(graph.edges)).toEqual([`DEPENDS_ON:${A.id}:${B.id}`]);
    expect(result.removed.edges).toEqual([`CONNECTED_TO:${A.id}:${D.id}`]);
    // D solo estaba por esa conexión y no se había explorado: se retira.
    expect(graph.nodes[D.id]).toBeUndefined();
    expect(result.removed.nodes).toEqual([D.id]);
  });

  it('no retira nodos explorados ni la raíz aunque se queden sin relaciones', () => {
    let { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B] }));
    ({ graph } = applyNeighborhood(graph, B.id, hood({ dependents: [A] })));
    ({ graph } = applyNeighborhood(graph, A.id, empty));
    expect(Object.keys(graph.nodes).sort()).toEqual([A.id, B.id].sort());
    expect(graph.edges).toEqual({});
  });

  it('un nodo ya cargado toma el nombre, tipo y estado recibidos y conserva su marca de raíz', () => {
    let { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B] }));
    ({ graph } = applyNeighborhood(graph, B.id, hood({ dependents: [{ ...A, name: 'Portal v2', status: 'inactive' }] })));
    expect(graph.nodes[A.id]).toEqual({ id: A.id, name: 'Portal v2', kind: 'application', status: 'inactive', isRoot: true });
  });

  it('sin relaciones: solo marca el nodo como explorado', () => {
    const { graph, added } = applyNeighborhood(createGraph(A), A.id, empty);
    expect(Object.keys(graph.nodes)).toEqual([A.id]);
    expect(graph.expanded[A.id]).toBe(true);
    expect(added).toEqual({ nodes: [], edges: [] });
  });

  it('nodo que ya no está en el mapa: no cambia nada', () => {
    const graph = createGraph(A);
    expect(applyNeighborhood(graph, B.id, hood({ dependsOn: [C] })).graph).toBe(graph);
  });

  it('no muta el grafo de entrada', () => {
    const graph = createGraph(A);
    const snapshot = JSON.stringify(graph);
    applyNeighborhood(graph, A.id, hood({ dependsOn: [B] }));
    expect(JSON.stringify(graph)).toBe(snapshot);
  });

  it('restablecer deja solo la raíz', () => {
    const { graph } = applyNeighborhood(createGraph(A), A.id, hood({ dependsOn: [B], connections: [D] }));
    expect(resetGraph(graph)).toEqual(createGraph(A));
  });
});

describe('consultas sobre el grafo', () => {
  it('relationsOf: cada relación desde el punto de vista del nodo', () => {
    const { graph } = applyNeighborhood(createGraph(B), B.id, hood({ dependsOn: [C], dependents: [A], connections: [D] }));
    const r = relationsOf(graph, B.id);
    expect(r.dependsOn.map((x) => x.node.name)).toEqual(['API']);
    expect(r.dependents.map((x) => x.node.name)).toEqual(['Portal']);
    expect(r.connections.map((x) => x.node.name)).toEqual(['SW']);
    expect(relationsOf(graph, A.id).dependsOn.map((x) => x.node.name)).toEqual(['DB']);
  });

  it('sortedNodes: la raíz primero y después por nombre e id', () => {
    const { graph } = applyNeighborhood(createGraph(B), B.id, hood({ dependsOn: [D, C], dependents: [A] }));
    expect(sortedNodes(graph).map((n) => n.name)).toEqual(['DB', 'API', 'Portal', 'SW']);
  });
});

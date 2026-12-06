import { RELATIONSHIP_QUERIES as Q } from '../../src/repositories/relationship.repository.js';
import { scriptedQueries } from './fake-neo4j.js';

/**
 * Grafo en memoria que responde a las consultas de relationship.repository.js,
 * reconocidas por su texto EXACTO, con la semántica que se ESPERA de ellas.
 *
 * Sirve para probar la lógica del servicio y la serialización de escrituras
 * (por ejemplo, que dos peticiones opuestas no creen un ciclo cuando pasan por
 * la cola). NO demuestra que Neo4j se comporte así: el texto Cypher se
 * comprueba en relationship.repository.test.js y el comportamiento real del
 * grafo, contra AuraDB (integración posterior).
 *
 * - Nodos: { id, name, kind, status }.
 * - DEPENDS_ON: pares [desde, hasta].
 * - CONNECTED_TO: pares [desde, hasta] tal como estarían almacenados (dirección física).
 */
export function createRelationshipGraph({ elements = [], dependsOn = [], connectedTo = [] } = {}) {
  const nodes = new Map(elements.map((e) => [e.id, { ...e }]));
  const deps = dependsOn.map(([from, to]) => ({ from, to }));
  const conns = connectedTo.map(([from, to]) => ({ from, to }));

  const view = (id) => {
    const { name, kind, status } = nodes.get(id);
    return { id, name, kind, status };
  };
  const byNameThenId = (a, b) => {
    const na = a.name.toLowerCase();
    const nb = b.name.toLowerCase();
    if (na !== nb) return na < nb ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  };
  /** ¿Hay una ruta de DEPENDS_ON de longitud >= 1 desde `start` hasta `target`? */
  const reaches = (start, target) => {
    const seen = new Set();
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop();
      for (const { from, to } of deps) {
        if (from !== current) continue;
        if (to === target) return true;
        if (!seen.has(to)) {
          seen.add(to);
          pending.push(to);
        }
      }
    }
    return false;
  };
  const both = (a, b) => nodes.has(a) && nodes.has(b);
  const bothActive = (a, b) => both(a, b) && nodes.get(a).status === 'active' && nodes.get(b).status === 'active';
  const linked = (a, b) => conns.some((c) => (c.from === a && c.to === b) || (c.from === b && c.to === a));
  const removeWhere = (list, predicate) => {
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (predicate(list[i])) {
        list.splice(i, 1);
        removed += 1;
      }
    }
    return removed;
  };

  const onRun = scriptedQueries({
    [Q.GET_PAIR_STATE]: ({ firstId, secondId }) => [{
      firstExists: nodes.has(firstId),
      firstStatus: nodes.get(firstId)?.status ?? null,
      secondExists: nodes.has(secondId),
      secondStatus: nodes.get(secondId)?.status ?? null,
    }],
    [Q.DEPENDENCY_EXISTS]: ({ fromId, toId }) => (both(fromId, toId)
      ? [{ alreadyExists: deps.some((d) => d.from === fromId && d.to === toId) }] : []),
    [Q.WOULD_CREATE_CYCLE]: ({ fromId, toId }) => (both(fromId, toId)
      ? [{ wouldCreateCycle: reaches(toId, fromId) }] : []),
    [Q.CREATE_DEPENDENCY]: ({ fromId, toId }) => {
      if (!bothActive(fromId, toId)) return [];
      if (!deps.some((d) => d.from === fromId && d.to === toId)) deps.push({ from: fromId, to: toId });
      return [{ dependentId: fromId, requiredId: toId }];
    },
    [Q.DELETE_DEPENDENCY]: ({ fromId, toId }) => [{
      deleted: removeWhere(deps, (d) => d.from === fromId && d.to === toId),
    }],
    [Q.LIST_DEPENDENCIES]: ({ id }) => (nodes.has(id) ? [{
      elementId: id,
      dependsOn: deps.filter((d) => d.from === id).map((d) => view(d.to)).sort(byNameThenId),
      dependents: deps.filter((d) => d.to === id).map((d) => view(d.from)).sort(byNameThenId),
    }] : []),
    [Q.CONNECTION_EXISTS]: ({ lowId, highId }) => (both(lowId, highId)
      ? [{ alreadyExists: linked(lowId, highId) }] : []),
    [Q.CREATE_CONNECTION]: ({ lowId, highId }) => {
      if (!bothActive(lowId, highId)) return [];
      if (!conns.some((c) => c.from === lowId && c.to === highId)) conns.push({ from: lowId, to: highId });
      return [{ lowId, highId }];
    },
    [Q.DELETE_CONNECTION]: ({ elementId, otherId }) => [{
      deleted: removeWhere(conns, (c) => (c.from === elementId && c.to === otherId) || (c.from === otherId && c.to === elementId)),
    }],
    [Q.LIST_CONNECTIONS]: ({ id }) => (nodes.has(id) ? [{
      elementId: id,
      connections: conns
        .filter((c) => c.from === id || c.to === id)
        .map((c) => view(c.from === id ? c.to : c.from))
        .sort(byNameThenId),
    }] : []),
  });

  return { nodes, deps, conns, onRun, reaches };
}

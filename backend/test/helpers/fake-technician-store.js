import neo4j from 'neo4j-driver';

import { TECHNICIAN_QUERIES as Q } from '../../src/repositories/technician.repository.js';

/**
 * Técnicos en memoria para probar el servicio y las rutas de Technician.
 * Reconoce cada consulta por su texto EXACTO y responde con la semántica
 * ESPERADA (la documentada en el repositorio). NO interpreta Cypher ni simula
 * la restricción de unicidad de Neo4j.
 *
 * `technicians` puede ser el mismo Map que usa createIncidentGraph, para probar
 * flujos completos de ASSIGNED_TO sobre un único grafo simulado.
 */
export function createTechnicianStore(technicians = new Map()) {
  const node = (props) => ({ labels: ['Technician'], properties: { ...props } });
  const asNumber = (value) => (neo4j.isInt(value) ? value.toNumber() : value);
  const listQueries = new Map(Object.entries(Q.LIST_TECHNICIANS).map(([key, query]) => [query, key.split(':')]));

  const matches = (t, { active, search }) =>
    (active === null || t.active === active)
    && (search === null || t.name.toLowerCase().includes(search.toLowerCase()));

  const compareByName = (sortOrder) => (a, b) => {
    const sign = sortOrder === 'asc' ? 1 : -1;
    for (const key of [(x) => x.name.toLowerCase(), (x) => x.name]) {
      if (key(a) < key(b)) return -sign;
      if (key(a) > key(b)) return sign;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };

  function onRun(query, params) {
    if (query === Q.CREATE_TECHNICIAN) {
      if (!technicians.has(params.id)) {
        technicians.set(params.id, { id: params.id, name: params.name, active: true, ...params.optional });
      }
      return [{ t: node(technicians.get(params.id)) }];
    }
    if (query === Q.EMAIL_IN_USE) {
      const inUse = [...technicians.values()].some((t) => t.email === params.email && t.id !== params.id);
      return [{ inUse }];
    }
    if (query === Q.FIND_TECHNICIAN_BY_ID) {
      return technicians.has(params.id) ? [{ t: node(technicians.get(params.id)) }] : [];
    }
    if (query === Q.COUNT_TECHNICIANS) {
      return [{ total: neo4j.int([...technicians.values()].filter((t) => matches(t, params)).length) }];
    }
    if (listQueries.has(query)) {
      const [, sortOrder] = listQueries.get(query);
      const skip = asNumber(params.skip);
      const limit = asNumber(params.limit);
      return [...technicians.values()]
        .filter((t) => matches(t, params))
        .sort(compareByName(sortOrder))
        .slice(skip, skip + limit)
        .map((t) => ({ t: node(t) }));
    }
    if (query === Q.UPDATE_TECHNICIAN) {
      const t = technicians.get(params.id);
      if (!t) return [];
      for (const [key, value] of Object.entries(params.changes)) {
        if (value === null) delete t[key]; // SET += con null elimina la propiedad
        else t[key] = value;
      }
      return [{ t: node(t) }];
    }
    if (query === Q.GET_TECHNICIAN_ACTIVE) {
      return technicians.has(params.id) ? [{ active: technicians.get(params.id).active }] : [];
    }
    if (query === Q.DEACTIVATE_TECHNICIAN || query === Q.REACTIVATE_TECHNICIAN) {
      const from = query === Q.DEACTIVATE_TECHNICIAN;
      const t = technicians.get(params.id);
      if (!t || t.active !== from) return [];
      t.active = !from;
      return [{ t: node(t) }];
    }
    return undefined; // consulta ajena: la decide quien combine este doble con otro
  }

  return { onRun, technicians };
}

/** Combina varios onRun: el primero que reconoce la consulta responde. */
export function combineOnRun(...handlers) {
  return (query, params) => {
    for (const handler of handlers) {
      try {
        const rows = handler(query, params);
        if (rows !== undefined) return rows;
      } catch (error) {
        if (!/consulta no esperada/.test(error.message)) throw error;
      }
    }
    throw new Error('Doble de prueba: consulta no esperada.');
  };
}

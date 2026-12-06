import neo4j from 'neo4j-driver';

import { INCIDENT_QUERIES as Q } from '../../src/repositories/incident.repository.js';

/**
 * Grafo en memoria para probar el servicio de incidentes. Reconoce cada
 * consulta por su texto EXACTO y responde con la semántica ESPERADA (la que
 * documenta el repositorio). NO interpreta Cypher: no demuestra que Neo4j
 * ejecute las consultas así; eso queda pendiente de validar contra AuraDB.
 *
 * Reloj: cada consulta de escritura que genera fechas avanza un segundo, para
 * poder comprobar qué fechas cambian y cuáles se conservan.
 */

const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const STATUS_RANK = { open: 1, in_progress: 2, resolved: 3, closed: 4 };

export function clockAt(second) {
  return new neo4j.types.DateTime(2026, 12, 5, 10, 0, second, 0, 0);
}

const asNumber = (value) => (neo4j.isInt(value) ? value.toNumber() : value);

/**
 * @param {object} [initial]
 * @param {object[]} [initial.elements]    { id, name, kind, status }
 * @param {object[]} [initial.technicians] { id, name, active }
 * @param {object[]} [initial.incidents]   propiedades + elementId, technicianId?, extraRelationships?
 */
export function createIncidentGraph({ elements = [], technicians = [], incidents = [] } = {}) {
  const elementMap = new Map(elements.map((e) => [e.id, { ...e }]));
  const technicianMap = new Map(technicians.map((t) => [t.id, { ...t }]));
  const incidentMap = new Map();
  const occurredOn = new Map(); // incidentId -> elementId
  const assignedTo = new Map(); // incidentId -> technicianId
  const extraRelationships = new Map(); // incidentId -> número de relaciones no previstas
  let second = 0;
  const tick = () => clockAt(++second);

  for (const { elementId, technicianId, extraRelationships: extra, ...props } of incidents) {
    incidentMap.set(props.id, { reportedAt: clockAt(0), updatedAt: clockAt(0), ...props });
    if (elementId) occurredOn.set(props.id, elementId);
    if (technicianId) assignedTo.set(props.id, technicianId);
    if (extra) extraRelationships.set(props.id, extra);
  }

  const node = (props) => ({ labels: ['Incident'], properties: { ...props } });
  const elementSummary = (id) => {
    const e = elementMap.get(id);
    return e ? [{ name: e.name, id: e.id, kind: e.kind, status: e.status }] : [];
  };
  const technicianSummary = (id) => {
    const t = id ? technicianMap.get(id) : undefined;
    return t ? [{ name: t.name, id: t.id, active: t.active }] : [];
  };
  const detailRow = (id) => ({
    i: node(incidentMap.get(id)),
    elements: elementSummary(occurredOn.get(id)),
    technicians: technicianSummary(assignedTo.get(id)),
  });
  const relationshipCount = (id) =>
    (occurredOn.has(id) ? 1 : 0) + (assignedTo.has(id) ? 1 : 0) + (extraRelationships.get(id) ?? 0);

  const matches = (inc, { status, severity, elementId, search }) =>
    (status === null || inc.status === status)
    && (severity === null || inc.severity === severity)
    && (elementId === null || occurredOn.get(inc.id) === elementId)
    && (search === null || inc.title.toLowerCase().includes(search.toLowerCase()));

  const compare = (sortBy, sortOrder) => (a, b) => {
    const sign = sortOrder === 'asc' ? 1 : -1;
    const keys = {
      reportedAt: [(x) => x.reportedAt.toString()],
      updatedAt: [(x) => x.updatedAt.toString()],
      title: [(x) => x.title.toLowerCase(), (x) => x.title],
      severity: [(x) => SEVERITY_RANK[x.severity]],
      status: [(x) => STATUS_RANK[x.status]],
    }[sortBy];
    for (const key of keys) {
      if (key(a) < key(b)) return -sign;
      if (key(a) > key(b)) return sign;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };

  const listQueries = new Map(Object.entries(Q.LIST_INCIDENTS).map(([key, query]) => [query, key.split(':')]));

  function setIncident(id, changes) {
    const current = incidentMap.get(id);
    const next = { ...current };
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    incidentMap.set(id, next);
  }

  function onRun(query, params) {
    const inc = params.id ? incidentMap.get(params.id) : undefined;

    if (query === Q.CREATE_INCIDENT) {
      if (!elementMap.has(params.elementId)) return [];
      if (!incidentMap.has(params.id)) {
        const now = tick();
        incidentMap.set(params.id, {
          id: params.id,
          title: params.title,
          severity: params.severity,
          status: 'open',
          reportedAt: now,
          updatedAt: now,
          ...params.optional,
        });
        occurredOn.set(params.id, params.elementId);
      }
      return [{ id: params.id }];
    }
    if (query === Q.FIND_INCIDENT_BY_ID) {
      return inc ? [detailRow(params.id)] : [];
    }
    if (query === Q.COUNT_INCIDENTS) {
      return [{ total: neo4j.int([...incidentMap.values()].filter((i) => matches(i, params)).length) }];
    }
    if (listQueries.has(query)) {
      const [sortBy, sortOrder] = listQueries.get(query);
      const skip = asNumber(params.skip);
      const limit = asNumber(params.limit);
      return [...incidentMap.values()]
        .filter((i) => matches(i, params))
        .sort(compare(sortBy, sortOrder))
        .slice(skip, skip + limit)
        .map((i) => detailRow(i.id));
    }
    if (query === Q.LIST_ELEMENT_INCIDENTS) {
      if (!elementMap.has(params.elementId)) return [];
      const list = [...incidentMap.values()]
        .filter((i) => occurredOn.get(i.id) === params.elementId
          && (params.status === null || i.status === params.status)
          && (params.severity === null || i.severity === params.severity))
        .sort(compare('reportedAt', 'desc'))
        .map(node);
      return [{ elementId: params.elementId, incidents: list }];
    }
    if (query === Q.GET_INCIDENT_STATE) {
      if (!inc) return [];
      const tech = assignedTo.get(params.id);
      return [{
        status: inc.status,
        technicianIds: tech && technicianMap.has(tech) ? [tech] : [],
        occurredOn: neo4j.int(occurredOn.has(params.id) ? 1 : 0),
        assignedTo: neo4j.int(tech ? 1 : 0),
        relationships: neo4j.int(relationshipCount(params.id)),
      }];
    }
    if (query === Q.GET_TECHNICIAN_STATE) {
      const t = technicianMap.get(params.technicianId);
      return t ? [{ active: t.active }] : [];
    }
    if (query === Q.UPDATE_INCIDENT) {
      if (!inc || !['open', 'in_progress'].includes(inc.status)) return [];
      setIncident(params.id, { ...params.changes, updatedAt: tick() });
      return [{ id: params.id }];
    }
    const transitions = new Map([
      [Q.START_INCIDENT, ['open', 'in_progress', false]],
      [Q.RESOLVE_INCIDENT, ['in_progress', 'resolved', true]],
      [Q.CLOSE_INCIDENT, ['resolved', 'closed', false]],
    ]);
    if (transitions.has(query)) {
      const [from, to, setsResolvedAt] = transitions.get(query);
      if (!inc || inc.status !== from) return [];
      const now = tick();
      setIncident(params.id, { status: to, updatedAt: now, ...(setsResolvedAt ? { resolvedAt: now } : {}) });
      return [{ id: params.id }];
    }
    if (query === Q.ASSIGN_TECHNICIAN) {
      const t = technicianMap.get(params.technicianId);
      if (!inc || !['open', 'in_progress'].includes(inc.status) || !t || t.active !== true) return [];
      assignedTo.set(params.id, params.technicianId);
      setIncident(params.id, { updatedAt: tick() });
      return [{ id: params.id }];
    }
    if (query === Q.UNASSIGN_TECHNICIAN) {
      if (!inc || !assignedTo.has(params.id) || !['open', 'in_progress'].includes(inc.status)) return [];
      assignedTo.delete(params.id);
      setIncident(params.id, { updatedAt: tick() });
      return [{ id: params.id }];
    }
    if (query === Q.DELETE_INCIDENT) {
      if (!inc || inc.status !== 'open' || extraRelationships.get(params.id)) return [];
      const deletedRelationships = (occurredOn.has(params.id) ? 1 : 0) + (assignedTo.has(params.id) ? 1 : 0);
      incidentMap.delete(params.id);
      occurredOn.delete(params.id);
      assignedTo.delete(params.id);
      return [{ deletedRelationships: neo4j.int(deletedRelationships) }];
    }
    throw new Error('Doble de prueba: consulta no esperada.');
  }

  return { onRun, incidents: incidentMap, elements: elementMap, technicians: technicianMap, occurredOn, assignedTo };
}

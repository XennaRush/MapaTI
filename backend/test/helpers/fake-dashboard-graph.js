import neo4j from 'neo4j-driver';

import { DASHBOARD_LIST_LIMIT, DASHBOARD_QUERIES as Q } from '../../src/repositories/dashboard.repository.js';

/**
 * Grafo en memoria para probar el servicio y la ruta del panel. Reconoce cada
 * consulta por su texto EXACTO y responde con la semántica ESPERADA (la que
 * documenta dashboard.repository.js). NO interpreta Cypher: no demuestra que
 * Neo4j calcule así los resultados. Lo que sí se comprobó contra AuraDB 5.27
 * (EXPLAIN y ejecución sobre el grafo real) está en api-dashboard.md.
 *
 * Las relaciones se guardan como listas, así que se pueden repetir (datos
 * fuera del modelo, p. ej. dos ASSIGNED_TO iguales) para comprobar que el
 * servicio no depende de que el grafo cumpla las cardinalidades.
 *
 * Integers del driver y DateTime nativos, como los devuelve Neo4j.
 */
export const at = (minute, second = 0) => new neo4j.types.DateTime(2026, 12, 7, 9, minute, second, 0, 0);
const int = (n) => neo4j.int(n);

function groupCount(items, keyOf, extra = {}) {
  const groups = new Map();
  for (const item of items) {
    const key = JSON.stringify(keyOf(item));
    const group = groups.get(key) ?? { ...keyOf(item), total: 0, ...Object.fromEntries(Object.keys(extra).map((k) => [k, 0])) };
    group.total += 1;
    for (const [k, test] of Object.entries(extra)) if (test(item)) group[k] += 1;
    groups.set(key, group);
  }
  return [...groups.values()].map((g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === 'number' ? int(v) : v])));
}

const byName = (a, b) => {
  const la = a.name.toLowerCase(); const lb = b.name.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return 0;
};
const compareDateDesc = (a, b) => (a === b ? 0 : (a.toString() < b.toString() ? 1 : -1));

/**
 * @param {object} graph
 * @param {object[]} [graph.elements]    propiedades de Element
 * @param {object[]} [graph.incidents]   propiedades de Incident (reportedAt: DateTime)
 * @param {object[]} [graph.technicians] propiedades de Technician (puede incluir email y specialty)
 * @param {[string,string][]} [graph.occurredOn] [incidentId, elementId]
 * @param {[string,string][]} [graph.assignedTo] [incidentId, technicianId] (se admiten repetidas)
 */
export function createDashboardGraph({ elements = [], incidents = [], technicians = [], occurredOn = [], assignedTo = [] } = {}) {
  const elementById = new Map(elements.map((e) => [e.id, e]));
  const technicianById = new Map(technicians.map((t) => [t.id, t]));
  const incidentById = new Map(incidents.map((i) => [i.id, i]));
  const assignedOf = (incidentId) => assignedTo.filter(([i, t]) => i === incidentId && technicianById.has(t)).map(([, t]) => technicianById.get(t));
  const elementOf = (incidentId) => occurredOn.filter(([i, e]) => i === incidentId && elementById.has(e)).map(([, e]) => elementById.get(e));

  const onRun = (query, params) => {
    if (query === Q.ELEMENT_COUNTS) {
      return groupCount(elements, (e) => ({ kind: e.kind ?? null, status: e.status ?? null }));
    }
    if (query === Q.INCIDENT_COUNTS) {
      return groupCount(incidents, (i) => ({ status: i.status ?? null, severity: i.severity ?? null }), {
        unassigned: (i) => assignedOf(i.id).length === 0,
      });
    }
    if (query === Q.RECENT_INCIDENTS) {
      return [...incidents]
        .sort((a, b) => compareDateDesc(a.reportedAt, b.reportedAt) || (a.id < b.id ? -1 : 1))
        .slice(0, DASHBOARD_LIST_LIMIT)
        .map((i) => ({
          id: i.id,
          title: i.title,
          status: i.status,
          severity: i.severity,
          reportedAt: i.reportedAt,
          // Proyección e { .id, .name }: solo esas dos claves.
          elements: elementOf(i.id).map((e) => ({ id: e.id, name: e.name })),
          technicians: assignedOf(i.id).map((t) => ({ id: t.id, name: t.name })),
        }));
    }
    if (query === Q.TECHNICIAN_COUNTS) {
      const isActive = (incidentId) => params.activeStatuses.includes(incidentById.get(incidentId)?.status);
      return groupCount(technicians, (t) => ({ active: t.active ?? null }), {
        withActiveIncidents: (t) => assignedTo.some(([i, tid]) => tid === t.id && isActive(i)),
      });
    }
    if (query === Q.TECHNICIAN_WORKLOAD) {
      const counts = new Map();
      for (const [incidentId, techId] of assignedTo) {
        const incident = incidentById.get(incidentId);
        if (!incident || !technicianById.has(techId) || !params.activeStatuses.includes(incident.status)) continue;
        const set = counts.get(techId) ?? new Set();
        set.add(incidentId); // count(DISTINCT i)
        counts.set(techId, set);
      }
      return [...counts.entries()]
        .map(([id, set]) => ({ t: technicianById.get(id), n: set.size }))
        .sort((a, b) => b.n - a.n || byName(a.t, b.t) || (a.t.id < b.t.id ? -1 : 1))
        .slice(0, DASHBOARD_LIST_LIMIT)
        .map(({ t, n }) => ({ id: t.id, name: t.name, active: t.active, activeIncidents: int(n) }));
    }
    throw new Error('Doble de prueba: consulta no esperada.');
  };

  return { onRun };
}

/*
 * Grafo de referencia compartido por las pruebas del servicio y de la ruta.
 * Incluye una ASSIGNED_TO repetida, un técnico inactivo con un incidente
 * activo y dos incidentes con la misma fecha de reporte.
 */
export const id = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const E = {
  web: { id: id('e', 1), name: 'Servidor web', kind: 'server', status: 'active' },
  old: { id: id('e', 2), name: 'Servidor antiguo', kind: 'server', status: 'inactive' },
  db: { id: id('e', 3), name: 'BD Clientes', kind: 'database', status: 'active' },
  nas: { id: id('e', 4), name: 'NAS-01', kind: 'storage', status: 'active' },
};
export const T = {
  ana: { id: id('a', 1), name: 'Ana Pérez', specialty: 'Redes', email: 'ana@example.test', active: true },
  beto: { id: id('a', 2), name: 'Beto Ruiz', email: 'beto@example.test', active: true },
  carla: { id: id('a', 3), name: 'Carla Díaz', specialty: 'BD', email: 'carla@example.test', active: false },
  dani: { id: id('a', 4), name: 'Dani Gil', active: true },
};
export const incident = (n, title, status, severity, reportedAt) => ({ id: id('9', n), title, status, severity, reportedAt, updatedAt: reportedAt, description: 'interna' });
export const I = {
  i1: incident(1, 'Caída web', 'open', 'high', at(10)),
  i2: incident(2, 'Disco lleno', 'in_progress', 'critical', at(20)),
  i3: incident(8, 'Latencia BD', 'open', 'low', at(30)),
  i4: incident(4, 'Backup fallido', 'resolved', 'medium', at(40)),
  i5: incident(5, 'Certificado', 'closed', 'low', at(50)),
  i6: incident(6, 'Réplica lenta', 'in_progress', 'medium', at(30)), // misma fecha que i3, id menor
  i7: incident(7, 'Error 500', 'open', 'critical', at(5)),
};
export const GRAPH = {
  elements: Object.values(E),
  technicians: Object.values(T),
  incidents: Object.values(I),
  occurredOn: [[I.i1.id, E.web.id], [I.i2.id, E.web.id], [I.i3.id, E.db.id], [I.i4.id, E.nas.id], [I.i5.id, E.web.id], [I.i6.id, E.old.id], [I.i7.id, E.db.id]],
  assignedTo: [
    [I.i1.id, T.ana.id], [I.i1.id, T.ana.id], // repetida (fuera del modelo): no debe contar dos veces
    [I.i2.id, T.carla.id], // técnico inactivo con un incidente activo
    [I.i4.id, T.ana.id], // resuelto: no es carga
    [I.i6.id, T.ana.id],
    [I.i7.id, T.beto.id],
  ],
};

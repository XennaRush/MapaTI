import { withSession } from '../infrastructure/neo4j-session.js';
import * as dashboardRepository from '../repositories/dashboard.repository.js';
import { validateEmptyBody, ELEMENT_KINDS } from '../validation/element.validation.js';
import { validateNoQueryParams } from '../validation/impact.validation.js';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../validation/incident.validation.js';
import { ACTIVE_STATUSES } from './incident.service.js';

/**
 * Panel operativo (GET /api/dashboard/summary): métricas agregadas de
 * elementos, incidentes y técnicos leídas de Neo4j.
 *
 * Es una LECTURA: no usa la cola global de escritura ni runWrite ni
 * executeWrite. Las cinco consultas se ejecutan en una única transacción
 * executeRead de una sola sesión, que se cierra siempre (withSession). Esa
 * transacción no es una fotografía atómica del grafo: con escrituras
 * concurrentes, dos consultas pueden ver estados distintos (ver
 * docs/arquitectura/api-dashboard.md, «Consistencia»).
 *
 * Clasificación según los catálogos del modelo v0.3 (los mismos que usan los
 * validadores): byKind, byStatus y bySeverity tienen SIEMPRE todas las claves
 * del catálogo, a cero si no hay datos. Un valor almacenado fuera del
 * catálogo (escrituras externas) solo cuenta en el total.
 *
 * Sin datos personales: ni email ni specialty de los técnicos.
 *
 * Dependencias inyectadas para probar sin Neo4j:
 * - openSession(): sesión del driver compartido (app.js).
 * - repository: por defecto, repositories/dashboard.repository.js.
 * - now(): instante de generación del resumen.
 */
const LOG_TAG = 'dashboard';

const sum = (rows, key, predicate = () => true) => rows.reduce((acc, row) => acc + (predicate(row) ? row[key] : 0), 0);

export function createDashboardService({ openSession, repository = dashboardRepository, now = () => new Date() }) {
  if (typeof openSession !== 'function') {
    throw new TypeError('createDashboardService requiere openSession.');
  }

  /**
   * @returns {Promise<object>} el resumen (ver api-dashboard.md).
   * @throws {ValidationError} parámetros de consulta o cuerpo (sin abrir sesión).
   */
  async function getSummary(rawQuery, body) {
    validateNoQueryParams(rawQuery);
    validateEmptyBody(body);
    const params = { activeStatuses: [...ACTIVE_STATUSES] };

    const raw = await withSession(
      openSession,
      (session) => session.executeRead(async (tx) => ({
        elements: await repository.countElements(tx),
        incidents: await repository.countIncidents(tx),
        recent: await repository.findRecentIncidents(tx),
        technicians: await repository.countTechnicians(tx, params),
        workload: await repository.findTechnicianWorkload(tx, params),
      })),
      { tag: LOG_TAG },
    );

    return buildSummary(raw, now());
  }

  return Object.freeze({ getSummary });
}

/** Filas agregadas de Neo4j -> resumen público. Exportada para las pruebas. */
export function buildSummary({ elements, incidents, recent, technicians, workload }, generatedAt) {
  const isActive = (row) => ACTIVE_STATUSES.includes(row.status);
  return {
    generatedAt: generatedAt.toISOString(),
    elements: {
      total: sum(elements, 'total'),
      active: sum(elements, 'total', (r) => r.status === 'active'),
      inactive: sum(elements, 'total', (r) => r.status === 'inactive'),
      byKind: ELEMENT_KINDS.map((kind) => ({ kind, total: sum(elements, 'total', (r) => r.kind === kind) })),
    },
    incidents: {
      total: sum(incidents, 'total'),
      active: sum(incidents, 'total', isActive),
      unassignedActive: sum(incidents, 'unassigned', isActive),
      byStatus: Object.fromEntries(INCIDENT_STATUSES.map((s) => [s, sum(incidents, 'total', (r) => r.status === s)])),
      bySeverity: Object.fromEntries(INCIDENT_SEVERITIES.map((s) => [s, sum(incidents, 'total', (r) => r.severity === s)])),
      recent: recent.map((i) => ({
        id: i.id,
        title: i.title,
        status: i.status,
        severity: i.severity,
        reportedAt: i.reportedAt,
        element: i.element,
        technician: i.technician,
      })),
    },
    technicians: {
      total: sum(technicians, 'total'),
      active: sum(technicians, 'total', (r) => r.active === true),
      inactive: sum(technicians, 'total', (r) => r.active === false),
      withActiveIncidents: sum(technicians, 'withActiveIncidents'),
      workload: workload.map((t) => ({ id: t.id, name: t.name, active: t.active, activeIncidents: t.activeIncidents })),
    },
  };
}

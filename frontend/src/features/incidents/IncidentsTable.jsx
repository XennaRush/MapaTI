import { Link, useLocation } from 'react-router';

import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { Skeleton } from '../../components/common/ViewStates.jsx';
import { formatDateTime, kindLabel } from '../../utils/format.js';
import layout from '../elements/elements.module.css';
import { IncidentStatusBadge, SeverityBadge } from './IncidentBadges.jsx';
import styles from './incidents.module.css';

const COLUMNS = ['Título', 'Gravedad', 'Estado', 'Elemento afectado', 'Técnico asignado', 'Reportado', 'Última actualización'];

/**
 * Tabla de incidentes con los datos que ya trae GET /api/incidents (elemento
 * y técnico incluidos): ninguna petición por fila. Las acciones están en el
 * detalle, donde se ven el estado y las reglas de cada una.
 */
export function IncidentsTable({ items, updating = false }) {
  const location = useLocation();
  return (
    <div className={layout.tableWrap} aria-busy={updating}>
      {updating && <span className={layout.updating} aria-hidden="true" />}
      <table className={layout.table}>
        <thead>
          <tr>{COLUMNS.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {items.map((incident) => (
            <tr key={incident.id}>
              <td className={styles.cellTitle}>
                <Link to={`/incidents/${incident.id}`} state={{ fromSearch: location.search }} className={layout.nameLink}>
                  {incident.title}
                </Link>
                <span className={layout.id}>{incident.id}</span>
              </td>
              <td><SeverityBadge severity={incident.severity} /></td>
              <td><IncidentStatusBadge status={incident.status} /></td>
              <td>
                {incident.element ? (
                  <span className={styles.elementCell}>
                    <Link to={`/elements/${incident.element.id}`}>{incident.element.name}</Link>
                    <span className={styles.meta}>
                      {kindLabel(incident.element.kind)}
                      {' · '}
                      <ElementStatusBadge status={incident.element.status} />
                    </span>
                  </span>
                ) : <span className={layout.muted}>Sin elemento registrado</span>}
              </td>
              <td>
                {incident.technician ? (
                  <>
                    {incident.technician.name}
                    {!incident.technician.active && <span className={styles.meta}> · Inactivo</span>}
                  </>
                ) : <span className={layout.muted}>Sin asignar</span>}
              </td>
              <td className={layout.nowrap}>{formatDateTime(incident.reportedAt) ?? '—'}</td>
              <td className={layout.nowrap}>{formatDateTime(incident.updatedAt) ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IncidentsTableSkeleton({ rows = 6 }) {
  return (
    <div className={layout.tableWrap} role="status" aria-busy="true" aria-label="Cargando incidentes">
      <table className={layout.table} aria-hidden="true">
        <thead>
          <tr>{COLUMNS.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} data-testid="skeleton-row">
              <td><Skeleton width="80%" /></td>
              <td><Skeleton width={60} height={18} /></td>
              <td><Skeleton width={70} height={18} /></td>
              <td><Skeleton width="70%" /></td>
              <td><Skeleton width={90} /></td>
              <td><Skeleton width={110} /></td>
              <td><Skeleton width={110} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

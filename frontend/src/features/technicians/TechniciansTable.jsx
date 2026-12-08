import { Link, useLocation } from 'react-router';

import common from '../../components/common/common.module.css';
import { Skeleton } from '../../components/common/ViewStates.jsx';
import styles from '../elements/elements.module.css';
import { useCan } from '../auth/permissions.js';
import { TechnicianStatusBadge } from './TechnicianStatusBadge.jsx';

/** Columnas de la tabla de carga (sin datos de contacto ni acciones). */
const COLUMNS = ['Nombre', 'Especialidad', 'Estado'];

function Optional({ value }) {
  return typeof value === 'string' && value !== '' ? value : <span className={styles.muted}>—</span>;
}

/**
 * Tabla de técnicos. Los nombres pueden repetirse: cada fila muestra el UUID.
 * specialty y email se omiten en la API si no existen. El email solo se
 * muestra en esta administración. Acciones: editar (detalle en modo edición) y
 * desactivar o reactivar; `statusBusy` bloquea las acciones de estado mientras
 * una está en curso.
 *
 * RBAC V1: la columna Email solo existe con `technicians:read-contact` (el
 * backend ni siquiera envía el email sin ese permiso); editar exige
 * `technicians:write` y desactivar o reactivar, `technicians:lifecycle`.
 */
export function TechniciansTable({ items, updating = false, onStatusAction, statusBusy = false, pendingId = null }) {
  const location = useLocation();
  const can = useCan();
  const showEmail = can('technicians:read-contact');
  const canEdit = can('technicians:write');
  const canLifecycle = can('technicians:lifecycle');
  const hasActions = canEdit || canLifecycle;
  const columns = ['Nombre', 'Especialidad', ...(showEmail ? ['Email'] : []), 'Estado', ...(hasActions ? ['Acciones'] : [])];
  return (
    <div className={styles.tableWrap} aria-busy={updating}>
      {updating && <span className={styles.updating} aria-hidden="true" />}
      <table className={styles.table}>
        <thead>
          <tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id}>
              <td>
                <Link to={`/technicians/${t.id}`} state={{ fromSearch: location.search }} className={styles.nameLink}>
                  {t.name}
                </Link>
                <span className={styles.id}>{t.id}</span>
              </td>
              <td><Optional value={t.specialty} /></td>
              {showEmail && <td><Optional value={t.email} /></td>}
              <td><TechnicianStatusBadge active={t.active} /></td>
              {hasActions && (
              <td>
                <div className={styles.rowActions}>
                  {canEdit && (
                  <Link
                    to={`/technicians/${t.id}`}
                    state={{ fromSearch: location.search, edit: true }}
                    className={`${common.button} ${common.buttonSmall}`}
                    aria-label={`Editar ${t.name} (${t.id})`}
                  >
                    Editar
                  </Link>
                  )}
                  {canLifecycle && (
                  <button
                    type="button"
                    className={`${common.button} ${common.buttonSmall}`}
                    onClick={() => onStatusAction(t)}
                    disabled={statusBusy}
                    aria-label={`${t.active ? 'Desactivar' : 'Reactivar'} ${t.name} (${t.id})`}
                  >
                    {pendingId === t.id
                      ? (t.active ? 'Desactivando…' : 'Reactivando…')
                      : (t.active ? 'Desactivar' : 'Reactivar')}
                  </button>
                  )}
                </div>
              </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TechniciansTableSkeleton({ rows = 6 }) {
  return (
    <div className={styles.tableWrap} role="status" aria-busy="true" aria-label="Cargando técnicos">
      <table className={styles.table} aria-hidden="true">
        <thead>
          <tr>{COLUMNS.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} data-testid="skeleton-row">
              <td><Skeleton width="70%" /><span style={{ display: 'block', height: 6 }} /><Skeleton width="85%" height={8} /></td>
              <td><Skeleton width={90} /></td>
              <td><Skeleton width={140} /></td>
              <td><Skeleton width={60} height={18} /></td>
              <td><Skeleton width={130} height={20} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

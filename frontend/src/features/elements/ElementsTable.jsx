import { Link, useLocation } from 'react-router';

import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { Skeleton } from '../../components/common/ViewStates.jsx';
import { formatDateTime, kindLabel } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import styles from './elements.module.css';

const COLUMNS = ['Nombre', 'Tipo', 'Estado', 'Descripción', 'Ubicación', 'Última modificación'];

function Optional({ value, clamp = false }) {
  if (typeof value !== 'string' || value === '') return <span className={styles.muted}>—</span>;
  return clamp ? <span className={styles.clamp} title={value}>{value}</span> : value;
}

/**
 * Tabla de elementos. `description` y `location` se omiten en la API si no existen.
 * Acciones por fila: editar (abre el detalle en modo edición) y desactivar o
 * reactivar según el estado. `statusBusy` bloquea todas las acciones de estado
 * mientras una está en curso; `pendingId` marca la fila afectada.
 *
 * RBAC V1: editar exige `elements:write` y desactivar o reactivar,
 * `elements:lifecycle`. Sin ninguno de los dos no hay columna de acciones.
 */
export function ElementsTable({ items, updating = false, onStatusAction, statusBusy = false, pendingId = null }) {
  const location = useLocation();
  const can = useCan();
  const canEdit = can('elements:write');
  const canLifecycle = can('elements:lifecycle');
  const columns = canEdit || canLifecycle ? [...COLUMNS, 'Acciones'] : COLUMNS;
  return (
    <div className={styles.tableWrap} aria-busy={updating}>
      {updating && <span className={styles.updating} aria-hidden="true" />}
      <table className={styles.table}>
        <thead>
          <tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id}>
              <td>
                <Link to={`/elements/${e.id}`} state={{ fromSearch: location.search }} className={styles.nameLink}>
                  {e.name}
                </Link>
                <span className={styles.id}>{e.id}</span>
              </td>
              <td><span className={styles.kind}>{kindLabel(e.kind)}</span></td>
              <td><ElementStatusBadge status={e.status} /></td>
              <td><Optional value={e.description} clamp /></td>
              <td><Optional value={e.location} /></td>
              <td className={styles.nowrap}>{formatDateTime(e.updatedAt) ?? '—'}</td>
              {(canEdit || canLifecycle) && (
              <td>
                <div className={styles.rowActions}>
                  {canEdit && (
                  <Link
                    to={`/elements/${e.id}`}
                    state={{ fromSearch: location.search, edit: true }}
                    className={`${common.button} ${common.buttonSmall}`}
                    aria-label={`Editar ${e.name}`}
                  >
                    Editar
                  </Link>
                  )}
                  {canLifecycle && (
                  <button
                    type="button"
                    className={`${common.button} ${common.buttonSmall}`}
                    onClick={() => onStatusAction(e)}
                    disabled={statusBusy}
                    aria-label={`${e.status === 'active' ? 'Desactivar' : 'Reactivar'} ${e.name}`}
                  >
                    {pendingId === e.id
                      ? (e.status === 'active' ? 'Desactivando…' : 'Reactivando…')
                      : (e.status === 'active' ? 'Desactivar' : 'Reactivar')}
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

/** Filas de carga con la misma estructura que la tabla. */
export function ElementsTableSkeleton({ rows = 6 }) {
  return (
    <div className={styles.tableWrap} role="status" aria-busy="true" aria-label="Cargando elementos">
      <table className={styles.table} aria-hidden="true">
        <thead>
          <tr>{[...COLUMNS, 'Acciones'].map((c) => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} data-testid="skeleton-row">
              <td><Skeleton width="70%" /><span style={{ display: 'block', height: 6 }} /><Skeleton width="85%" height={8} /></td>
              <td><Skeleton width={80} /></td>
              <td><Skeleton width={60} height={18} /></td>
              <td><Skeleton width="90%" /></td>
              <td><Skeleton width={70} /></td>
              <td><Skeleton width={110} /></td>
              <td><Skeleton width={130} height={20} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

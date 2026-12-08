import { useCallback, useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { Pagination } from '../../components/common/Pagination.jsx';
import { EmptyState, ErrorState, PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatNumber } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import styles from '../elements/elements.module.css';
import { hasTechnicianFilters, readTechnicianListState, toTechnicianSearchParams, updateTechnicianListState } from './technicianModel.js';
import { TechniciansFilters } from './TechniciansFilters.jsx';
import { TechniciansTable, TechniciansTableSkeleton } from './TechniciansTable.jsx';
import { useTechnicianList } from './useTechnicians.js';
import { useTechnicianStatusAction } from './useTechnicianStatusAction.jsx';

/**
 * Administración de técnicos: GET /api/technicians con búsqueda por nombre,
 * filtro de estado, orden por nombre y paginación del backend, todo en la URL.
 * Alta de técnicos y desactivar / reactivar por fila. No hay eliminación.
 */
export function TechniciansPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const status = useTechnicianStatusAction();
  const canCreate = useCan()('technicians:write');
  const state = useMemo(() => readTechnicianListState(searchParams), [searchParams]);
  const query = useTechnicianList(state);

  const update = useCallback((changes) => {
    setSearchParams((current) => toTechnicianSearchParams(updateTechnicianListState(readTechnicianListState(current), changes)));
  }, [setSearchParams]);
  const reset = useCallback(() => {
    setSearchParams((current) => toTechnicianSearchParams(updateTechnicianListState(readTechnicianListState(current), { search: null, active: null })));
  }, [setSearchParams]);

  const total = query.data?.pagination.total;

  return (
    <>
      <PageHeader
        title="Técnicos"
        description="Personas responsables de atender incidentes. Un técnico inactivo conserva sus asignaciones, pero no recibe asignaciones nuevas."
        actions={(
          <div className={styles.headerActions}>
            {query.isSuccess && (
              <p className={styles.summary}>
                <strong>{formatNumber(total)}</strong> {total === 1 ? 'técnico' : 'técnicos'}
                {hasTechnicianFilters(state) ? ' con los filtros aplicados' : ' registrados'}
              </p>
            )}
            {canCreate && (
              <Link to="/technicians/new" state={{ fromSearch: location.search }} className={`${common.button} ${common.buttonPrimary}`}>
                <Icon name="plus" size={16} />
                Registrar técnico
              </Link>
            )}
          </div>
        )}
      />
      {status.result && (
        <div className={styles.pageNotice}>
          <Notice tone={status.result.tone} title={status.result.title} details={status.result.details} assertive={status.result.assertive} onDismiss={status.clearResult}>
            {status.result.message}
          </Notice>
        </div>
      )}
      <section className={common.card} aria-label="Listado de técnicos">
        <TechniciansFilters state={state} onChange={update} onReset={reset} />
        <TechniciansListBody query={query} state={state} status={status} onPageChange={(page) => update({ page })} onReset={reset} />
      </section>
      {status.dialog}
    </>
  );
}

function TechniciansListBody({ query, state, status, onPageChange, onReset }) {
  const canCreate = useCan()('technicians:write');
  if (query.isPending) return <TechniciansTableSkeleton />;

  if (query.isError && !query.data) {
    return <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }

  const { items, pagination } = query.data;
  const updating = query.isFetching;

  if (items.length === 0) {
    let empty;
    if (pagination.total > 0) {
      empty = (
        <EmptyState
          title="Esta página no tiene resultados"
          description={`Hay ${formatNumber(pagination.total)} técnicos en ${formatNumber(pagination.totalPages)} páginas.`}
          action={<button type="button" className={common.button} onClick={() => onPageChange(1)}>Ir a la primera página</button>}
        />
      );
    } else if (hasTechnicianFilters(state)) {
      empty = (
        <EmptyState
          title="Ningún técnico coincide con los filtros"
          description="Prueba con otro nombre o quita el filtro de estado."
          action={<button type="button" className={common.button} onClick={onReset}>Limpiar filtros</button>}
        />
      );
    } else {
      empty = (
        <EmptyState
          title="Todavía no hay técnicos registrados"
          description="Registra a las personas que atenderán los incidentes para poder asignárselos."
          action={canCreate && <Link to="/technicians/new" className={`${common.button} ${common.buttonPrimary}`}>Registrar técnico</Link>}
        />
      );
    }
    return (
      <>
        {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={updating} />}
        {empty}
      </>
    );
  }

  return (
    <>
      {query.isError && <ErrorState title="No se pudo actualizar el listado" error={query.error} onRetry={() => query.refetch()} retrying={updating} />}
      <TechniciansTable
        items={items}
        updating={updating}
        onStatusAction={status.start}
        statusBusy={status.pendingId !== null}
        pendingId={status.pendingId}
      />
      <Pagination pagination={pagination} itemCount={items.length} onPageChange={onPageChange} disabled={updating} />
    </>
  );
}

import { useCallback, useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { Pagination } from '../../components/common/Pagination.jsx';
import { EmptyState, ErrorState, PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatNumber } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import { ElementsFilters } from './ElementsFilters.jsx';
import { ElementsTable, ElementsTableSkeleton } from './ElementsTable.jsx';
import { hasActiveFilters, readListState, toSearchParams, updateListState } from './listParams.js';
import { useElementList } from './useElements.js';
import { useElementStatusAction } from './useElementStatusAction.jsx';
import styles from './elements.module.css';

/**
 * Inventario de elementos: GET /api/elements con filtros, orden y paginación en
 * la URL, alta de elementos y acciones de ciclo de vida por fila.
 */
export function ElementsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const status = useElementStatusAction();
  const can = useCan();
  const state = useMemo(() => readListState(searchParams), [searchParams]);
  const query = useElementList(state);

  const update = useCallback((changes) => {
    setSearchParams((current) => toSearchParams(updateListState(readListState(current), changes)));
  }, [setSearchParams]);
  const reset = useCallback(() => {
    setSearchParams((current) => {
      const s = readListState(current);
      return toSearchParams(updateListState(s, { search: null, kind: null, status: null }));
    });
  }, [setSearchParams]);

  const total = query.data?.pagination.total;

  return (
    <>
      <PageHeader
        title="Elementos"
        description="Componentes de la infraestructura registrados en Neo4j: servidores, equipos de red, bases de datos, aplicaciones y servicios."
        actions={(
          <div className={styles.headerActions}>
            {query.isSuccess && (
              <p className={styles.summary}>
                <strong>{formatNumber(total)}</strong> {total === 1 ? 'elemento' : 'elementos'}
                {hasActiveFilters(state) ? ' con los filtros aplicados' : ' registrados'}
              </p>
            )}
            {can('elements:write') && (
              <Link to="/elements/new" state={{ fromSearch: location.search }} className={`${common.button} ${common.buttonPrimary}`}>
                <Icon name="plus" size={16} />
                Registrar elemento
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
      <section className={common.card} aria-label="Listado de elementos">
        <ElementsFilters state={state} onChange={update} onReset={reset} />
        <ElementsListBody query={query} state={state} status={status} onPageChange={(page) => update({ page })} onReset={reset} />
      </section>
      {status.dialog}
    </>
  );
}

function ElementsListBody({ query, state, status, onPageChange, onReset }) {
  const canCreate = useCan()('elements:write');
  if (query.isPending) return <ElementsTableSkeleton />;

  if (query.isError && !query.data) {
    return <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }

  const { items, pagination } = query.data;
  const updating = query.isFetching;

  if (items.length === 0) {
    let empty;
    if (pagination.total > 0) {
      // Página fuera de rango: el backend responde 200 con data vacía y el total real.
      empty = (
        <EmptyState
          title="Esta página no tiene resultados"
          description={`Hay ${formatNumber(pagination.total)} elementos en ${formatNumber(pagination.totalPages)} páginas.`}
          action={<button type="button" className={common.button} onClick={() => onPageChange(1)}>Ir a la primera página</button>}
        />
      );
    } else if (hasActiveFilters(state)) {
      empty = (
        <EmptyState
          title="Ningún elemento coincide con los filtros"
          description="Prueba con otra búsqueda o quita alguno de los filtros."
          action={<button type="button" className={common.button} onClick={onReset}>Limpiar filtros</button>}
        />
      );
    } else {
      empty = (
        <EmptyState
          title="Todavía no hay elementos registrados"
          description="Registra el primer componente de la infraestructura."
          action={canCreate && <Link to="/elements/new" className={`${common.button} ${common.buttonPrimary}`}>Registrar elemento</Link>}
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
      <ElementsTable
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

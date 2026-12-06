import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { Pagination } from '../../components/common/Pagination.jsx';
import { EmptyState, ErrorState, PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatNumber } from '../../utils/format.js';
import { ElementsFilters } from './ElementsFilters.jsx';
import { ElementsTable, ElementsTableSkeleton } from './ElementsTable.jsx';
import { hasActiveFilters, readListState, toSearchParams, updateListState } from './listParams.js';
import { useElementList } from './useElements.js';
import styles from './elements.module.css';

/** Explorador de elementos: GET /api/elements con filtros, orden y paginación en la URL. */
export function ElementsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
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
        actions={query.isSuccess && (
          <p className={styles.summary}>
            <strong>{formatNumber(total)}</strong> {total === 1 ? 'elemento' : 'elementos'}
            {hasActiveFilters(state) ? ' con los filtros aplicados' : ' registrados'}
          </p>
        )}
      />
      <section className={common.card} aria-label="Listado de elementos">
        <ElementsFilters state={state} onChange={update} onReset={reset} />
        <ElementsListBody query={query} state={state} onPageChange={(page) => update({ page })} onReset={reset} />
      </section>
    </>
  );
}

function ElementsListBody({ query, state, onPageChange, onReset }) {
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
      empty = <EmptyState title="Todavía no hay elementos registrados" description="Cuando se registren elementos en el backend aparecerán aquí." />;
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
      <ElementsTable items={items} updating={updating} />
      <Pagination pagination={pagination} itemCount={items.length} onPageChange={onPageChange} disabled={updating} />
    </>
  );
}

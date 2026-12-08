import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { Pagination } from '../../components/common/Pagination.jsx';
import { EmptyState, ErrorState, PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatNumber } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import layout from '../elements/elements.module.css';
import { useElement } from '../elements/useElements.js';
import {
  hasIncidentFilters,
  readIncidentListState,
  toIncidentSearchParams,
  updateIncidentListState,
} from './incidentModel.js';
import { IncidentsFilters } from './IncidentsFilters.jsx';
import { IncidentsTable, IncidentsTableSkeleton } from './IncidentsTable.jsx';
import { useIncidentList } from './useIncidents.js';
import styles from './incidents.module.css';

/**
 * Inventario de incidentes: GET /api/incidents con búsqueda por título,
 * filtros (estado, gravedad, elemento), orden y paginación del backend, todo
 * en la URL (enlaces compartibles, botón atrás). Sin paginación local.
 */
export function IncidentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = useMemo(() => readIncidentListState(searchParams), [searchParams]);
  const query = useIncidentList(state);
  // Aviso que deja otra pantalla al volver aquí (p. ej. tras eliminar). Se retira del historial
  // para que no reaparezca al recargar.
  const [notice, setNotice] = useState(() => location.state?.notice ?? null);
  useEffect(() => {
    if (location.state?.notice) navigate({ search: location.search }, { replace: true, state: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback((changes) => {
    setSearchParams((current) => toIncidentSearchParams(updateIncidentListState(readIncidentListState(current), changes)));
  }, [setSearchParams]);
  const reset = useCallback(() => {
    setSearchParams((current) => toIncidentSearchParams(updateIncidentListState(readIncidentListState(current), {
      search: null, status: null, severity: null, elementId: null,
    })));
  }, [setSearchParams]);

  const total = query.data?.pagination.total;
  const canCreate = useCan()('incidents:write');
  const createPath = state.elementId ? `/incidents/new?elementId=${state.elementId}` : '/incidents/new';

  return (
    <>
      <PageHeader
        title="Incidentes"
        description="Incidentes registrados sobre los elementos de la infraestructura: gravedad, ciclo de vida (abierto, en curso, resuelto, cerrado) y técnico asignado."
        actions={(
          <div className={layout.headerActions}>
            {query.isSuccess && (
              <p className={layout.summary}>
                <strong>{formatNumber(total)}</strong> {total === 1 ? 'incidente' : 'incidentes'}
                {hasIncidentFilters(state) ? ' con los filtros aplicados' : ' registrados'}
              </p>
            )}
            {canCreate && (
              <Link to={createPath} state={{ fromSearch: location.search }} className={`${common.button} ${common.buttonPrimary}`}>
                <Icon name="plus" size={16} />
                Registrar incidente
              </Link>
            )}
          </div>
        )}
      />
      {notice && (
        <div className={layout.pageNotice}>
          <Notice tone={notice.tone} title={notice.title} details={notice.details ?? []} assertive={notice.assertive} onDismiss={() => setNotice(null)}>
            {notice.message}
          </Notice>
        </div>
      )}
      <section className={common.card} aria-label="Listado de incidentes">
        <IncidentsFilters state={state} onChange={update} onReset={reset} />
        {state.elementId && <ElementFilter elementId={state.elementId} onClear={() => update({ elementId: null })} />}
        <ListBody query={query} state={state} createPath={createPath} onPageChange={(page) => update({ page })} onReset={reset} />
      </section>
    </>
  );
}

/** Filtro por elemento afectado (elementId): nombre del elemento (una consulta) y opción de quitarlo. */
function ElementFilter({ elementId, onClear }) {
  const element = useElement(elementId);
  let label;
  if (element.isSuccess) label = <strong>{element.data.name}</strong>;
  else if (element.isError && element.error.status === 404) label = <><code>{elementId}</code> (el elemento no existe)</>;
  else label = <code>{elementId}</code>;
  return (
    <div className={styles.filterChip}>
      <span>Elemento afectado: {label}</span>
      {element.isSuccess && <Link to={`/elements/${elementId}`}>Ver elemento</Link>}
      <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={onClear}>
        Quitar filtro de elemento
      </button>
    </div>
  );
}

function ListBody({ query, state, createPath, onPageChange, onReset }) {
  const canCreate = useCan()('incidents:write');
  if (query.isPending) return <IncidentsTableSkeleton />;
  if (query.isError && !query.data) {
    return <ErrorState title="No se pudieron cargar los incidentes" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }

  const { items, pagination } = query.data;
  const updating = query.isFetching;

  if (items.length === 0) {
    let empty;
    if (pagination.total > 0) {
      empty = (
        <EmptyState
          title="Esta página no tiene resultados"
          description={`Hay ${formatNumber(pagination.total)} incidentes en ${formatNumber(pagination.totalPages)} páginas.`}
          action={<button type="button" className={common.button} onClick={() => onPageChange(1)}>Ir a la primera página</button>}
        />
      );
    } else if (hasIncidentFilters(state)) {
      empty = (
        <EmptyState
          title="Ningún incidente coincide con los filtros"
          description="Prueba con otra búsqueda o quita alguno de los filtros."
          action={<button type="button" className={common.button} onClick={onReset}>Limpiar filtros</button>}
        />
      );
    } else {
      empty = (
        <EmptyState
          title="Todavía no hay incidentes registrados"
          description="Registra un incidente sobre el elemento afectado."
          action={canCreate && <Link to={createPath} className={`${common.button} ${common.buttonPrimary}`}>Registrar incidente</Link>}
        />
      );
    }
    return (
      <>
        {query.isError && <ErrorState title="No se pudo actualizar el listado" error={query.error} onRetry={() => query.refetch()} retrying={updating} />}
        {empty}
      </>
    );
  }

  return (
    <>
      {query.isError && <ErrorState title="No se pudo actualizar el listado" error={query.error} onRetry={() => query.refetch()} retrying={updating} />}
      <IncidentsTable items={items} updating={updating} />
      <Pagination pagination={pagination} itemCount={items.length} onPageChange={onPageChange} disabled={updating} />
    </>
  );
}

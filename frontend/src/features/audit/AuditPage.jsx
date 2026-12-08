import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Pagination } from '../../components/common/Pagination.jsx';
import { Badge } from '../../components/common/StatusBadge.jsx';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import form from '../../components/common/form.module.css';
import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { AUDIT_ACTIONS, AUDIT_RESOURCE_TYPES, listAuditEvents } from '../../services/api/audit.js';
import { formatDateTime, formatNumber } from '../../utils/format.js';
import styles from '../elements/elements.module.css';
import {
  actionLabel, actorLabel, AUDIT_PAGE_SIZES, filtersFromForm, hasAuditFilters, instantToLocalInput,
  outcomeLabel, readAuditListState, resourceTypeLabel, toAuditSearchParams, updateAuditListState,
} from './auditModel.js';

/** Claves propias: se eliminan de la caché al cerrar sesión o cambiar de usuario. */
export const auditKeys = Object.freeze({
  all: ['audit'],
  list: (params) => ['audit', 'list', params],
});

function useAuditEvents(params) {
  const client = useApiClient();
  return useQuery({
    queryKey: auditKeys.list(params),
    queryFn: ({ signal }) => listAuditEvents(client, params, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

/**
 * Registro de auditoría (solo admin, `audit:read`). Consulta GET
 * /api/audit-events con filtros y paginación en la URL. Solo lectura: la
 * interfaz no ofrece ninguna forma de modificar ni eliminar eventos.
 */
export function AuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = useMemo(() => readAuditListState(searchParams), [searchParams]);
  const query = useAuditEvents(state);

  const update = useCallback((changes) => {
    setSearchParams((current) => toAuditSearchParams(updateAuditListState(readAuditListState(current), changes)));
  }, [setSearchParams]);
  const reset = useCallback(() => setSearchParams(new URLSearchParams()), [setSearchParams]);

  const total = query.data?.pagination.total;

  return (
    <>
      <PageHeader
        title="Auditoría"
        description="Quién hizo qué y cuándo: operaciones de escritura confirmadas e intentos de escritura denegados. Solo lectura."
        actions={query.isSuccess && (
          <p className={styles.summary}>
            <strong>{formatNumber(total)}</strong> {total === 1 ? 'evento' : 'eventos'}
            {hasAuditFilters(state) ? ' con los filtros aplicados' : ' registrados'}
          </p>
        )}
      />
      <section className={common.card} aria-label="Registro de auditoría">
        <AuditFilters state={state} onApply={update} onReset={reset} />
        <AuditListBody query={query} state={state} onPageChange={(page) => update({ page })} onReset={reset} />
      </section>
    </>
  );
}

function formFromState(state) {
  return {
    actorId: state.actorId ?? '',
    resourceType: state.resourceType ?? '',
    resourceId: state.resourceId ?? '',
    outcome: state.outcome ?? '',
    action: state.action ?? '',
    from: instantToLocalInput(state.from),
    to: instantToLocalInput(state.to),
  };
}

function AuditFilters({ state, onApply, onReset }) {
  const [values, setValues] = useState(() => formFromState(state));
  const [errors, setErrors] = useState({});

  // La URL manda: si cambia (atrás/adelante, limpiar), el formulario la refleja.
  useEffect(() => {
    setValues(formFromState(state));
    setErrors({});
  }, [state]);

  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));

  function submit(e) {
    e.preventDefault();
    const result = filtersFromForm(values);
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onApply(result.changes);
  }

  const fieldId = useId();
  /** Campo de texto con su error FUERA de la etiqueta (no forma parte del nombre accesible). */
  const textField = (key, label, props = {}) => {
    const errorId = `${fieldId}-${key}-error`;
    return (
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${fieldId}-${key}`}>{label}</label>
        <input
          id={`${fieldId}-${key}`}
          className={styles.control}
          value={values[key]}
          onChange={set(key)}
          aria-invalid={Boolean(errors[key])}
          aria-describedby={errors[key] ? errorId : undefined}
          {...props}
        />
        {errors[key] && <span id={errorId} className={form.error} role="alert">{errors[key]}</span>}
      </div>
    );
  };

  return (
    <form className={styles.toolbar} role="search" aria-label="Filtros de auditoría" onSubmit={submit} noValidate>
      {textField('actorId', 'Usuario (id de cuenta)', { placeholder: 'UUID o system' })}
      <label className={styles.field}>
        <span className={styles.label}>Acción</span>
        <select className={styles.control} value={values.action} onChange={set('action')}>
          <option value="">Todas</option>
          {AUDIT_ACTIONS.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
        </select>
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Recurso</span>
        <select className={styles.control} value={values.resourceType} onChange={set('resourceType')}>
          <option value="">Todos</option>
          {AUDIT_RESOURCE_TYPES.map((t) => <option key={t} value={t}>{resourceTypeLabel(t)}</option>)}
        </select>
      </label>
      {textField('resourceId', 'Id del recurso', { placeholder: 'UUID' })}
      <label className={styles.field}>
        <span className={styles.label}>Resultado</span>
        <select className={styles.control} value={values.outcome} onChange={set('outcome')}>
          <option value="">Todos</option>
          <option value="success">{outcomeLabel('success')}</option>
          <option value="denied">{outcomeLabel('denied')}</option>
        </select>
      </label>
      {textField('from', 'Desde', { type: 'datetime-local' })}
      {textField('to', 'Hasta', { type: 'datetime-local' })}
      <label className={styles.field} style={{ minWidth: 110 }}>
        <span className={styles.label}>Por página</span>
        <select className={styles.control} value={state.limit} onChange={(e) => onApply({ limit: Number(e.target.value) })}>
          {(AUDIT_PAGE_SIZES.includes(state.limit) ? AUDIT_PAGE_SIZES : [...AUDIT_PAGE_SIZES, state.limit].sort((a, b) => a - b))
            .map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className={styles.toolbarActions}>
        <button type="submit" className={`${common.button} ${common.buttonPrimary}`}>
          <Icon name="search" size={14} />
          Aplicar filtros
        </button>
        {hasAuditFilters(state) && (
          <button type="button" className={`${common.button} ${common.buttonGhost}`} onClick={onReset}>
            <Icon name="close" size={14} />
            Limpiar filtros
          </button>
        )}
      </div>
    </form>
  );
}

function AuditListBody({ query, state, onPageChange, onReset }) {
  if (query.isPending) {
    return (
      <div className={styles.tableWrap} aria-busy="true" aria-label="Cargando eventos">
        {[0, 1, 2, 3].map((i) => <p key={i}><Skeleton height={14} /></p>)}
      </div>
    );
  }
  if (query.isError && !query.data) {
    return <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }

  const { items, pagination } = query.data;
  const updating = query.isFetching;

  if (items.length === 0) {
    if (pagination.total > 0) {
      return (
        <EmptyState
          title="Esta página no tiene resultados"
          description={`Hay ${formatNumber(pagination.total)} eventos en ${formatNumber(pagination.totalPages)} páginas.`}
          action={<button type="button" className={common.button} onClick={() => onPageChange(1)}>Ir a la primera página</button>}
        />
      );
    }
    return hasAuditFilters(state)
      ? <EmptyState title="Ningún evento coincide con los filtros" description="Amplíe el intervalo de fechas o quite algún filtro." action={<button type="button" className={common.button} onClick={onReset}>Limpiar filtros</button>} />
      : <EmptyState title="Todavía no hay eventos de auditoría" description="Las operaciones de escritura y los intentos denegados aparecerán aquí." />;
  }

  return (
    <>
      {query.isError && <ErrorState title="No se pudo actualizar el registro" error={query.error} onRetry={() => query.refetch()} retrying={updating} />}
      <div className={styles.tableWrap} aria-busy={updating}>
        <table className={styles.table}>
          <caption className="visually-hidden">Eventos de auditoría, más recientes primero</caption>
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Usuario</th>
              <th scope="col">Acción</th>
              <th scope="col">Recurso</th>
              <th scope="col">Id del recurso</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td><time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt) ?? e.occurredAt}</time></td>
                <td title={e.actor.id}>{actorLabel(e.actor)}</td>
                <td>{actionLabel(e.action)}</td>
                <td>{resourceTypeLabel(e.resourceType)}</td>
                <td>{e.resourceId ? <code>{e.resourceId}</code> : <span className={styles.muted}>—</span>}</td>
                <td><Badge tone={e.outcome === 'denied' ? 'danger' : 'success'}>{outcomeLabel(e.outcome)}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination pagination={pagination} itemCount={items.length} onPageChange={onPageChange} disabled={updating} />
    </>
  );
}

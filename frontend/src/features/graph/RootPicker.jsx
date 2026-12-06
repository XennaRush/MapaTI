import { useEffect, useId, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { kindLabel } from '../../utils/format.js';
import { useElementList } from '../elements/useElements.js';
import styles from './graph.module.css';

export const ROOT_PICKER_PAGE_SIZE = 20;
export const ROOT_PICKER_DEBOUNCE_MS = 300;

/**
 * Selección del elemento raíz del mapa con GET /api/elements:
 * `search` (máx. 100 caracteres), `page`, `limit` (20, máx. del backend 100),
 * `sortBy=name`, `sortOrder=asc`. SIN filtro de estado: se puede explorar
 * desde un elemento activo o inactivo. No descarga el inventario completo.
 * Cada resultado muestra nombre, tipo, estado e identificador (los nombres
 * pueden repetirse).
 */
export function RootPicker({ onPick }) {
  const inputId = useId();
  const titleId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, ROOT_PICKER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, search]);

  const query = useElementList({
    page,
    limit: ROOT_PICKER_PAGE_SIZE,
    search: search || undefined,
    sortBy: 'name',
    sortOrder: 'asc',
  });
  const items = query.data?.items ?? [];
  const pagination = query.data?.pagination;
  const searching = query.isFetching || text.trim() !== search;

  return (
    <section className={`${common.card} ${styles.picker}`} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.pickerTitle}>Elige el elemento raíz</h2>
      <p className={styles.muted}>
        El mapa empieza solo con ese elemento. Después podrás explorar sus relaciones y las de sus vecinos, una a una.
      </p>
      <label htmlFor={inputId} className={styles.pickerLabel}>Buscar elemento</label>
      <div className={styles.pickerSearch}>
        <Icon name="search" size={16} className={styles.pickerSearchIcon} />
        <input
          id={inputId}
          type="search"
          className={styles.pickerInput}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder="Nombre del elemento"
          autoComplete="off"
        />
      </div>

      <div aria-busy={searching}>
        {query.isPending && <p role="status" className={styles.muted}>Buscando elementos…</p>}
        {query.isError && (
          <div role="alert" className={styles.pickerError}>
            <p><strong>No se pudieron cargar los elementos.</strong> {query.error?.message}</p>
            <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => query.refetch()} disabled={query.isFetching}>
              {query.isFetching ? 'Reintentando…' : 'Reintentar'}
            </button>
          </div>
        )}
        {query.isSuccess && (
          <>
            <p role="status" className="visually-hidden">
              {searching ? 'Buscando elementos…' : `${pagination.total} ${pagination.total === 1 ? 'elemento encontrado' : 'elementos encontrados'}.`}
            </p>
            {items.length === 0 ? (
              <p className={styles.muted}>
                {search ? `No hay elementos que coincidan con «${search}».` : 'No hay elementos en el inventario.'}
              </p>
            ) : (
              <ul className={styles.pickerList}>
                {items.map((element) => (
                  <li key={element.id} className={styles.pickerItem}>
                    <div className={styles.pickerItemMain}>
                      <span className={styles.nodeName}>{element.name}</span>
                      <span className={styles.nodeMeta}>
                        {kindLabel(element.kind)}
                        <ElementStatusBadge status={element.status} />
                        <code className={styles.uuid}>{element.id}</code>
                      </span>
                    </div>
                    <button
                      type="button"
                      className={`${common.button} ${common.buttonSmall}`}
                      onClick={() => onPick(element)}
                      aria-label={`Explorar desde «${element.name}» (${element.id})`}
                    >
                      Explorar desde aquí
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {pagination.totalPages > 1 && (
              <div className={styles.pickerPager}>
                <button
                  type="button"
                  className={`${common.button} ${common.buttonSmall}`}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={!pagination.hasPreviousPage || query.isFetching}
                >
                  Anteriores
                </button>
                <span>Página {pagination.page} de {pagination.totalPages}</span>
                <button
                  type="button"
                  className={`${common.button} ${common.buttonSmall}`}
                  onClick={() => setPage((p) => p + 1)}
                  disabled={!pagination.hasNextPage || query.isFetching}
                >
                  Siguientes
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

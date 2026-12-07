import { useEffect, useId, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { ELEMENT_KINDS, ELEMENT_STATUSES, SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { kindLabel, statusLabel } from '../../utils/format.js';
import { useElementList } from './useElements.js';
import styles from './elementSearchPicker.module.css';

export const PICKER_PAGE_SIZE = 20;
export const PICKER_DEBOUNCE_MS = 300;

/**
 * Selector de un elemento con GET /api/elements: `search` por nombre (máx.
 * 100 caracteres, con espera de 300 ms al escribir), `page`, `limit` (20),
 * `sortBy=name`, `sortOrder=asc` y, con `withFilters`, `kind` y `status`.
 * No descarga el inventario completo. Cada resultado muestra nombre, tipo,
 * estado e identificador (los nombres pueden repetirse).
 *
 * Lo usan el explorador gráfico (elemento raíz) y el análisis de impacto
 * (elemento que falla). Elegir un elemento no hace ninguna otra petición.
 *
 * @param {object} props
 * @param {string} props.title Encabezado (h2).
 * @param {string} props.description
 * @param {string} props.actionLabel Texto visible del botón de cada resultado.
 * @param {(element: object) => string} props.actionName Nombre accesible del botón.
 * @param {(element: object) => void} props.onPick
 * @param {boolean} [props.withFilters] Filtros de tipo y estado.
 */
export function ElementSearchPicker({ title, description, actionLabel, actionName, onPick, withFilters = false }) {
  const inputId = useId();
  const kindId = useId();
  const statusId = useId();
  const titleId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, PICKER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, search]);

  const query = useElementList({
    page,
    limit: PICKER_PAGE_SIZE,
    search: search || undefined,
    kind: kind || undefined,
    status: status || undefined,
    sortBy: 'name',
    sortOrder: 'asc',
  });
  const items = query.data?.items ?? [];
  const pagination = query.data?.pagination;
  const searching = query.isFetching || text.trim() !== search;
  const filtered = Boolean(search || kind || status);

  return (
    <section className={`${common.card} ${styles.picker}`} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.pickerTitle}>{title}</h2>
      <p className={styles.muted}>{description}</p>
      <div className={styles.pickerControls}>
        <div className={styles.pickerField}>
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
        </div>
        {withFilters && (
          <>
            <div className={styles.pickerField}>
              <label htmlFor={kindId} className={styles.pickerLabel}>Tipo</label>
              <select id={kindId} className={styles.pickerSelect} value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}>
                <option value="">Todos los tipos</option>
                {ELEMENT_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
              </select>
            </div>
            <div className={styles.pickerField}>
              <label htmlFor={statusId} className={styles.pickerLabel}>Estado</label>
              <select id={statusId} className={styles.pickerSelect} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                <option value="">Todos los estados</option>
                {ELEMENT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </div>
          </>
        )}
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
                {search ? `No hay elementos que coincidan con «${search}».` : filtered ? 'No hay elementos con esos filtros.' : 'No hay elementos en el inventario.'}
              </p>
            ) : (
              <ul className={styles.pickerList}>
                {items.map((element) => (
                  <li key={element.id} className={styles.pickerItem}>
                    <div className={styles.pickerItemMain}>
                      <span className={styles.itemName}>{element.name}</span>
                      <span className={styles.itemMeta}>
                        {kindLabel(element.kind)}
                        <ElementStatusBadge status={element.status} />
                        <code className={styles.uuid}>{element.id}</code>
                      </span>
                    </div>
                    <button
                      type="button"
                      className={`${common.button} ${common.buttonSmall}`}
                      onClick={() => onPick(element)}
                      aria-label={actionName(element)}
                    >
                      {actionLabel}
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

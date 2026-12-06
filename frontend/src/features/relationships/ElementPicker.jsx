import { useEffect, useId, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { kindLabel } from '../../utils/format.js';
import { useElementList } from '../elements/useElements.js';
import styles from './relationships.module.css';

export const PICKER_PAGE_SIZE = 10;
export const PICKER_DEBOUNCE_MS = 300;

/**
 * Selector de un Element existente para crear una relación.
 *
 * - Busca con GET /api/elements y solo los parámetros que admite: `search`
 *   (coincidencia parcial sobre el nombre), `status=active` (solo un elemento
 *   activo admite relaciones nuevas, modelo 6.6), `sortBy=name`, paginación
 *   de PICKER_PAGE_SIZE. No descarga el inventario completo.
 * - Excluye el elemento actual (`excludeId`, autorrelación) y marca como no
 *   seleccionables los ya relacionados (`relatedIds`), sin ocultarlos.
 * - Grupo de botones de opción nativos: navegación con flechas, nombre
 *   accesible por candidato y número de resultados anunciado.
 *
 * El backend vuelve a comprobarlo todo al crear: estado, duplicados y ciclos.
 */
export function ElementPicker({ excludeId, relatedIds, relatedLabel, value, onChange, disabled = false, label }) {
  const inputId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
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
    status: 'active',
    search: search || undefined,
    sortBy: 'name',
    sortOrder: 'asc',
  });

  const candidates = (query.data?.items ?? []).filter((e) => e.id !== excludeId && e.status === 'active');
  const pagination = query.data?.pagination;
  const searching = query.isFetching || text.trim() !== search;

  return (
    <div className={styles.picker}>
      <label htmlFor={inputId} className={styles.pickerLabel}>{label}</label>
      <div className={styles.pickerSearch}>
        <Icon name="search" size={16} className={styles.pickerSearchIcon} />
        <input
          id={inputId}
          type="search"
          className={styles.pickerInput}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder="Buscar por nombre"
          aria-describedby={hintId}
          disabled={disabled}
          autoComplete="off"
        />
      </div>
      <p id={hintId} className={styles.pickerHint}>Solo se muestran elementos activos. El elemento actual no aparece.</p>

      <div className={styles.pickerResults} aria-busy={searching}>
        {query.isPending && <p role="status" className={styles.pickerState}>Buscando elementos…</p>}
        {query.isError && (
          <div role="alert" className={styles.pickerState}>
            <p>No se pudieron cargar los elementos. {query.error?.message}</p>
            <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => query.refetch()} disabled={query.isFetching}>
              {query.isFetching ? 'Reintentando…' : 'Reintentar'}
            </button>
          </div>
        )}
        {query.isSuccess && (
          <>
            <p role="status" className="visually-hidden">
              {searching ? 'Buscando elementos…' : `${candidates.length} ${candidates.length === 1 ? 'elemento encontrado' : 'elementos encontrados'}.`}
            </p>
            {candidates.length === 0 ? (
              <p className={styles.pickerState}>
                {search ? `No hay otros elementos activos que coincidan con «${search}».` : 'No hay otros elementos activos.'}
              </p>
            ) : (
              <fieldset className={styles.pickerList} disabled={disabled}>
                <legend className="visually-hidden">Elementos disponibles</legend>
                {candidates.map((candidate) => {
                  const related = relatedIds.has(candidate.id);
                  return (
                    <label key={candidate.id} className={`${styles.pickerOption} ${related ? styles.pickerOptionRelated : ''}`}>
                      <input
                        type="radio"
                        name={`${inputId}-candidate`}
                        value={candidate.id}
                        checked={value?.id === candidate.id}
                        disabled={related}
                        onChange={() => onChange(candidate)}
                      />
                      <span className={styles.pickerOptionName}>{candidate.name}</span>
                      <span className={styles.pickerOptionMeta}>
                        {kindLabel(candidate.kind)}
                        <ElementStatusBadge status={candidate.status} />
                        {related && <span className={styles.pickerRelated}>{relatedLabel}</span>}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            )}
            {pagination && pagination.totalPages > 1 && (
              <div className={styles.pickerPager}>
                <button
                  type="button"
                  className={`${common.button} ${common.buttonSmall}`}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={disabled || !pagination.hasPreviousPage || query.isFetching}
                >
                  Anteriores
                </button>
                <span>Página {pagination.page} de {pagination.totalPages}</span>
                <button
                  type="button"
                  className={`${common.button} ${common.buttonSmall}`}
                  onClick={() => setPage((p) => p + 1)}
                  disabled={disabled || !pagination.hasNextPage || query.isFetching}
                >
                  Siguientes
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

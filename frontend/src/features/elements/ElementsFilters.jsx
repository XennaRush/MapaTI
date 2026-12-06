import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import common from '../../components/common/common.module.css';
import { ELEMENT_KINDS, ELEMENT_SORT_FIELDS, ELEMENT_STATUSES, SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { KIND_LABELS, STATUS_LABELS } from '../../utils/format.js';
import { hasActiveFilters, normalizeSearch, PAGE_SIZES } from './listParams.js';
import styles from './elements.module.css';

/** Espera tras la última pulsación antes de consultar. */
export const SEARCH_DEBOUNCE_MS = 350;

const SORT_LABELS = {
  name: 'Nombre',
  kind: 'Tipo',
  status: 'Estado',
  createdAt: 'Fecha de alta',
  updatedAt: 'Última modificación',
};

/**
 * Filtros de GET /api/elements. Solo ofrece valores que el backend admite:
 * catálogos cerrados en <select> y búsqueda limitada a 100 caracteres.
 */
export function ElementsFilters({ state, onChange, onReset }) {
  const [searchText, setSearchText] = useState(state.search ?? '');
  const lastCommitted = useRef(state.search ?? null);

  // Si la URL cambia desde fuera (limpiar filtros, botón atrás), se refleja en el campo.
  useEffect(() => {
    if ((state.search ?? null) !== lastCommitted.current) {
      lastCommitted.current = state.search ?? null;
      setSearchText(state.search ?? '');
    }
  }, [state.search]);

  useEffect(() => {
    const normalized = normalizeSearch(searchText);
    if (normalized === lastCommitted.current) return undefined;
    const timer = setTimeout(() => {
      lastCommitted.current = normalized;
      onChange({ search: normalized });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText, onChange]);

  return (
    <div className={styles.toolbar} role="search">
      <label className={`${styles.field} ${styles.fieldSearch}`}>
        <span className={styles.label}>Buscar por nombre</span>
        <span className={styles.searchWrap}>
          <Icon name="search" size={16} className={styles.searchIcon} />
          <input
            type="search"
            className={`${styles.control} ${styles.searchInput}`}
            value={searchText}
            maxLength={SEARCH_MAX_LENGTH}
            placeholder="Ej.: SRV-WEB"
            onChange={(e) => setSearchText(e.target.value)}
          />
        </span>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Tipo</span>
        <select className={styles.control} value={state.kind ?? ''} onChange={(e) => onChange({ kind: e.target.value || null })}>
          <option value="">Todos</option>
          {ELEMENT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Estado</span>
        <select className={styles.control} value={state.status ?? ''} onChange={(e) => onChange({ status: e.target.value || null })}>
          <option value="">Todos</option>
          {ELEMENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </select>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Ordenar por</span>
        <select className={styles.control} value={state.sortBy} onChange={(e) => onChange({ sortBy: e.target.value })}>
          {ELEMENT_SORT_FIELDS.map((f) => <option key={f} value={f}>{SORT_LABELS[f]}</option>)}
        </select>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Sentido</span>
        <select className={styles.control} value={state.sortOrder} onChange={(e) => onChange({ sortOrder: e.target.value })}>
          <option value="asc">Ascendente</option>
          <option value="desc">Descendente</option>
        </select>
      </label>

      <label className={styles.field} style={{ minWidth: 110 }}>
        <span className={styles.label}>Por página</span>
        <select className={styles.control} value={state.limit} onChange={(e) => onChange({ limit: Number(e.target.value) })}>
          {(PAGE_SIZES.includes(state.limit) ? PAGE_SIZES : [...PAGE_SIZES, state.limit].sort((a, b) => a - b))
            .map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>

      {hasActiveFilters(state) && (
        <div className={styles.toolbarActions}>
          <button type="button" className={`${common.button} ${common.buttonGhost}`} onClick={onReset}>
            <Icon name="close" size={14} />
            Limpiar filtros
          </button>
        </div>
      )}
    </div>
  );
}

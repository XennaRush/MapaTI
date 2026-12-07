import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import common from '../../components/common/common.module.css';
import { TECHNICIAN_SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { normalizeSearch } from '../elements/listParams.js';
import styles from '../elements/elements.module.css';
import { hasTechnicianFilters, TECHNICIAN_PAGE_SIZES } from './technicianModel.js';

/** Espera tras la última pulsación antes de consultar. */
export const SEARCH_DEBOUNCE_MS = 350;

/**
 * Filtros de GET /api/technicians, solo con lo que admite el backend:
 * búsqueda por NOMBRE (nunca por email), estado (active), sentido del orden
 * por nombre y tamaño de página.
 */
export function TechniciansFilters({ state, onChange, onReset }) {
  const [searchText, setSearchText] = useState(state.search ?? '');
  const lastCommitted = useRef(state.search ?? null);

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

  const activeValue = typeof state.active === 'boolean' ? String(state.active) : '';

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
            maxLength={TECHNICIAN_SEARCH_MAX_LENGTH}
            placeholder="Ej.: Ana"
            onChange={(e) => setSearchText(e.target.value)}
          />
        </span>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Estado</span>
        <select
          className={styles.control}
          value={activeValue}
          onChange={(e) => onChange({ active: e.target.value === '' ? null : e.target.value === 'true' })}
        >
          <option value="">Todos</option>
          <option value="true">Activos</option>
          <option value="false">Inactivos</option>
        </select>
      </label>

      <label className={styles.field}>
        <span className={styles.label}>Orden por nombre</span>
        <select className={styles.control} value={state.sortOrder} onChange={(e) => onChange({ sortOrder: e.target.value })}>
          <option value="asc">A → Z</option>
          <option value="desc">Z → A</option>
        </select>
      </label>

      <label className={styles.field} style={{ minWidth: 110 }}>
        <span className={styles.label}>Por página</span>
        <select className={styles.control} value={state.limit} onChange={(e) => onChange({ limit: Number(e.target.value) })}>
          {(TECHNICIAN_PAGE_SIZES.includes(state.limit) ? TECHNICIAN_PAGE_SIZES : [...TECHNICIAN_PAGE_SIZES, state.limit].sort((a, b) => a - b))
            .map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>

      {hasTechnicianFilters(state) && (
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

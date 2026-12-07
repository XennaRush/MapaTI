import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/common/Icon.jsx';
import common from '../../components/common/common.module.css';
import { INCIDENT_SEARCH_MAX_LENGTH, INCIDENT_SEVERITIES, INCIDENT_SORT_FIELDS, INCIDENT_STATUSES } from '../../services/api/contracts.js';
import { normalizeSearch } from '../elements/listParams.js';
import { SEARCH_DEBOUNCE_MS } from '../elements/ElementsFilters.jsx';
import layout from '../elements/elements.module.css';
import { hasIncidentFilters, INCIDENT_PAGE_SIZES, INCIDENT_STATUS_LABELS, SEVERITY_LABELS } from './incidentModel.js';

const SORT_LABELS = {
  reportedAt: 'Fecha de reporte',
  updatedAt: 'Última actualización',
  title: 'Título',
  severity: 'Gravedad',
  status: 'Estado',
};

/**
 * Filtros de GET /api/incidents: búsqueda por título (máx. 100 caracteres),
 * estado, gravedad, orden y tamaño de página. Solo valores que el backend
 * admite. El filtro por elemento (elementId) se muestra aparte.
 */
export function IncidentsFilters({ state, onChange, onReset }) {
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

  return (
    <div className={layout.toolbar} role="search">
      <label className={`${layout.field} ${layout.fieldSearch}`}>
        <span className={layout.label}>Buscar por título</span>
        <span className={layout.searchWrap}>
          <Icon name="search" size={16} className={layout.searchIcon} />
          <input
            type="search"
            className={`${layout.control} ${layout.searchInput}`}
            value={searchText}
            maxLength={INCIDENT_SEARCH_MAX_LENGTH}
            placeholder="Ej.: caída del almacenamiento"
            onChange={(e) => setSearchText(e.target.value)}
          />
        </span>
      </label>

      <label className={layout.field}>
        <span className={layout.label}>Estado</span>
        <select className={layout.control} value={state.status ?? ''} onChange={(e) => onChange({ status: e.target.value || null })}>
          <option value="">Todos</option>
          {INCIDENT_STATUSES.map((s) => <option key={s} value={s}>{INCIDENT_STATUS_LABELS[s]}</option>)}
        </select>
      </label>

      <label className={layout.field}>
        <span className={layout.label}>Gravedad</span>
        <select className={layout.control} value={state.severity ?? ''} onChange={(e) => onChange({ severity: e.target.value || null })}>
          <option value="">Todas</option>
          {INCIDENT_SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}
        </select>
      </label>

      <label className={layout.field}>
        <span className={layout.label}>Ordenar por</span>
        <select className={layout.control} value={state.sortBy} onChange={(e) => onChange({ sortBy: e.target.value })}>
          {INCIDENT_SORT_FIELDS.map((f) => <option key={f} value={f}>{SORT_LABELS[f]}</option>)}
        </select>
      </label>

      <label className={layout.field}>
        <span className={layout.label}>Sentido</span>
        <select className={layout.control} value={state.sortOrder} onChange={(e) => onChange({ sortOrder: e.target.value })}>
          <option value="asc">Ascendente</option>
          <option value="desc">Descendente</option>
        </select>
      </label>

      <label className={layout.field} style={{ minWidth: 110 }}>
        <span className={layout.label}>Por página</span>
        <select className={layout.control} value={state.limit} onChange={(e) => onChange({ limit: Number(e.target.value) })}>
          {(INCIDENT_PAGE_SIZES.includes(state.limit) ? INCIDENT_PAGE_SIZES : [...INCIDENT_PAGE_SIZES, state.limit].sort((a, b) => a - b))
            .map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>

      {hasIncidentFilters(state) && (
        <div className={layout.toolbarActions}>
          <button type="button" className={`${common.button} ${common.buttonGhost}`} onClick={onReset}>
            <Icon name="close" size={14} />
            Limpiar filtros
          </button>
        </div>
      )}
    </div>
  );
}

import { formatNumber } from '../../utils/format.js';
import { Icon } from './Icon.jsx';
import styles from './common.module.css';

/**
 * Paginación por desplazamiento a partir del objeto `pagination` del backend
 * ({ page, limit, total, totalPages, hasNextPage, hasPreviousPage }).
 * Solo ofrece las páginas que el backend indica que existen.
 */
export function Pagination({ pagination, itemCount, onPageChange, disabled = false }) {
  const { page, limit, total, totalPages, hasNextPage, hasPreviousPage } = pagination;
  const first = itemCount > 0 ? (page - 1) * limit + 1 : 0;
  const last = itemCount > 0 ? first + itemCount - 1 : 0;

  return (
    <nav className={styles.pagination} aria-label="Paginación">
      <p aria-live="polite">
        {itemCount > 0
          ? `Mostrando ${formatNumber(first)}–${formatNumber(last)} de ${formatNumber(total)}`
          : `${formatNumber(total)} en total`}
      </p>
      <div className={styles.paginationControls}>
        <button
          type="button"
          className={styles.button}
          onClick={() => onPageChange(page - 1)}
          disabled={disabled || !hasPreviousPage}
          aria-label="Página anterior"
        >
          <Icon name="chevronLeft" size={16} />
        </button>
        <span className={styles.pageIndicator}>
          Página {formatNumber(page)} de {formatNumber(Math.max(totalPages, 1))}
        </span>
        <button
          type="button"
          className={styles.button}
          onClick={() => onPageChange(page + 1)}
          disabled={disabled || !hasNextPage}
          aria-label="Página siguiente"
        >
          <Icon name="chevronRight" size={16} />
        </button>
      </div>
    </nav>
  );
}

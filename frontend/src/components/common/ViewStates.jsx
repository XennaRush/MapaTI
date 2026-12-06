import { Icon } from './Icon.jsx';
import styles from './common.module.css';

/** Error de carga con su mensaje público y una acción para reintentar. */
export function ErrorState({ title = 'No se pudieron cargar los datos', error, onRetry, retrying = false }) {
  return (
    <div className={styles.stateBox} role="alert">
      <span className={`${styles.stateIcon} ${styles.stateIconDanger}`}><Icon name="alert" size={22} /></span>
      <p className={styles.stateTitle}>{title}</p>
      <p>{error?.message ?? 'Se produjo un error inesperado.'}</p>
      {onRetry && (
        <div className={styles.stateActions}>
          <button type="button" className={styles.button} onClick={onRetry} disabled={retrying}>
            <Icon name="refresh" size={16} />
            {retrying ? 'Reintentando…' : 'Reintentar'}
          </button>
        </div>
      )}
    </div>
  );
}

/** Estado vacío: no hay datos (no es un error). */
export function EmptyState({ title, description, action }) {
  return (
    <div className={styles.stateBox}>
      <span className={styles.stateIcon}><Icon name="inbox" size={22} /></span>
      <p className={styles.stateTitle}>{title}</p>
      {description && <p>{description}</p>}
      {action && <div className={styles.stateActions}>{action}</div>}
    </div>
  );
}

/** Bloque de carga. */
export function Skeleton({ width = '100%', height = 12 }) {
  return <span className={styles.skeleton} style={{ width, height }} aria-hidden="true" />;
}

/** Encabezado de página. */
export function PageHeader({ title, description, actions }) {
  return (
    <header className={styles.pageHeader}>
      <div>
        <h1 className={styles.pageTitle}>{title}</h1>
        {description && <p className={styles.pageDescription}>{description}</p>}
      </div>
      {actions}
    </header>
  );
}

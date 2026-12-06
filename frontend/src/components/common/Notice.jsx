import { Icon } from './Icon.jsx';
import styles from './common.module.css';

const TONES = {
  success: styles.noticeSuccess,
  warning: styles.noticeWarning,
  danger: styles.noticeDanger,
  info: styles.noticeInfo,
};

/**
 * Aviso en línea con el resultado de una operación. Los errores se anuncian
 * como alerta; el resto, como estado, salvo que `assertive` pida una alerta
 * (p. ej. un resultado incierto que el usuario debe revisar). `details`
 * muestra textos adicionales (p. ej. las advertencias devueltas por el backend).
 */
export function Notice({ tone = 'info', title, children, details = [], onDismiss, assertive = false }) {
  return (
    <div className={`${styles.notice} ${TONES[tone] ?? TONES.info}`} role={tone === 'danger' || assertive ? 'alert' : 'status'}>
      <div className={styles.noticeContent}>
        {title && <p className={styles.noticeTitle}>{title}</p>}
        {children && <p>{children}</p>}
        {details.length > 0 && (
          <ul className={styles.noticeDetails}>
            {details.map((d) => <li key={d}>{d}</li>)}
          </ul>
        )}
      </div>
      {onDismiss && (
        <button type="button" className={styles.noticeDismiss} onClick={onDismiss} aria-label="Cerrar aviso">
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}

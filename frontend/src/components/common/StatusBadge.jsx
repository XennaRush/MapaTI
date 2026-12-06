import { statusLabel } from '../../utils/format.js';
import styles from './common.module.css';

const TONES = {
  success: styles.badgeSuccess,
  neutral: styles.badgeNeutral,
  danger: styles.badgeDanger,
  warning: styles.badgeWarning,
  info: styles.badgeInfo,
};

/** Insignia genérica con tono semántico. */
export function Badge({ tone = 'neutral', children }) {
  return <span className={`${styles.badge} ${TONES[tone] ?? TONES.neutral}`}>{children}</span>;
}

/** Estado administrativo de un Element: active → verde, inactive → gris. */
export function ElementStatusBadge({ status }) {
  return <Badge tone={status === 'active' ? 'success' : 'neutral'}>{statusLabel(status)}</Badge>;
}

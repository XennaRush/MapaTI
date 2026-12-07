import { Badge } from '../../components/common/StatusBadge.jsx';
import { INCIDENT_STATUSES } from '../../services/api/contracts.js';
import { incidentStatusLabel, lifecycleIndex, severityLabel, severityLevel } from './incidentModel.js';
import styles from './incidents.module.css';

const SEVERITY_CLASSES = {
  low: styles.severityLow,
  medium: styles.severityMedium,
  high: styles.severityHigh,
  critical: styles.severityCritical,
};

/**
 * Gravedad del incidente: etiqueta rectangular con su nivel en barras (1–4)
 * y el texto. No depende del color, y su forma no se confunde con la del estado.
 * `withLabel` antepone «Gravedad» como texto accesible donde no hay encabezado de columna.
 */
export function SeverityBadge({ severity, withLabel = false }) {
  const level = severityLevel(severity);
  return (
    <span className={`${styles.severity} ${SEVERITY_CLASSES[severity] ?? ''}`}>
      <span className={styles.severityBars} aria-hidden="true">
        {[1, 2, 3, 4].map((n) => <span key={n} className={n <= level ? styles.barOn : undefined} />)}
      </span>
      {withLabel && <span className="visually-hidden">Gravedad: </span>}
      {severityLabel(severity)}
    </span>
  );
}

const STATUS_TONES = { open: 'info', in_progress: 'warning', resolved: 'success', closed: 'neutral' };

/** Estado del ciclo de vida: insignia redondeada con el texto del estado. */
export function IncidentStatusBadge({ status, withLabel = false }) {
  return (
    <Badge tone={STATUS_TONES[status] ?? 'neutral'}>
      {withLabel && <span className="visually-hidden">Estado: </span>}
      {incidentStatusLabel(status)}
    </Badge>
  );
}

/**
 * Ciclo de vida open → in_progress → resolved → closed como lista ordenada:
 * los pasos anteriores se marcan como completados y el actual con
 * aria-current="step". No muestra fechas de transición: el backend no las guarda.
 */
export function LifecycleSteps({ status }) {
  const current = lifecycleIndex(status);
  return (
    <ol className={styles.lifecycle} aria-label="Ciclo de vida del incidente">
      {INCIDENT_STATUSES.map((s, i) => {
        const done = current > i;
        const isCurrent = current === i;
        return (
          <li
            key={s}
            className={`${styles.step} ${done ? styles.stepDone : ''} ${isCurrent ? styles.stepCurrent : ''}`}
            aria-current={isCurrent ? 'step' : undefined}
          >
            {incidentStatusLabel(s)}
            {done && <span className="visually-hidden"> (completado)</span>}
            {isCurrent && <span className="visually-hidden"> (estado actual)</span>}
          </li>
        );
      })}
    </ol>
  );
}

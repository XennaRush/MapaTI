/** Etiquetas en español de los valores del modelo. El valor enviado a la API no cambia. */
export const KIND_LABELS = Object.freeze({
  server: 'Servidor',
  router: 'Router',
  switch: 'Switch',
  computer: 'Equipo',
  database: 'Base de datos',
  application: 'Aplicación',
  service: 'Servicio',
  firewall: 'Firewall',
  access_point: 'Punto de acceso',
  storage: 'Almacenamiento',
  other: 'Otro',
});

export const STATUS_LABELS = Object.freeze({
  active: 'Activo',
  inactive: 'Inactivo',
});

export const kindLabel = (kind) => KIND_LABELS[kind] ?? kind;
export const statusLabel = (status) => STATUS_LABELS[status] ?? status;

/*
 * Incidentes: gravedad y estado. Aquí, y no en features/incidents, porque los
 * usa también el panel (fragmento inicial) sin descargar el módulo diferido
 * de Incidentes. incidentModel.js los reexporta.
 */
export const SEVERITY_LABELS = Object.freeze({ low: 'Baja', medium: 'Media', high: 'Alta', critical: 'Crítica' });
export const INCIDENT_STATUS_LABELS = Object.freeze({ open: 'Abierto', in_progress: 'En curso', resolved: 'Resuelto', closed: 'Cerrado' });
/** Tono de la insignia de estado (Badge) de cada estado del ciclo de vida. */
export const INCIDENT_STATUS_TONES = Object.freeze({ open: 'info', in_progress: 'warning', resolved: 'success', closed: 'neutral' });

export const severityLabel = (severity) => SEVERITY_LABELS[severity] ?? severity;
export const incidentStatusLabel = (status) => INCIDENT_STATUS_LABELS[status] ?? status;

const dateTimeFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('es');

/**
 * Fecha ISO 8601 del backend (hasta nueve decimales) en formato local legible.
 * Date solo admite milisegundos: se recortan los decimales sobrantes (la
 * precisión efectiva en Neo4j es de milisegundos, ver api-elementos.md).
 * Devuelve null si el valor no es una fecha válida.
 */
export function formatDateTime(iso) {
  if (typeof iso !== 'string') return null;
  const normalized = iso.replace(/(\.\d{3})\d+/, '$1');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : dateTimeFormat.format(date);
}

export const formatNumber = (value) => numberFormat.format(value);

/** Duración en segundos como texto breve: «3 d 4 h», «2 h 5 min», «45 s». */
export function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  const s = Math.floor(totalSeconds);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${s} s`;
}

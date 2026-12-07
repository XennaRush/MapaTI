/**
 * Punto de entrada del módulo de incidentes para la carga diferida.
 *
 * routes.jsx lo importa de forma dinámica desde las tres rutas
 * (/incidents, /incidents/new, /incidents/:id): las tres comparten un único
 * fragmento (IncidentsRoutes-*.js) con las páginas, sus componentes, hooks,
 * modelo y las funciones de API de incidentes y técnicos. Se descarga la
 * primera vez que se abre cualquiera de ellas y queda cargado para las demás.
 *
 * Nada fuera de este módulo debe importar features/incidents/ de forma
 * estática, o su código volvería al fragmento inicial.
 */
export { IncidentCreatePage } from './IncidentCreatePage.jsx';
export { IncidentDetailPage } from './IncidentDetailPage.jsx';
export { IncidentsPage } from './IncidentsPage.jsx';

/**
 * Punto de entrada del módulo de administración de técnicos para la carga
 * diferida. routes.jsx lo importa de forma dinámica desde /technicians,
 * /technicians/new y /technicians/:id: un único fragmento (TechniciansRoutes-*.js).
 *
 * Nada fuera de este módulo debe importar las páginas de forma estática. Las
 * consultas compartidas con Incidentes (useTechnicians.js y la API) no son
 * de este fragmento: Vite las separa en uno común a ambos módulos diferidos.
 */
export { TechnicianCreatePage } from './TechnicianCreatePage.jsx';
export { TechnicianDetailPage } from './TechnicianDetailPage.jsx';
export { TechniciansPage } from './TechniciansPage.jsx';

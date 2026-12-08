import { AppLayout } from '../components/layout/AppLayout.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { RequireAuth } from '../features/auth/RequireAuth.jsx';
import { RequirePermission } from '../features/auth/RequirePermission.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { ElementCreatePage } from '../features/elements/ElementCreatePage.jsx';
import { ElementDetailPage } from '../features/elements/ElementDetailPage.jsx';
import { ElementsPage } from '../features/elements/ElementsPage.jsx';
import { ImpactAnalysisPage } from '../features/impact/ImpactAnalysisPage.jsx';
import { NotFoundPage } from '../features/modules/ModulePlaceholderPage.jsx';
import { RouteErrorPage, RouteLoading } from '../features/modules/RouteStates.jsx';

/*
 * Módulos de carga diferida. Cada función hace un import() dinámico: Vite
 * genera un fragmento aparte que solo se descarga al abrir la ruta.
 * - Explorador gráfico: Cytoscape.js (GraphExplorerPage-*.js).
 * - Incidentes: un único fragmento para sus tres rutas (IncidentsRoutes-*.js);
 *   tras la primera descarga, moverse entre ellas no descarga nada más.
 * - Técnicos: ídem (TechniciansRoutes-*.js). Las consultas de técnicos que
 *   comparte con el selector de Incidentes van en un fragmento común a ambos.
 */
const loadGraphExplorer = () => import('../features/graph/GraphExplorerPage.jsx');
const loadIncidents = () => import('../features/incidents/IncidentsRoutes.js');
const loadTechnicians = () => import('../features/technicians/TechniciansRoutes.js');
const loadAudit = () => import('../features/audit/AuditPage.jsx');

/**
 * Ruta de carga diferida: `lazy` del router de datos con el componente
 * exportado `name` del módulo. Mientras se descarga en la primera carga de la
 * página se muestra RouteLoading dentro del layout; si la descarga falla (o
 * la página lanza un error), RouteErrorPage, también dentro del layout.
 */
function lazyRoute(path, load, name) {
  return {
    path,
    lazy: async () => ({ Component: (await load())[name] }),
    hydrateFallbackElement: <RouteLoading />,
    errorElement: <RouteErrorPage />,
  };
}

/**
 * Rutas de la aplicación como objetos de ruta. Se montan con un router de
 * datos (createBrowserRouter en main.jsx, createMemoryRouter en las pruebas),
 * necesario para bloquear la navegación con cambios sin guardar (useBlocker)
 * y para la carga diferida (`lazy`).
 *
 * El explorador gráfico (/relationships), los incidentes (/incidents…) y los
 * técnicos (/technicians…) se cargan bajo demanda: el Panel, Elementos y el
 * análisis de impacto no descargan su código. El análisis de impacto (/impact) es ligero y se carga
 * con la aplicación.
 *
 * /login es pública. Todas las demás páginas están dentro de RequireAuth:
 * sin sesión se redirige a /login con la ruta de regreso.
 *
 * RBAC V1: cada página está dentro de RequirePermission con el permiso que
 * necesita (el mismo id que el backend). Sin él, también al escribir la URL a
 * mano, se muestra la pantalla 403 y la página no se monta ni pide datos.
 */
export const appRoutes = [
  { path: 'login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [appLayoutRoute()],
  },
];

function appLayoutRoute() {
  return {
    element: <AppLayout />,
    // Respaldo si una ruta diferida no define el suyo (todas lo definen: RouteLoading).
    hydrateFallbackElement: <p className="visually-hidden" role="status">Cargando…</p>,
    children: [
      withPermission('dashboard:read', { index: true, element: <DashboardPage /> }),
      withPermission('elements:read', { path: 'elements', element: <ElementsPage /> }),
      withPermission('elements:write', { path: 'elements/new', element: <ElementCreatePage /> }),
      withPermission('elements:read', { path: 'elements/:id', element: <ElementDetailPage /> }),
      withPermission('elements:read', lazyRoute('relationships', loadGraphExplorer, 'GraphExplorerPage')),
      withPermission('impact:run', { path: 'impact', element: <ImpactAnalysisPage /> }),
      withPermission('incidents:read', lazyRoute('incidents', loadIncidents, 'IncidentsPage')),
      withPermission('incidents:write', lazyRoute('incidents/new', loadIncidents, 'IncidentCreatePage')),
      withPermission('incidents:read', lazyRoute('incidents/:id', loadIncidents, 'IncidentDetailPage')),
      withPermission('technicians:read', lazyRoute('technicians', loadTechnicians, 'TechniciansPage')),
      withPermission('technicians:write', lazyRoute('technicians/new', loadTechnicians, 'TechnicianCreatePage')),
      withPermission('technicians:read', lazyRoute('technicians/:id', loadTechnicians, 'TechnicianDetailPage')),
      withPermission('audit:read', lazyRoute('audit', loadAudit, 'AuditPage')),
      { path: '*', element: <NotFoundPage /> },
    ],
  };
}

/**
 * Envuelve una ruta en RequirePermission (ruta de diseño sin ruta propia): el
 * permiso se comprueba antes de montar la página. Una ruta diferida sin
 * permiso no llega a mostrarse (su código puede descargarse; no sus datos).
 */
function withPermission(permission, route) {
  return { element: <RequirePermission permission={permission} />, children: [route] };
}

import { AppLayout } from '../components/layout/AppLayout.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { ElementCreatePage } from '../features/elements/ElementCreatePage.jsx';
import { ElementDetailPage } from '../features/elements/ElementDetailPage.jsx';
import { ElementsPage } from '../features/elements/ElementsPage.jsx';
import { ImpactAnalysisPage } from '../features/impact/ImpactAnalysisPage.jsx';
import { ModulePlaceholderPage, NotFoundPage } from '../features/modules/ModulePlaceholderPage.jsx';

/**
 * Rutas de la aplicación como objetos de ruta. Se montan con un router de
 * datos (createBrowserRouter en main.jsx, createMemoryRouter en las pruebas),
 * necesario para bloquear la navegación con cambios sin guardar (useBlocker).
 *
 * El explorador gráfico (/relationships) se carga bajo demanda (`lazy`):
 * Cytoscape.js solo se descarga al abrirlo y no pesa en el resto de la aplicación.
 * El análisis de impacto (/impact) no usa Cytoscape: se carga con la aplicación.
 */
export const appRoutes = [
  {
    element: <AppLayout />,
    // Mientras se descarga una ruta diferida (el explorador) en la primera carga de la página.
    hydrateFallbackElement: <p className="visually-hidden" role="status">Cargando…</p>,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'elements', element: <ElementsPage /> },
      { path: 'elements/new', element: <ElementCreatePage /> },
      { path: 'elements/:id', element: <ElementDetailPage /> },
      {
        path: 'relationships',
        lazy: async () => {
          const { GraphExplorerPage } = await import('../features/graph/GraphExplorerPage.jsx');
          return { Component: GraphExplorerPage };
        },
      },
      { path: 'impact', element: <ImpactAnalysisPage /> },
      { path: 'incidents', element: <ModulePlaceholderPage moduleKey="incidents" /> },
      { path: 'technicians', element: <ModulePlaceholderPage moduleKey="technicians" /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

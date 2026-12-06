import { AppLayout } from '../components/layout/AppLayout.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { ElementCreatePage } from '../features/elements/ElementCreatePage.jsx';
import { ElementDetailPage } from '../features/elements/ElementDetailPage.jsx';
import { ElementsPage } from '../features/elements/ElementsPage.jsx';
import { ModulePlaceholderPage, NotFoundPage } from '../features/modules/ModulePlaceholderPage.jsx';

/**
 * Rutas de la aplicación como objetos de ruta. Se montan con un router de
 * datos (createBrowserRouter en main.jsx, createMemoryRouter en las pruebas),
 * necesario para bloquear la navegación con cambios sin guardar (useBlocker).
 */
export const appRoutes = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'elements', element: <ElementsPage /> },
      { path: 'elements/new', element: <ElementCreatePage /> },
      { path: 'elements/:id', element: <ElementDetailPage /> },
      { path: 'relationships', element: <ModulePlaceholderPage moduleKey="relationships" /> },
      { path: 'impact', element: <ModulePlaceholderPage moduleKey="impact" /> },
      { path: 'incidents', element: <ModulePlaceholderPage moduleKey="incidents" /> },
      { path: 'technicians', element: <ModulePlaceholderPage moduleKey="technicians" /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

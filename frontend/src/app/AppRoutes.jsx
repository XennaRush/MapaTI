import { Route, Routes } from 'react-router';

import { AppLayout } from '../components/layout/AppLayout.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { ElementDetailPage } from '../features/elements/ElementDetailPage.jsx';
import { ElementsPage } from '../features/elements/ElementsPage.jsx';
import { ModulePlaceholderPage, NotFoundPage } from '../features/modules/ModulePlaceholderPage.jsx';

/** Rutas de la aplicación. El router (Browser o Memory) lo aporta quien las monta. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="elements" element={<ElementsPage />} />
        <Route path="elements/:id" element={<ElementDetailPage />} />
        <Route path="relationships" element={<ModulePlaceholderPage moduleKey="relationships" />} />
        <Route path="impact" element={<ModulePlaceholderPage moduleKey="impact" />} />
        <Route path="incidents" element={<ModulePlaceholderPage moduleKey="incidents" />} />
        <Route path="technicians" element={<ModulePlaceholderPage moduleKey="technicians" />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

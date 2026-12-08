import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';

import { AppProviders } from './app/AppProviders.jsx';
import { createQueryClient } from './app/queryClient.js';
import { appRoutes } from './app/routes.jsx';
import { createForbiddenHandler, createUnauthorizedHandler } from './features/auth/session.js';
import { createApiClient } from './services/api/client.js';
import './styles/global.css';

const queryClient = createQueryClient();
// Mismo origen: /api y /auth los sirve el proxy de Vite (desarrollo) o el
// proxy inverso (producción). Un 401 marca la sesión como cerrada; un 403
// vuelve a pedir los permisos de la sesión.
const apiClient = createApiClient({
  baseUrl: '',
  onUnauthorized: createUnauthorizedHandler(() => queryClient),
  onForbidden: createForbiddenHandler(() => queryClient),
});
const router = createBrowserRouter(appRoutes);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);

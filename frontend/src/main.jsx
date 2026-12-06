import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';

import { AppProviders } from './app/AppProviders.jsx';
import { createQueryClient } from './app/queryClient.js';
import { appRoutes } from './app/routes.jsx';
import { createApiClient } from './services/api/client.js';
import { getApiBaseUrl } from './services/api/config.js';
import './styles/global.css';

const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
const queryClient = createQueryClient();
const router = createBrowserRouter(appRoutes);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);

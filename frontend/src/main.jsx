import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';

import { AppProviders } from './app/AppProviders.jsx';
import { AppRoutes } from './app/AppRoutes.jsx';
import { createQueryClient } from './app/queryClient.js';
import { createApiClient } from './services/api/client.js';
import { getApiBaseUrl } from './services/api/config.js';
import './styles/global.css';

const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
const queryClient = createQueryClient();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  </StrictMode>,
);

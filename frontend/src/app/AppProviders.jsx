import { QueryClientProvider } from '@tanstack/react-query';

import { ApiClientProvider } from '../services/api/ApiClientContext.jsx';

/** Proveedores comunes: cliente HTTP y estado remoto (TanStack Query). */
export function AppProviders({ apiClient, queryClient, children }) {
  return (
    <ApiClientProvider client={apiClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiClientProvider>
  );
}

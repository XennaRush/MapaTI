import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';

import { watchSessionUser } from '../features/auth/session.js';
import { ApiClientProvider } from '../services/api/ApiClientContext.jsx';

/**
 * Proveedores comunes: cliente HTTP y estado remoto (TanStack Query). Observa
 * además el usuario de la sesión: si cambia, los datos del anterior se
 * eliminan de la caché (no se reutilizan entre usuarios).
 */
export function AppProviders({ apiClient, queryClient, children }) {
  useEffect(() => watchSessionUser(queryClient), [queryClient]);
  return (
    <ApiClientProvider client={apiClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiClientProvider>
  );
}

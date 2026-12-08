import { useQuery } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { getCurrentUser, SESSION_QUERY_KEY } from './session.js';

/**
 * Usuario de la sesión: data = { id, displayName, role } o null (sin sesión).
 * Una consulta al cargar la aplicación; sin sondeo periódico ni recarga al
 * volver a la ventana: los 401 posteriores se detectan en el cliente HTTP.
 */
export function useSession() {
  const client = useApiClient();
  return useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: ({ signal }) => getCurrentUser(client, { signal }),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

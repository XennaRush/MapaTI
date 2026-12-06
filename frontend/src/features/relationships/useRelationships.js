import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import {
  createConnection,
  createDependency,
  deleteConnection,
  deleteDependency,
  listConnections,
  listDependencies,
} from '../../services/api/relationships.js';
import { elementKeys } from '../elements/useElements.js';

/**
 * Claves de TanStack Query de las relaciones. Cada listado pertenece a un
 * elemento; las búsquedas de candidatos son listados de elementos
 * (elementKeys.list) y comparten su invalidación.
 */
export const relationshipKeys = Object.freeze({
  all: ['relationships'],
  dependencies: (id) => ['relationships', 'dependencies', id],
  connections: (id) => ['relationships', 'connections', id],
});

/** GET /api/elements/:id/dependencies → { elementId, dependsOn, dependents }. */
export function useDependencies(id) {
  const client = useApiClient();
  return useQuery({
    queryKey: relationshipKeys.dependencies(id),
    queryFn: ({ signal }) => listDependencies(client, id, { signal }),
  });
}

/** GET /api/elements/:id/connections → { elementId, connections }. */
export function useConnections(id) {
  const client = useApiClient();
  return useQuery({
    queryKey: relationshipKeys.connections(id),
    queryFn: ({ signal }) => listConnections(client, id, { signal }),
  });
}

/*
 * Mutaciones. Sin actualizaciones optimistas: una relación solo se muestra
 * cuando el backend la ha aceptado (podría rechazarla por ciclo, duplicado o
 * estado). Nunca se reintentan automáticamente.
 *
 * - Éxito: se invalidan los listados de los DOS extremos (la dependencia
 *   aparece en `dependsOn` de uno y en `dependents` del otro; la conexión, en
 *   ambos).
 * - 404, 409 o escritura ambigua: además se invalidan el detalle de ambos
 *   elementos y los listados de elementos, porque el rechazo puede deberse a
 *   un cambio de estado o a un elemento que ya no existe.
 */
function refreshPair(queryClient, keyOf, a, b, error) {
  queryClient.invalidateQueries({ queryKey: keyOf(a) });
  queryClient.invalidateQueries({ queryKey: keyOf(b) });
  if (error && (error.ambiguous || error.status === 404 || error.status === 409)) {
    queryClient.invalidateQueries({ queryKey: elementKeys.detail(a) });
    queryClient.invalidateQueries({ queryKey: elementKeys.detail(b) });
    queryClient.invalidateQueries({ queryKey: elementKeys.lists });
  }
}

function useRelationshipMutation(write, keyOf, ends) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => write(client, vars),
    onSuccess: (_data, vars) => refreshPair(queryClient, keyOf, ...ends(vars), null),
    onError: (error, vars) => refreshPair(queryClient, keyOf, ...ends(vars), error),
  });
}

const dependencyEnds = ({ dependentId, requiredId }) => [dependentId, requiredId];
const connectionEnds = ({ elementId, otherId }) => [elementId, otherId];

/** POST /api/elements/:dependentId/dependencies. Variables: { dependentId, requiredId }. */
export const useCreateDependency = () => useRelationshipMutation(createDependency, relationshipKeys.dependencies, dependencyEnds);
/** DELETE /api/elements/:dependentId/dependencies/:requiredId. */
export const useDeleteDependency = () => useRelationshipMutation(deleteDependency, relationshipKeys.dependencies, dependencyEnds);
/** POST /api/elements/:elementId/connections. Variables: { elementId, otherId }. */
export const useCreateConnection = () => useRelationshipMutation(createConnection, relationshipKeys.connections, connectionEnds);
/** DELETE /api/elements/:elementId/connections/:otherId. */
export const useDeleteConnection = () => useRelationshipMutation(deleteConnection, relationshipKeys.connections, connectionEnds);

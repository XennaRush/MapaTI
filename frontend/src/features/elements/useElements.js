import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { getElement, listElements } from '../../services/api/elements.js';

export const elementKeys = Object.freeze({
  all: ['elements'],
  list: (params) => ['elements', 'list', params],
  detail: (id) => ['elements', 'detail', id],
});

/**
 * GET /api/elements. Mientras llega una página nueva se conserva la anterior
 * (placeholderData) para que la tabla no parpadee al paginar o filtrar.
 */
export function useElementList(params) {
  const client = useApiClient();
  return useQuery({
    queryKey: elementKeys.list(params),
    queryFn: ({ signal }) => listElements(client, params, { signal }),
    placeholderData: keepPreviousData,
  });
}

/** GET /api/elements/:id. */
export function useElement(id) {
  const client = useApiClient();
  return useQuery({
    queryKey: elementKeys.detail(id),
    queryFn: ({ signal }) => getElement(client, id, { signal }),
  });
}

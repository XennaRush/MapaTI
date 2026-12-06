import { describe, expect, it } from 'vitest';

// Fuente de verdad: las constantes de validación del backend (solo se leen en esta prueba).
import * as backend from '../../../../backend/src/validation/element.validation.js';
import * as contracts from './contracts.js';

describe('contratos de Element frente al backend', () => {
  it('catálogos, orden, predeterminados y límites coinciden con backend/src/validation/element.validation.js', () => {
    expect(contracts.ELEMENT_KINDS).toEqual(backend.ELEMENT_KINDS);
    expect(contracts.ELEMENT_STATUSES).toEqual(backend.ELEMENT_STATUSES);
    expect(contracts.ELEMENT_EDITABLE_FIELDS).toEqual(backend.ELEMENT_EDITABLE_FIELDS);
    expect(contracts.ELEMENT_SORT_DEFAULT_ORDER).toEqual(backend.ELEMENT_SORT_DEFAULT_ORDER);
    expect(contracts.ELEMENT_SORT_FIELDS).toEqual(backend.ELEMENT_SORT_FIELDS);
    expect(contracts.SORT_ORDERS).toEqual(backend.SORT_ORDERS);
    expect(contracts.ELEMENT_LIST_DEFAULTS).toEqual(backend.LIST_DEFAULTS);
    expect(contracts.LIST_MAX_LIMIT).toBe(backend.LIST_MAX_LIMIT);
    expect(contracts.SEARCH_MAX_LENGTH).toBe(backend.SEARCH_MAX_LENGTH);
  });

  it('todo estado del explorador que el frontend puede producir es aceptado por la validación del backend', async () => {
    const { readListState } = await import('../../features/elements/listParams.js');
    const samples = ['', 'page=3&limit=50', 'kind=database&status=inactive&sortBy=name&sortOrder=desc', `search=${'x'.repeat(150)}`,
      'page=0&limit=500&kind=SERVER&sortBy=id&sortOrder=up', 'page=9007199254740991&limit=100'];
    for (const s of samples) {
      const state = readListState(new URLSearchParams(s));
      const query = Object.fromEntries(Object.entries(state).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)]));
      expect(() => backend.validateListElementsQuery(query), s).not.toThrow();
    }
  });
});

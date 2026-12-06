import { describe, expect, it } from 'vitest';

import { hasActiveFilters, normalizeSearch, readListState, toSearchParams, updateListState } from './listParams.js';

const read = (s) => readListState(new URLSearchParams(s));
const DEFAULTS = { page: 1, limit: 20, kind: null, status: null, search: null, sortBy: 'createdAt', sortOrder: 'desc' };

describe('readListState', () => {
  it('sin parámetros: los predeterminados del backend', () => {
    expect(read('')).toEqual(DEFAULTS);
  });

  it('lee valores válidos', () => {
    expect(read('page=2&limit=50&kind=database&status=inactive&search=%20web%20&sortBy=name&sortOrder=desc'))
      .toEqual({ page: 2, limit: 50, kind: 'database', status: 'inactive', search: 'web', sortBy: 'name', sortOrder: 'desc' });
  });

  it('sentido predeterminado según el campo: asc para name/kind/status, desc para fechas', () => {
    expect(read('sortBy=name').sortOrder).toBe('asc');
    expect(read('sortBy=kind').sortOrder).toBe('asc');
    expect(read('sortBy=updatedAt').sortOrder).toBe('desc');
  });

  it('descarta enteros no estrictos (0, negativos, decimales, exponentes, signo, ceros iniciales)', () => {
    for (const v of ['0', '-1', '1.5', '1e2', '+2', '01', 'abc', '']) {
      expect(read(`page=${v}&limit=${v}`)).toMatchObject({ page: 1, limit: 20 });
    }
  });

  it('limit por encima de 100 se descarta', () => {
    expect(read('limit=101').limit).toBe(20);
    expect(read('limit=100').limit).toBe(100);
  });

  it('página cuyo desplazamiento no es un entero seguro vuelve a 1', () => {
    expect(read('page=9007199254740991&limit=100').page).toBe(1);
  });

  it('enumerados exactos: mayúsculas, espacios o valores fuera del catálogo se descartan', () => {
    expect(read('kind=Server&status=ACTIVE&sortBy=id&sortOrder=ASC')).toEqual(DEFAULTS);
    expect(read('kind=%20server')).toMatchObject({ kind: null });
  });

  it('parámetros repetidos se ignoran (el backend los rechazaría)', () => {
    expect(read('kind=server&kind=router&page=2&page=3')).toMatchObject({ kind: null, page: 1 });
  });

  it('parámetros desconocidos no pasan al estado', () => {
    expect(read('foo=bar&depth=3')).toEqual(DEFAULTS);
  });
});

describe('normalizeSearch', () => {
  it('recorta y trata vacío como ausente', () => {
    expect(normalizeSearch('  web ')).toBe('web');
    expect(normalizeSearch('   ')).toBeNull();
    expect(normalizeSearch(undefined)).toBeNull();
  });

  it('limita a 100 puntos de código, no unidades UTF-16', () => {
    const result = normalizeSearch('😀'.repeat(150));
    expect([...result]).toHaveLength(100);
    expect(normalizeSearch('a'.repeat(150))).toHaveLength(100);
  });
});

describe('toSearchParams', () => {
  it('omite los valores predeterminados', () => {
    expect(toSearchParams(DEFAULTS).toString()).toBe('');
  });

  it('ida y vuelta: URL -> estado -> URL', () => {
    const s = 'search=web&kind=server&status=active&sortBy=name&sortOrder=desc&limit=50&page=3';
    expect(toSearchParams(read(s)).toString()).toBe(s);
  });

  it('un sentido igual al predeterminado del campo no se escribe', () => {
    expect(toSearchParams({ ...DEFAULTS, sortBy: 'name', sortOrder: 'asc' }).toString()).toBe('sortBy=name');
  });
});

describe('updateListState', () => {
  it('cambiar un filtro vuelve a la página 1', () => {
    expect(updateListState({ ...DEFAULTS, page: 4 }, { kind: 'router' })).toMatchObject({ kind: 'router', page: 1 });
  });

  it('cambiar de página conserva los filtros', () => {
    expect(updateListState({ ...DEFAULTS, kind: 'router' }, { page: 2 })).toMatchObject({ kind: 'router', page: 2 });
  });

  it('cambiar el campo de orden aplica su sentido predeterminado', () => {
    expect(updateListState({ ...DEFAULTS }, { sortBy: 'name' }).sortOrder).toBe('asc');
    expect(updateListState({ ...DEFAULTS, sortBy: 'name', sortOrder: 'asc' }, { sortBy: 'createdAt' }).sortOrder).toBe('desc');
  });
});

describe('hasActiveFilters', () => {
  it('solo búsqueda, tipo y estado cuentan como filtros', () => {
    expect(hasActiveFilters(DEFAULTS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULTS, sortBy: 'name', limit: 50 })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULTS, status: 'active' })).toBe(true);
  });
});

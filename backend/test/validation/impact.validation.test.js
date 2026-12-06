import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ValidationError } from '../../src/errors/http-errors.js';
import { validateImpactRequest, validateNoQueryParams } from '../../src/validation/impact.validation.js';

const ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

describe('validateImpactRequest', () => {
  it('acepta un UUID válido y lo devuelve tal cual', () => {
    assert.equal(validateImpactRequest({ id: ID }), ID);
  });

  it('normaliza a minúsculas un UUID en mayúsculas', () => {
    assert.equal(validateImpactRequest({ id: ID.toUpperCase() }), ID);
  });

  it('acepta un cuerpo ausente o {} y una consulta vacía', () => {
    assert.equal(validateImpactRequest({ id: ID, query: {}, body: undefined }), ID);
    assert.equal(validateImpactRequest({ id: ID, query: Object.create(null), body: {} }), ID);
  });

  for (const [label, id] of [
    ['texto que no es UUID', 'abc'],
    ['UUID sin guiones', ID.replaceAll('-', '')],
    ['UUID con caracteres no hexadecimales', 'zf2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b'],
    ['UUID con espacios', ` ${ID} `],
    ['cadena vacía', ''],
    ['identificador ausente', undefined],
    ['null', null],
    ['número', 42],
    ['array', [ID]],
  ]) {
    it(`rechaza ${label} con 400`, () => {
      assert.throws(() => validateImpactRequest({ id }), (error) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.status, 400);
        assert.equal(error.message, 'El identificador del elemento no es un UUID válido.');
        return true;
      });
    });
  }

  it('sin argumentos rechaza el identificador ausente', () => {
    assert.throws(() => validateImpactRequest(), ValidationError);
  });

  it('rechaza un cuerpo con datos', () => {
    for (const body of [{ depth: 3 }, [], 'x', 0, null]) {
      assert.throws(() => validateImpactRequest({ id: ID, body }), ValidationError, JSON.stringify(body));
    }
  });

  it('valida el id antes que la consulta y el cuerpo', () => {
    assert.throws(
      () => validateImpactRequest({ id: 'x', query: { depth: '3' }, body: { a: 1 } }),
      { message: 'El identificador del elemento no es un UUID válido.' },
    );
  });
});

describe('validateNoQueryParams', () => {
  it('acepta una consulta vacía', () => {
    validateNoQueryParams({});
    validateNoQueryParams();
  });

  it('rechaza cualquier parámetro, también vacío o repetido, y los nombra', () => {
    for (const query of [{ depth: '5' }, { limit: '' }, { page: ['1', '2'] }]) {
      assert.throws(() => validateNoQueryParams(query), (error) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.message, `Parámetros de consulta no válidos: parámetros no reconocidos: ${Object.keys(query)[0]}.`);
        return true;
      });
    }
  });

  it('enumera todos los parámetros no reconocidos', () => {
    assert.throws(
      () => validateNoQueryParams({ depth: '5', truncated: 'false' }),
      { message: 'Parámetros de consulta no válidos: parámetros no reconocidos: depth, truncated.' },
    );
  });

  it('rechaza una consulta que no es un objeto', () => {
    for (const query of [null, 'depth=5', ['depth']]) {
      assert.throws(() => validateNoQueryParams(query), { message: 'Los parámetros de consulta no son válidos.' });
    }
  });
});

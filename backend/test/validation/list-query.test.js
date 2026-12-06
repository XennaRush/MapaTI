import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkSkip, createQueryReader, readPagination } from '../../src/validation/list-query.js';
import { validateListElementsQuery } from '../../src/validation/element.validation.js';

const PAGINATION = { defaultPage: 1, defaultLimit: 20, maxLimit: 100 };

function reader(query) {
  const problems = [];
  return { problems, r: createQueryReader(query, problems) };
}

describe('createQueryReader', () => {
  it('read: ausente o en blanco => undefined; valor intacto (sin recortar)', () => {
    const { r, problems } = reader({ a: '', b: '   ', c: ' x ' });
    assert.equal(r.read('missing'), undefined);
    assert.equal(r.read('a'), undefined);
    assert.equal(r.read('b'), undefined);
    assert.equal(r.read('c'), ' x ');
    assert.deepEqual(problems, []);
  });

  it('read: parámetro repetido (array) => problema y undefined', () => {
    const { r, problems } = reader({ a: ['1', '2'] });
    assert.equal(r.read('a'), undefined);
    assert.deepEqual(problems, ['a no puede repetirse']);
  });

  it('readPositiveInteger: notación decimal estricta', () => {
    for (const bad of ['0', '-1', '+1', '01', '1.0', '1e2', '0x10', ' 1', 'abc', '9007199254740993']) {
      const { r, problems } = reader({ n: bad });
      assert.equal(r.readPositiveInteger('n', 7), 7, bad);
      assert.deepEqual(problems, ['n debe ser un entero positivo'], bad);
    }
    const { r, problems } = reader({ n: '42' });
    assert.equal(r.readPositiveInteger('n', 7), 42);
    assert.equal(r.readPositiveInteger('missing', 7), 7);
    assert.deepEqual(problems, []);
  });

  it('readEnum: valor exacto; ausente => null', () => {
    const { r, problems } = reader({ a: 'low', b: 'LOW', c: ' low' });
    assert.equal(r.readEnum('a', ['low', 'high']), 'low');
    assert.equal(r.readEnum('b', ['low', 'high']), null);
    assert.equal(r.readEnum('c', ['low', 'high']), null);
    assert.equal(r.readEnum('missing', ['low']), null);
    assert.deepEqual(problems, ['b debe ser uno de: low, high', 'c debe ser uno de: low, high']);
  });

  it('readSearch: recorta, null si ausente o en blanco, máximo en puntos de código', () => {
    const { r, problems } = reader({ s: '  disco  ', blank: '  ', emoji: '😀'.repeat(5), long: 'a'.repeat(6) });
    assert.equal(r.readSearch('s', 5), 'disco');
    assert.equal(r.readSearch('blank', 5), null);
    assert.equal(r.readSearch('missing', 5), null);
    assert.equal(r.readSearch('emoji', 5), '😀'.repeat(5)); // 10 unidades UTF-16, 5 caracteres
    r.readSearch('long', 5);
    assert.deepEqual(problems, ['long no puede superar 5 caracteres']);
  });
});

describe('readPagination y checkSkip', () => {
  it('predeterminados y desplazamiento', () => {
    const { r, problems } = reader({});
    assert.deepEqual(readPagination(r, problems, PAGINATION), { page: 1, limit: 20, skip: 0 });
    const second = reader({ page: '3', limit: '10' });
    assert.deepEqual(readPagination(second.r, second.problems, PAGINATION), { page: 3, limit: 10, skip: 20 });
  });

  it('limit por encima del máximo', () => {
    const { r, problems } = reader({ limit: '101' });
    readPagination(r, problems, PAGINATION);
    assert.deepEqual(problems, ['limit no puede ser mayor que 100']);
  });

  it('checkSkip solo informa si no hay otros problemas', () => {
    const problems = [];
    checkSkip(Number.MAX_SAFE_INTEGER * 100, problems);
    assert.deepEqual(problems, ['page es demasiado grande']);
    const others = ['otro'];
    checkSkip(Number.MAX_SAFE_INTEGER * 100, others);
    assert.deepEqual(others, ['otro']);
    const ok = [];
    checkSkip(40, ok);
    assert.deepEqual(ok, []);
  });
});

describe('regresión de validateListElementsQuery tras usar list-query.js', () => {
  it('mantiene el orden y el texto exacto de todos los problemas acumulados', () => {
    assert.throws(
      () => validateListElementsQuery({
        x: '1', page: '0', limit: '500', kind: 'pc', status: ['active', 'inactive'],
        sortBy: 'id', sortOrder: 'up', search: 'a'.repeat(101),
      }),
      {
        name: 'ValidationError',
        message: 'Parámetros de consulta no válidos: parámetros no reconocidos: x; '
          + 'page debe ser un entero positivo; limit no puede ser mayor que 100; '
          + 'kind debe ser uno de: server, router, switch, computer, database, application, service, '
          + 'firewall, access_point, storage, other; status no puede repetirse; '
          + 'sortBy debe ser uno de: name, kind, status, createdAt, updatedAt; '
          + 'sortOrder debe ser uno de: asc, desc; search no puede superar 100 caracteres.',
      },
    );
  });

  it('mantiene los valores predeterminados', () => {
    assert.deepEqual(validateListElementsQuery({}), {
      page: 1, limit: 20, skip: 0, kind: null, status: null, search: null, sortBy: 'createdAt', sortOrder: 'desc',
    });
  });

  it('page demasiado grande', () => {
    assert.throws(
      () => validateListElementsQuery({ page: String(Number.MAX_SAFE_INTEGER), limit: '100' }),
      { message: 'Parámetros de consulta no válidos: page es demasiado grande.' },
    );
  });
});

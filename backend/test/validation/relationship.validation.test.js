import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ValidationError } from '../../src/errors/http-errors.js';
import {
  SELF_CONNECTION_MESSAGE,
  SELF_DEPENDENCY_MESSAGE,
  validateConnectionPair,
  validateCreateConnectionInput,
  validateCreateDependencyInput,
  validateDependencyPair,
} from '../../src/validation/relationship.validation.js';

const A = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const B = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

/** Comprueba que fn lanza ValidationError cuyo mensaje cumple `pattern`. */
function rejects400(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ValidationError, `se esperaba ValidationError, llegó ${error?.name}`);
    assert.equal(error.status, 400);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

describe('validateCreateDependencyInput', () => {
  it('devuelve dependiente (ruta) y requerido (cuerpo), normalizados a minúsculas', () => {
    assert.deepEqual(
      validateCreateDependencyInput(A.toUpperCase(), { requiredId: B.toUpperCase() }),
      { dependentId: A, requiredId: B },
    );
  });

  it('400: UUID de la ruta no válido (antes de mirar el cuerpo)', () => {
    rejects400(() => validateCreateDependencyInput('no-es-uuid', { requiredId: B }), /identificador del elemento/);
  });

  for (const [caso, body, pattern] of [
    ['requiredId ausente', {}, /requiredId es obligatorio/],
    ['requiredId null', { requiredId: null }, /requiredId es obligatorio/],
    ['requiredId vacío', { requiredId: '' }, /requiredId es obligatorio/],
    ['requiredId no UUID', { requiredId: 'abc' }, /requiredId debe ser un UUID válido/],
    ['requiredId numérico', { requiredId: 42 }, /requiredId debe ser un UUID válido/],
    ['campo desconocido', { requiredId: B, extra: 1 }, /campos no reconocidos: extra/],
    ['dependentId en el cuerpo', { requiredId: B, dependentId: A }, /campos no reconocidos: dependentId/],
  ]) {
    it(`400: ${caso}`, () => rejects400(() => validateCreateDependencyInput(A, body), pattern));
  }

  for (const [caso, body] of [['null', null], ['array', [B]], ['texto', B], ['undefined', undefined]]) {
    it(`400: cuerpo ${caso}`, () => rejects400(() => validateCreateDependencyInput(A, body), /objeto JSON/));
  }

  it('informa todos los problemas del cuerpo en un solo mensaje', () => {
    rejects400(
      () => validateCreateDependencyInput(A, { otro: 1 }),
      /^Datos de la dependencia no válidos: campos no reconocidos: otro; requiredId es obligatorio\.$/,
    );
  });

  it('400: autorrelación, también con distinta capitalización (6.5)', () => {
    rejects400(() => validateCreateDependencyInput(A, { requiredId: A }), new RegExp(`^${SELF_DEPENDENCY_MESSAGE}$`));
    rejects400(() => validateCreateDependencyInput(A, { requiredId: A.toUpperCase() }), new RegExp(`^${SELF_DEPENDENCY_MESSAGE}$`));
  });
});

describe('validateDependencyPair', () => {
  it('normaliza ambos UUID de la ruta', () => {
    assert.deepEqual(validateDependencyPair(A.toUpperCase(), B), { dependentId: A, requiredId: B });
  });

  it('400: UUID no válido en cualquiera de los dos parámetros', () => {
    rejects400(() => validateDependencyPair('x', B), /identificador del elemento no es un UUID/);
    rejects400(() => validateDependencyPair(A, 'x'), /elemento requerido no es un UUID/);
  });

  it('400: autorrelación', () => {
    rejects400(() => validateDependencyPair(A, A.toUpperCase()), new RegExp(`^${SELF_DEPENDENCY_MESSAGE}$`));
  });
});

describe('validateCreateConnectionInput', () => {
  it('devuelve el elemento de la ruta y el del cuerpo, en el orden de la petición', () => {
    assert.deepEqual(validateCreateConnectionInput(B, { elementId: A }), { elementId: B, connectedElementId: A });
    assert.deepEqual(validateCreateConnectionInput(A, { elementId: B.toUpperCase() }), { elementId: A, connectedElementId: B });
  });

  for (const [caso, body, pattern] of [
    ['elementId ausente', {}, /elementId es obligatorio/],
    ['elementId no UUID', { elementId: 'abc' }, /elementId debe ser un UUID válido/],
    ['campo desconocido', { elementId: B, connectedElementId: B }, /campos no reconocidos: connectedElementId/],
    ['cuerpo array', [], /objeto JSON/],
  ]) {
    it(`400: ${caso}`, () => rejects400(() => validateCreateConnectionInput(A, body), pattern));
  }

  it('400: UUID de la ruta no válido', () => {
    rejects400(() => validateCreateConnectionInput('x', { elementId: B }), /identificador del elemento/);
  });

  it('400: autorrelación (6.5)', () => {
    rejects400(() => validateCreateConnectionInput(A, { elementId: A.toUpperCase() }), new RegExp(`^${SELF_CONNECTION_MESSAGE}$`));
  });
});

describe('validateConnectionPair', () => {
  it('normaliza ambos UUID y conserva el orden de la petición', () => {
    assert.deepEqual(validateConnectionPair(B.toUpperCase(), A), { elementId: B, connectedElementId: A });
  });

  it('400: UUID no válido o autorrelación', () => {
    rejects400(() => validateConnectionPair('x', B), /identificador del elemento no es un UUID/);
    rejects400(() => validateConnectionPair(A, 'x'), /elemento conectado no es un UUID/);
    rejects400(() => validateConnectionPair(A, A), new RegExp(`^${SELF_CONNECTION_MESSAGE}$`));
  });
});

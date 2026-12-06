import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { hasRequestContent } from '../../src/middleware/empty-body.js';

/**
 * Detección de contenido solo por cabeceras. El comportamiento HTTP completo
 * (express.json + middleware + servicio) se prueba en routes/elements.routes.test.js.
 */
describe('hasRequestContent', () => {
  const req = (headers) => ({ headers });

  it('sin Content-Length ni Transfer-Encoding: sin contenido (aunque haya Content-Type)', () => {
    assert.equal(hasRequestContent(req({})), false);
    assert.equal(hasRequestContent(req({ 'content-type': 'text/plain' })), false);
  });

  it('Content-Length: 0: sin contenido', () => {
    assert.equal(hasRequestContent(req({ 'content-length': '0', 'content-type': 'text/plain' })), false);
  });

  it('Content-Length mayor que 0: con contenido', () => {
    assert.equal(hasRequestContent(req({ 'content-length': '1' })), true);
    assert.equal(hasRequestContent(req({ 'content-length': '2048' })), true);
  });

  it('Transfer-Encoding presente: con contenido (longitud desconocida)', () => {
    assert.equal(hasRequestContent(req({ 'transfer-encoding': 'chunked' })), true);
  });
});

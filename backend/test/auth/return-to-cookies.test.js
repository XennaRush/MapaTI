import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cookieNames, readCookie } from '../../src/auth/cookies.js';
import { safeReturnTo } from '../../src/auth/return-to.js';

describe('safeReturnTo (sin redirecciones abiertas)', () => {
  it('acepta rutas internas relativas', () => {
    for (const ok of ['/', '/elements', '/incidents/abc?status=open', '/technicians#x']) assert.equal(safeReturnTo(ok), ok);
  });

  it('rechaza destinos externos, ambiguos o de autenticación', () => {
    const bad = [
      undefined, null, 42, ['/x'], '', 'elements', 'https://evil.example', '//evil.example', '/\\evil.example',
      '/\\/evil', '/x\u0000', '/x\ny', '/login', '/login?error=x', '/auth/login', '/AUTH/callback', '/api/me', `/${'a'.repeat(600)}`,
      'javascript:alert(1)',
    ];
    for (const value of bad) assert.equal(safeReturnTo(value), '/', String(value));
  });
});

describe('readCookie', () => {
  const req = (cookie) => ({ headers: cookie === undefined ? {} : { cookie } });

  it('lee la cookie pedida entre otras', () => {
    assert.equal(readCookie(req('a=1; mapati_session=abc_DEF-123; b=2'), 'mapati_session'), 'abc_DEF-123');
  });

  it('ausente, vacía o con caracteres fuera de base64url: undefined', () => {
    assert.equal(readCookie(req(undefined), 'mapati_session'), undefined);
    assert.equal(readCookie(req('mapati_session='), 'mapati_session'), undefined);
    assert.equal(readCookie(req('mapati_session=a%20b'), 'mapati_session'), undefined);
    assert.equal(readCookie(req('other=1'), 'mapati_session'), undefined);
  });
});

describe('cookieNames', () => {
  it('desarrollo: mapati_session y mapati_login; producción: prefijo __Host-', () => {
    assert.deepEqual({ ...cookieNames(false) }, { session: 'mapati_session', login: 'mapati_login' });
    assert.deepEqual({ ...cookieNames(true) }, { session: '__Host-mapati_session', login: '__Host-mapati_login' });
  });

  it('readCookie lee los nombres con prefijo', () => {
    assert.equal(readCookie({ headers: { cookie: '__Host-mapati_session=abc' } }, '__Host-mapati_session'), 'abc');
  });
});

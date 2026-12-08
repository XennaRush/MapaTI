import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadAuthConfig } from '../../src/config/auth-config.js';

const ORIGIN = 'http://localhost:5173';
const full = {
  AUTH0_ISSUER: 'https://tenant.example.test/',
  AUTH0_CLIENT_ID: 'id',
  AUTH0_CLIENT_SECRET: 'secret-value',
  AUTH0_CALLBACK_URL: 'http://localhost:5173/auth/callback',
};

describe('loadAuthConfig', () => {
  it('configuración completa en desarrollo', () => {
    const c = loadAuthConfig(full, { nodeEnv: 'development', appOrigin: ORIGIN });
    assert.equal(c.configured, true);
    assert.equal(c.issuer.href, 'https://tenant.example.test/');
    assert.equal(c.callbackUrl.href, 'http://localhost:5173/auth/callback');
    assert.equal(c.postLogoutRedirectUrl, 'http://localhost:5173/login');
    assert.equal(c.secureCookies, false);
  });

  it('desarrollo sin credenciales: arranca con configured=false y solo nombres de variables', () => {
    const c = loadAuthConfig({}, { nodeEnv: 'development', appOrigin: ORIGIN });
    assert.equal(c.configured, false);
    assert.deepEqual(c.missing, ['AUTH0_ISSUER', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET', 'AUTH0_CALLBACK_URL']);
  });

  it('producción incompleta: impide el arranque sin revelar valores', () => {
    const partial = { ...full, AUTH0_CLIENT_SECRET: '' };
    assert.throws(
      () => loadAuthConfig(partial, { nodeEnv: 'production', appOrigin: 'https://mapati.example' }),
      (error) => /AUTH0_CLIENT_SECRET/.test(error.message) && !error.message.includes('tenant.example.test'),
    );
  });

  it('producción: exige https en el origen y callback en el mismo origen; cookies Secure', () => {
    assert.throws(() => loadAuthConfig(full, { nodeEnv: 'production', appOrigin: ORIGIN }), /https/);
    const prod = { ...full, AUTH0_CALLBACK_URL: 'https://mapati.example/auth/callback' };
    const c = loadAuthConfig(prod, { nodeEnv: 'production', appOrigin: 'https://mapati.example' });
    assert.equal(c.secureCookies, true);
  });

  it('valores inválidos: emisor no https, callback en otro origen o en otra ruta', () => {
    for (const bad of [
      { AUTH0_ISSUER: 'http://tenant.example.test/' },
      { AUTH0_CALLBACK_URL: 'http://evil.example/auth/callback' },
      { AUTH0_CALLBACK_URL: 'http://localhost:5173/otra' },
    ]) {
      const c = loadAuthConfig({ ...full, ...bad }, { nodeEnv: 'development', appOrigin: ORIGIN });
      assert.equal(c.configured, false, JSON.stringify(bad));
      assert.ok(c.problems.length > 0);
    }
  });
});

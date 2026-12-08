import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createOidcClient } from '../../src/auth/oidc-client.js';
import { createFakeOidcProvider, TEST_CLIENT_ID, TEST_ISSUER, testAuthConfig } from '../helpers/fake-oidc-provider.js';

function setup(options = {}) {
  const provider = createFakeOidcProvider(options);
  const client = createOidcClient(testAuthConfig(), { discoveryOptions: provider.discoveryOptions });
  return { provider, client };
}

async function startFlow(client) {
  const request = await client.createLoginRequest();
  const url = await client.buildAuthorizationUrl(request);
  return { request, url };
}

const callbackQuery = (code, state) => `?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;

describe('cliente OIDC (openid-client con proveedor simulado)', () => {
  it('URL de autorización: code + PKCE S256, state, nonce, scope mínimo y redirect_uri; sin code_verifier', async () => {
    const { client } = setup();
    const { request, url } = await startFlow(client);
    const p = url.searchParams;
    assert.equal(url.origin + url.pathname, 'https://tenant.example.test/authorize');
    assert.equal(p.get('response_type'), 'code');
    assert.equal(p.get('client_id'), TEST_CLIENT_ID);
    assert.equal(p.get('redirect_uri'), 'http://localhost:5173/auth/callback');
    assert.equal(p.get('scope'), 'openid profile');
    assert.equal(p.get('code_challenge_method'), 'S256');
    assert.equal(p.get('state'), request.state);
    assert.equal(p.get('nonce'), request.nonce);
    assert.equal(p.get('code_challenge'), request.codeChallenge);
    assert.notEqual(request.codeChallenge, request.codeVerifier);
    assert.ok(!url.href.includes(request.codeVerifier), 'el code_verifier nunca va en la URL');
    assert.ok(!p.has('email') && !p.get('scope').includes('email'));
  });

  it('valores aleatorios distintos en cada inicio de sesión', async () => {
    const { client } = setup();
    const a = await client.createLoginRequest();
    const b = await client.createLoginRequest();
    assert.notEqual(a.state, b.state);
    assert.notEqual(a.nonce, b.nonce);
    assert.notEqual(a.codeVerifier, b.codeVerifier);
  });

  it('callback válido: devuelve issuer, subject y nombre de los claims verificados (firma incluida)', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url, { sub: 'auth0|abc', name: 'Ana Admin' });
    const identity = await client.completeLogin(callbackQuery(code, request.state), request);
    assert.deepEqual(identity, { issuer: TEST_ISSUER, subject: 'auth0|abc', name: 'Ana Admin' });
    assert.equal(provider.state.tokenRequests, 1);
  });

  it('nombre visible: nunca un email; si `name` es un email se usa `nickname`, y si no hay alternativa, null', async () => {
    for (const [claims, expected] of [
      [{ name: 'ana@example.org', nickname: 'ana' }, 'ana'],
      [{ name: 'ana@example.org' }, null],
      [{ name: null, nickname: 'ana' }, 'ana'],
      [{ name: 'Ana Admin', nickname: 'ana' }, 'Ana Admin'],
    ]) {
      const { client, provider } = setup();
      const { request, url } = await startFlow(client);
      const code = provider.authorize(url, { sub: 'auth0|abc', ...claims });
      const identity = await client.completeLogin(callbackQuery(code, request.state), request);
      assert.equal(identity.name, expected, JSON.stringify(claims));
    }
  });

  it('state incorrecto: rechazado antes de llamar al token endpoint', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url);
    await assert.rejects(client.completeLogin(callbackQuery(code, 'otro-state'), request));
    assert.equal(provider.state.tokenRequests, 0);
  });

  it('nonce incorrecto en el ID token: rechazado', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url, { nonce: 'nonce-de-otra-transaccion' });
    await assert.rejects(client.completeLogin(callbackQuery(code, request.state), request));
  });

  it('PKCE: un code_verifier que no corresponde al challenge es rechazado por el proveedor', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url);
    await assert.rejects(client.completeLogin(callbackQuery(code, request.state), { ...request, codeVerifier: 'x'.repeat(43) }));
  });

  it('firma del ID token inválida: rechazado', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url, { signWith: 'rogue' });
    await assert.rejects(client.completeLogin(callbackQuery(code, request.state), request), (error) => {
      assert.match(error.cause?.message ?? '', /signature verification failed/);
      return true;
    });
  });

  it('audiencia o emisor ajenos en el ID token: rechazado', async () => {
    for (const claims of [{ aud: 'otra-aplicacion' }, { iss: 'https://otro.example.test/' }]) {
      const { client, provider } = setup();
      const { request, url } = await startFlow(client);
      const code = provider.authorize(url, claims);
      await assert.rejects(client.completeLogin(callbackQuery(code, request.state), request));
    }
  });

  it('ID token caducado: rechazado', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url, { exp: Math.floor(Date.now() / 1000) - 3600 });
    await assert.rejects(client.completeLogin(callbackQuery(code, request.state), request));
  });

  it('código reutilizado: el segundo intercambio falla', async () => {
    const { client, provider } = setup();
    const { request, url } = await startFlow(client);
    const code = provider.authorize(url);
    await client.completeLogin(callbackQuery(code, request.state), request);
    await assert.rejects(client.completeLogin(callbackQuery(code, request.state), request));
  });

  it('error devuelto por el proveedor (?error=access_denied): rechazado', async () => {
    const { client } = setup();
    const { request } = await startFlow(client);
    await assert.rejects(client.completeLogin(`?error=access_denied&state=${request.state}`, request));
  });

  it('descubrimiento caído: falla, y el siguiente intento vuelve a descubrir', async () => {
    const { client, provider } = setup();
    provider.state.discoveryFails = true;
    const request = await client.createLoginRequest();
    await assert.rejects(client.buildAuthorizationUrl(request));
    provider.state.discoveryFails = false;
    const url = await client.buildAuthorizationUrl(request);
    assert.equal(url.searchParams.get('state'), request.state);
    assert.equal(provider.state.discoveryRequests, 2);
  });

  it('logout: RP-Initiated Logout con destino fijo cuando hay end_session_endpoint', async () => {
    const { client } = setup();
    const url = new URL(await client.buildLogoutUrl());
    assert.equal(url.origin + url.pathname, 'https://tenant.example.test/oidc/logout');
    assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'http://localhost:5173/login');
    assert.equal(url.searchParams.get('client_id'), TEST_CLIENT_ID);
  });

  it('logout sin end_session_endpoint: /v2/logout en el origen del emisor configurado', async () => {
    const { client } = setup({ endSession: false });
    const url = new URL(await client.buildLogoutUrl());
    assert.equal(url.origin + url.pathname, 'https://tenant.example.test/v2/logout');
    assert.equal(url.searchParams.get('returnTo'), 'http://localhost:5173/login');
    assert.equal(url.searchParams.get('client_id'), TEST_CLIENT_ID);
  });
});

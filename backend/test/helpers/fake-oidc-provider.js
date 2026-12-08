import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

import { customFetch } from 'openid-client';

/**
 * Proveedor OIDC simulado, SOLO para pruebas: responde en memoria a las
 * peticiones de openid-client mediante `customFetch` (sin red). Publica el
 * documento de descubrimiento, las claves JWKS y un token endpoint que:
 * - exige client_secret_post con las credenciales configuradas;
 * - comprueba el code_verifier contra el code_challenge S256 del código;
 * - consume cada código una sola vez;
 * - devuelve un ID token RS256 firmado con su clave (o con otra, si se pide).
 *
 * No sustituye la integración real: la aplicación usa openid-client contra
 * Auth0; aquí solo se cambia el transporte HTTP.
 */
export const TEST_ISSUER = 'https://tenant.example.test/';
export const TEST_CLIENT_ID = 'test-client-id';
export const TEST_CLIENT_SECRET = 'test-client-secret';
export const TEST_ORIGIN = 'http://localhost:5173';

const b64url = (value) => Buffer.from(value).toString('base64url');

function newKey(kid) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}

function signJwt(payload, key) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: key.kid }));
  const body = b64url(JSON.stringify(payload));
  const signature = sign('sha256', Buffer.from(`${header}.${body}`), key.privateKey).toString('base64url');
  return `${header}.${body}.${signature}`;
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeOidcProvider({ issuer = TEST_ISSUER, endSession = true } = {}) {
  const key = newKey('key-1');
  const rogueKey = newKey('key-1'); // mismo kid, otra clave: firma inválida
  const codes = new Map();
  const state = { discoveryFails: false, tokenRequests: 0, discoveryRequests: 0 };
  const base = issuer.replace(/\/$/, '');

  const metadata = {
    issuer,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/oauth/token`,
    jwks_uri: `${base}/.well-known/jwks.json`,
    response_types_supported: ['code'],
    id_token_signing_alg_values_supported: ['RS256'],
    code_challenge_methods_supported: ['S256'],
    ...(endSession && { end_session_endpoint: `${base}/oidc/logout` }),
  };

  /**
   * Simula que el usuario se autenticó en el proveedor para la petición de
   * autorización `authorizationUrl`. Devuelve el código emitido.
   * `overrides` modifica los claims o la firma del ID token.
   */
  function authorize(authorizationUrl, { sub = 'auth0|user-1', name = 'Ana Admin', nickname, nonce, aud, iss, signWith, exp } = {}) {
    const url = new URL(authorizationUrl);
    const code = randomBytes(16).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: iss ?? issuer,
      sub,
      aud: aud ?? TEST_CLIENT_ID,
      iat: now,
      exp: exp ?? now + 300,
      nonce: nonce ?? url.searchParams.get('nonce'),
      ...(name !== null && { name }),
      ...(nickname !== undefined && { nickname }),
    };
    codes.set(code, {
      challenge: url.searchParams.get('code_challenge'),
      redirectUri: url.searchParams.get('redirect_uri'),
      idToken: signJwt(claims, signWith === 'rogue' ? rogueKey : key),
    });
    return code;
  }

  async function handle(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const href = url.href;
    if (href === `${base}/.well-known/openid-configuration`) {
      state.discoveryRequests += 1;
      if (state.discoveryFails) throw new TypeError('fetch failed');
      return json(200, metadata);
    }
    if (href === metadata.jwks_uri) return json(200, { keys: [key.jwk] });
    if (href === metadata.token_endpoint && init.method === 'POST') {
      state.tokenRequests += 1;
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : init.body.toString());
      if (form.get('client_id') !== TEST_CLIENT_ID || form.get('client_secret') !== TEST_CLIENT_SECRET) {
        return json(401, { error: 'invalid_client' });
      }
      const entry = codes.get(form.get('code'));
      codes.delete(form.get('code'));
      if (!entry || form.get('grant_type') !== 'authorization_code' || form.get('redirect_uri') !== entry.redirectUri) {
        return json(400, { error: 'invalid_grant' });
      }
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (challenge !== entry.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE' });
      return json(200, { access_token: 'opaque-access-token', token_type: 'Bearer', expires_in: 60, id_token: entry.idToken });
    }
    return json(404, { error: 'not_found' });
  }

  return { issuer, metadata, authorize, handle, state, discoveryOptions: { [customFetch]: handle } };
}

/** Configuración de autenticación válida para las pruebas (como la de loadAuthConfig). */
export function testAuthConfig(overrides = {}) {
  return {
    configured: true,
    issuer: new URL(TEST_ISSUER),
    clientId: TEST_CLIENT_ID,
    clientSecret: TEST_CLIENT_SECRET,
    callbackUrl: new URL(`${TEST_ORIGIN}/auth/callback`),
    postLogoutRedirectUrl: `${TEST_ORIGIN}/login`,
    secureCookies: false,
    ...overrides,
  };
}

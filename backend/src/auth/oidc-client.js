import * as oidc from 'openid-client';

import { OIDC_SCOPE } from '../config/auth-config.js';
import { looksLikeEmail } from '../validation/user-account.validation.js';

/**
 * Cliente OIDC del backend (patrón BFF) sobre openid-client 6.x.
 *
 * - Descubrimiento perezoso del emisor (/.well-known/openid-configuration) la
 *   primera vez que se necesita; si falla, el siguiente intento lo repite.
 * - Authorization Code + PKCE (S256), state y nonce. Autenticación del cliente
 *   en el token endpoint: client_secret_post (predeterminado de openid-client y
 *   de las Regular Web Applications de Auth0).
 * - authorizationCodeGrant valida el state, intercambia el código con el
 *   code_verifier y valida el ID token: iss, aud, exp, iat, azp y nonce. Además
 *   se activan las comprobaciones de firma (enableNonRepudiationChecks): la
 *   firma del ID token se verifica con las claves JWKS publicadas por el emisor.
 * - Los tokens recibidos NO se conservan: solo se devuelven issuer, subject y
 *   nombre visible de los claims ya verificados.
 *
 * `discoveryOptions` permite a las pruebas inyectar un fetch simulado
 * ([oidc.customFetch]); la aplicación no lo usa.
 */
export function createOidcClient(config, { discoveryOptions } = {}) {
  let configurationPromise = null;

  function getConfiguration() {
    if (!configurationPromise) {
      configurationPromise = oidc
        .discovery(config.issuer, config.clientId, config.clientSecret, undefined, discoveryOptions)
        .then((configuration) => {
          oidc.enableNonRepudiationChecks(configuration);
          return configuration;
        })
        .catch((error) => {
          configurationPromise = null;
          throw error;
        });
    }
    return configurationPromise;
  }

  /** Valores aleatorios de una transacción de inicio de sesión. */
  async function createLoginRequest() {
    const codeVerifier = oidc.randomPKCECodeVerifier();
    return {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      codeVerifier,
      codeChallenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
    };
  }

  /** URL del authorization endpoint. code_verifier nunca va en la URL; solo su challenge S256. */
  async function buildAuthorizationUrl({ state, nonce, codeChallenge }) {
    const configuration = await getConfiguration();
    return oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: config.callbackUrl.href,
      scope: OIDC_SCOPE,
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
  }

  /**
   * Completa el inicio de sesión. `query` es la cadena de consulta recibida en
   * /auth/callback; la URL actual se reconstruye sobre la AUTH0_CALLBACK_URL
   * configurada (nunca con Host ni X-Forwarded-Host).
   * @returns {Promise<{ issuer: string, subject: string, name: string|null }>}
   */
  async function completeLogin(query, { state, nonce, codeVerifier }) {
    const configuration = await getConfiguration();
    const currentUrl = new URL(config.callbackUrl.href);
    currentUrl.search = query;
    const tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: codeVerifier,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims || typeof claims.iss !== 'string' || typeof claims.sub !== 'string') {
      throw new Error('El ID token no contiene iss y sub.');
    }
    // `name`, o `nickname` si `name` falta o es un email (Auth0 usa el email
    // como `name` de los usuarios de base de datos sin nombre).
    const name = [claims.name, claims.nickname].find((v) => typeof v === 'string' && v.trim() !== '' && !looksLikeEmail(v)) ?? null;
    return { issuer: claims.iss, subject: claims.sub, name };
  }

  /**
   * URL de cierre de sesión del proveedor, con destino fijo
   * (postLogoutRedirectUrl, registrada en Allowed Logout URLs).
   * - RP-Initiated Logout (end_session_endpoint del descubrimiento) si existe.
   * - Si no: endpoint oficial de Auth0 /v2/logout en el MISMO origen que el
   *   emisor configurado (nunca un dominio arbitrario).
   * Sin id_token_hint (no se guardan tokens): Auth0 puede pedir confirmación.
   */
  async function buildLogoutUrl() {
    const configuration = await getConfiguration();
    if (configuration.serverMetadata().end_session_endpoint) {
      return oidc.buildEndSessionUrl(configuration, { post_logout_redirect_uri: config.postLogoutRedirectUrl }).href;
    }
    const url = new URL('/v2/logout', config.issuer.origin);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('returnTo', config.postLogoutRedirectUrl);
    return url.href;
  }

  return Object.freeze({ createLoginRequest, buildAuthorizationUrl, completeLogin, buildLogoutUrl });
}

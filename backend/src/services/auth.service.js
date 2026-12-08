import { safeReturnTo } from '../auth/return-to.js';

/**
 * Orquestación del inicio y cierre de sesión (patrón BFF). Las rutas HTTP solo
 * traducen cookies y redirecciones; aquí se decide el resultado.
 *
 * Resultados de error (código público, se muestra en /login?error=…):
 * - not_configured: faltan las variables AUTH0_* (solo fuera de producción).
 * - provider_unavailable: no se pudo contactar con el proveedor.
 * - auth_failed: transacción ausente, caducada o reutilizada; state, nonce,
 *   PKCE o ID token inválidos; error devuelto por el proveedor.
 * - not_registered: identidad válida sin UserAccount (no hay alta automática).
 * - account_disabled: UserAccount con active = false.
 * - unavailable: base de datos o límites de sesión no disponibles.
 *
 * Los registros incluyen solo el código o el nombre del error: nunca tokens,
 * códigos de autorización, identificadores de sesión ni datos de la cuenta.
 */
export const AUTH_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: 'not_configured',
  PROVIDER_UNAVAILABLE: 'provider_unavailable',
  AUTH_FAILED: 'auth_failed',
  NOT_REGISTERED: 'not_registered',
  ACCOUNT_DISABLED: 'account_disabled',
  UNAVAILABLE: 'unavailable',
});
const E = AUTH_ERROR_CODES;

function errorLabel(error) {
  return error?.code ?? error?.name ?? 'Error';
}

export function createAuthService({ oidcClient, accountService, sessionStore, loginTransactions, logger = console }) {
  const fail = (reason) => ({ kind: 'error', reason });

  async function startLogin(rawReturnTo) {
    if (!oidcClient) return fail(E.NOT_CONFIGURED);
    const returnTo = safeReturnTo(rawReturnTo);
    let request;
    let url;
    try {
      request = await oidcClient.createLoginRequest();
      url = await oidcClient.buildAuthorizationUrl(request);
    } catch (error) {
      logger.error(`[auth] No se pudo preparar el inicio de sesión (${errorLabel(error)}).`);
      return fail(E.PROVIDER_UNAVAILABLE);
    }
    let transactionId;
    try {
      transactionId = loginTransactions.create({ state: request.state, nonce: request.nonce, codeVerifier: request.codeVerifier, returnTo });
    } catch (error) {
      logger.error(`[auth] Inicio de sesión rechazado (${errorLabel(error)}).`);
      return fail(E.UNAVAILABLE);
    }
    return { kind: 'redirect', url: url.href, transactionId };
  }

  /**
   * @param {{ transactionId?: string, query: string, previousSessionId?: string }} input
   *   query: cadena de consulta recibida en /auth/callback (con «?»).
   */
  async function completeLogin({ transactionId, query, previousSessionId }) {
    if (!oidcClient) return fail(E.NOT_CONFIGURED);

    // Un solo uso: la transacción se elimina aunque el resto falle.
    const transaction = loginTransactions.take(transactionId);
    if (!transaction) return fail(E.AUTH_FAILED);
    if (new URLSearchParams(query).get('state') !== transaction.state) return fail(E.AUTH_FAILED);

    let identity;
    try {
      identity = await oidcClient.completeLogin(query, transaction);
    } catch (error) {
      logger.warn(`[auth] Callback OIDC rechazado (${errorLabel(error)}).`);
      return fail(E.AUTH_FAILED);
    }

    let account;
    try {
      account = await accountService.findByIdentity({ issuer: identity.issuer, subject: identity.subject });
    } catch (error) {
      logger.error(`[auth] No se pudo consultar la cuenta (${errorLabel(error)}).`);
      return fail(E.UNAVAILABLE);
    }
    if (!account) return fail(E.NOT_REGISTERED);
    if (account.active !== true) return fail(E.ACCOUNT_DISABLED);

    try {
      await accountService.refreshDisplayName(account, identity.name);
    } catch (error) {
      // El nombre visible es secundario: el inicio de sesión continúa con el registrado.
      logger.warn(`[auth] No se pudo actualizar displayName (${errorLabel(error)}).`);
    }

    // Rotación: cualquier sesión anterior de este navegador deja de valer.
    sessionStore.destroy(previousSessionId);
    let session;
    try {
      session = sessionStore.create(account.id);
    } catch (error) {
      logger.error(`[auth] No se pudo crear la sesión (${errorLabel(error)}).`);
      return fail(E.UNAVAILABLE);
    }
    return { kind: 'session', sessionId: session.id, returnTo: transaction.returnTo };
  }

  /**
   * Destruye la sesión local SIEMPRE y devuelve la URL de cierre del proveedor
   * (o null si no está configurado o no responde).
   */
  async function logout(sessionId) {
    sessionStore.destroy(sessionId);
    if (!oidcClient) return { logoutUrl: null };
    try {
      return { logoutUrl: await oidcClient.buildLogoutUrl() };
    } catch (error) {
      logger.warn(`[auth] No se pudo obtener la URL de cierre del proveedor (${errorLabel(error)}).`);
      return { logoutUrl: null };
    }
  }

  return Object.freeze({ startLogin, completeLogin, logout });
}

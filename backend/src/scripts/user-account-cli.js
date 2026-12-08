import { parseArgs } from 'node:util';

import { ConflictError, ValidationError } from '../errors/http-errors.js';
import { validateCreateUserAccountInput, validateIssuer } from '../validation/user-account.validation.js';

/**
 * Lógica del script `npm run users:create` (sin E/S propia: recibe el emisor,
 * la fábrica del servicio y las funciones de salida, para poder probarla).
 *
 *   npm run users:create -- --subject "auth0|…" --role admin --display-name "Administrador MapaTI" [--apply]
 *
 * - El issuer NO se acepta por línea de comandos: sale de AUTH0_ISSUER.
 * - Sin --apply: simulación. Valida la entrada y muestra la operación, sin
 *   conectar con Neo4j ni escribir.
 * - Con --apply: registra la cuenta (runWrite). Una identidad ya registrada se
 *   informa como conflicto, sin duplicar ni cambiar su rol.
 * - Con --apply, antes de conectar comprueba que el backend local NO responde
 *   (GET /api/health en el puerto configurado). Si responde, se niega a
 *   escribir: dos procesos con colas de escritura distintas eludirían la
 *   serialización de la cola global (modelo v0.3, 6.9).
 * - No muestra secretos: solo issuer, subject, nombre, rol y el id creado.
 */
export const CLI_USAGE = 'Uso: npm run users:create -- --subject "<sub de Auth0>" --role <admin|operator|viewer> --display-name "<nombre>" [--apply]';

export function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      subject: { type: 'string' },
      role: { type: 'string' },
      'display-name': { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  return { subject: values.subject, role: values.role, displayName: values['display-name'], apply: values.apply };
}

/**
 * @param {object} deps
 * @param {string[]} deps.argv
 * @param {string|undefined} deps.issuer Valor de AUTH0_ISSUER.
 * @param {() => Promise<{ service: object, close: () => Promise<void> }>} deps.openService
 *   Solo se llama con --apply.
 * @param {() => Promise<boolean>} deps.isBackendRunning ¿Responde el backend local? Solo con --apply.
 * @param {(line: string) => void} deps.log
 * @param {(line: string) => void} deps.error
 * @returns {Promise<number>} código de salida.
 */
export async function runCreateUserAccount({ argv, issuer, openService, isBackendRunning, log, error }) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (e) {
    error(`[users:create] Argumentos no válidos (${e.code ?? e.name}).`);
    error(CLI_USAGE);
    return 2;
  }

  let input;
  try {
    const normalizedIssuer = new URL(validateIssuer(issuer ?? '')).href;
    input = validateCreateUserAccountInput({ issuer: normalizedIssuer, subject: args.subject, displayName: args.displayName, role: args.role });
  } catch (e) {
    const message = e instanceof ValidationError ? e.message : 'Entrada no válida.';
    error(`[users:create] ${issuer ? message : 'AUTH0_ISSUER no está configurado en backend/.env.'}`);
    error(CLI_USAGE);
    return 2;
  }

  log(`[users:create] Operación: registrar UserAccount activa`);
  log(`[users:create]   issuer:      ${input.issuer}`);
  log(`[users:create]   subject:     ${input.subject}`);
  log(`[users:create]   displayName: ${input.displayName}`);
  log(`[users:create]   role:        ${input.role}`);

  if (!args.apply) {
    log('[users:create] Simulación: no se ha conectado con Neo4j ni se ha escrito nada. Repita con --apply para registrar la cuenta.');
    return 0;
  }

  log('[users:create] Recuerde: el backend debe estar DETENIDO (una sola cola de escritura).');
  if (await isBackendRunning()) {
    error('[users:create] El backend está en ejecución. Deténgalo y repita la orden: no se ha escrito nada.');
    return 1;
  }
  let opened;
  try {
    opened = await openService();
    const account = await opened.service.createAccount(input);
    log(`[users:create] Cuenta registrada: id ${account.id}, rol ${account.role}.`);
    return 0;
  } catch (e) {
    if (e instanceof ConflictError || e instanceof ValidationError) {
      error(`[users:create] ${e.message}`);
      return 1;
    }
    // Solo el código o el nombre: el mensaje del driver puede incluir el host.
    error(`[users:create] Error al registrar la cuenta (${e.code ?? e.name}).`);
    return 1;
  } finally {
    await opened?.close();
  }
}

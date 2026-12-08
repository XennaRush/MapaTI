import { ValidationError } from '../errors/http-errors.js';
import { isUuid } from './element.validation.js';

/**
 * Validación de UserAccount (modelo v0.4, docs/modelo-datos/modelo-grafo-v0.4.md).
 * Funciones puras: no acceden a Neo4j.
 *
 * La identidad externa es el par (issuer, subject); el email nunca identifica
 * una cuenta y no se almacena. Tampoco se almacenan contraseñas ni tokens.
 */

/** Roles de MapaTI (propiedad de MapaTI, no del proveedor). */
export const USER_ROLES = Object.freeze(['admin', 'operator', 'viewer']);
const ROLES = new Set(USER_ROLES);

export const SUBJECT_MAX_LENGTH = 255;
export const DISPLAY_NAME_MAX_LENGTH = 100;
export const ISSUER_MAX_LENGTH = 255;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function requireText(value, field, max) {
  if (typeof value !== 'string') throw new ValidationError(`${field} debe ser texto.`);
  const text = value.trim();
  if (text === '') throw new ValidationError(`${field} es obligatorio.`);
  if (text.length > max) throw new ValidationError(`${field} no puede superar ${max} caracteres.`);
  if (CONTROL_CHARS.test(text)) throw new ValidationError(`${field} contiene caracteres no permitidos.`);
  return text;
}

/** Emisor OIDC: URL https (la del tenant configurado). */
export function validateIssuer(value) {
  const issuer = requireText(value, 'issuer', ISSUER_MAX_LENGTH);
  let url;
  try {
    url = new URL(issuer);
  } catch {
    throw new ValidationError('issuer debe ser una URL https.');
  }
  if (url.protocol !== 'https:') throw new ValidationError('issuer debe ser una URL https.');
  return issuer;
}

/** Sujeto del proveedor (claim `sub`, p. ej. auth0|…). Sin espacios. */
export function validateSubject(value) {
  const subject = requireText(value, 'subject', SUBJECT_MAX_LENGTH);
  if (/\s/.test(subject)) throw new ValidationError('subject no puede contener espacios.');
  return subject;
}

export function validateDisplayName(value) {
  const displayName = requireText(value, 'displayName', DISPLAY_NAME_MAX_LENGTH);
  if (looksLikeEmail(displayName)) throw new ValidationError('displayName no puede ser una dirección de email.');
  return displayName;
}

export function validateRole(value) {
  if (typeof value !== 'string' || !ROLES.has(value)) {
    throw new ValidationError(`role debe ser uno de: ${USER_ROLES.join(', ')}.`);
  }
  return value;
}

export function validateUserAccountId(value) {
  if (!isUuid(value)) throw new ValidationError('El id de la cuenta no es válido.');
  return value.toLowerCase();
}

/** Datos para registrar una cuenta (solo el script CLI). */
export function validateCreateUserAccountInput(input) {
  return {
    issuer: validateIssuer(input?.issuer),
    subject: validateSubject(input?.subject),
    displayName: validateDisplayName(input?.displayName),
    role: validateRole(input?.role),
  };
}

/**
 * ¿Parece una dirección de email? Auth0 rellena el claim `name` de los
 * usuarios de base de datos con su email cuando no tienen nombre: no debe
 * llegar a displayName (el modelo v0.4 no almacena email).
 */
export function looksLikeEmail(value) {
  return typeof value === 'string' && /[^\s@]+@[^\s@]+/.test(value);
}

/**
 * Nombre visible a partir de un claim verificado del proveedor: se recorta,
 * se eliminan caracteres de control y se limita la longitud. Devuelve null si
 * no queda texto o si parece un email (entonces se conserva el nombre registrado).
 */
export function displayNameFromClaim(value) {
  if (typeof value !== 'string' || looksLikeEmail(value)) return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, DISPLAY_NAME_MAX_LENGTH).trim();
  return text === '' ? null : text;
}

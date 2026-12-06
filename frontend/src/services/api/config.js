/**
 * URL base de la API, desde VITE_API_BASE_URL (ver frontend/.env.example).
 * Se normaliza sin barras finales. Devuelve null si falta o no es una URL
 * http(s) válida: el cliente lo informa como error de configuración.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {string|null}
 */
export function getApiBaseUrl(env = import.meta.env) {
  const raw = env?.VITE_API_BASE_URL?.trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return raw.replace(/\/+$/, '');
}

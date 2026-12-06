/**
 * Lectura común de los parámetros de consulta de los listados (Elements,
 * Incidents y Technicians). Acumula los problemas en `problems` para informarlos todos en un
 * solo mensaje, con las mismas reglas en todos los listados:
 * - Un parámetro repetido llega como array: error.
 * - Un valor vacío o en blanco se trata como ausente.
 * - Enteros positivos en notación decimal estricta (sin signo, ceros iniciales,
 *   decimales ni exponentes) y seguros en JavaScript.
 * - Enumerados: valor exacto del catálogo (minúsculas, sin recortar).
 */

/** Entero positivo en notación decimal estricta. */
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;

/**
 * @param {Record<string, unknown>} query  req.query ya comprobado como objeto plano.
 * @param {string[]} problems              lista donde se acumulan los problemas.
 */
export function createQueryReader(query, problems) {
  /** Valor de un parámetro admitido: undefined si está ausente o en blanco. */
  const read = (name) => {
    const value = query[name];
    if (value === undefined) return undefined;
    if (typeof value !== 'string') {
      problems.push(`${name} no puede repetirse`);
      return undefined;
    }
    return value.trim() === '' ? undefined : value;
  };

  const readPositiveInteger = (name, fallback) => {
    const value = read(name);
    if (value === undefined) return fallback;
    if (!POSITIVE_INTEGER_PATTERN.test(value) || !Number.isSafeInteger(Number(value))) {
      problems.push(`${name} debe ser un entero positivo`);
      return fallback;
    }
    return Number(value);
  };

  const readEnum = (name, allowed) => {
    const value = read(name);
    if (value === undefined) return null;
    if (!allowed.includes(value)) {
      problems.push(`${name} debe ser uno de: ${allowed.join(', ')}`);
      return null;
    }
    return value;
  };

  /** Texto de búsqueda recortado; longitud máxima en puntos de código Unicode. */
  const readSearch = (name, maxLength) => {
    let value = read(name) ?? null;
    if (value !== null) {
      value = value.trim();
      if ([...value].length > maxLength) {
        problems.push(`${name} no puede superar ${maxLength} caracteres`);
      }
    }
    return value;
  };

  return { read, readPositiveInteger, readEnum, readSearch };
}

/**
 * page y limit con sus límites, y el desplazamiento resultante.
 * @returns {{ page: number, limit: number, skip: number }}
 */
export function readPagination(reader, problems, { defaultPage, defaultLimit, maxLimit }) {
  const page = reader.readPositiveInteger('page', defaultPage);
  const limit = reader.readPositiveInteger('limit', defaultLimit);
  if (limit > maxLimit) {
    problems.push(`limit no puede ser mayor que ${maxLimit}`);
  }
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

/** Comprueba, después del resto de validaciones, que el desplazamiento es representable. */
export function checkSkip(skip, problems) {
  if (problems.length === 0 && !Number.isSafeInteger(skip)) {
    problems.push('page es demasiado grande');
  }
}

/** UUID en forma canónica (8-4-4-4-12 hexadecimales), sin distinguir mayúsculas. Es el formato de los `id` de la API. */
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value) => typeof value === 'string' && UUID_PATTERN.test(value);

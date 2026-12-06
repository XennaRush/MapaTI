import { ELEMENT_EDITABLE_FIELDS, ELEMENT_KINDS } from '../../services/api/contracts.js';

/**
 * Lógica del formulario de Element (alta y edición). Funciones puras.
 *
 * El backend es la autoridad (backend/src/validation/element.validation.js).
 * Aquí solo se ayuda al usuario con las reglas que el backend documenta:
 * - name: obligatorio, texto no vacío tras recortar.
 * - kind: obligatorio, valor exacto del catálogo.
 * - description, location: opcionales; vacío o en blanco = sin valor.
 * El backend no define longitudes máximas (ni el modelo v0.3), así que el
 * formulario no las inventa: el único límite es el del cuerpo (100 kB → 413),
 * cuyo mensaje se muestra como cualquier otro error del servidor.
 */

/** @typedef {{ name: string, kind: string, description: string, location: string }} ElementFormValues */

/** @returns {ElementFormValues} */
export function emptyFormValues() {
  return { name: '', kind: '', description: '', location: '' };
}

/** Valores del formulario a partir de un elemento (los opcionales ausentes son ''). */
export function formValuesFromElement(element) {
  return {
    name: element.name ?? '',
    kind: element.kind ?? '',
    description: element.description ?? '',
    location: element.location ?? '',
  };
}

/** Valores normalizados como los guardaría el backend (recorte de espacios). */
function normalized(values) {
  return {
    name: values.name.trim(),
    kind: values.kind,
    description: values.description.trim(),
    location: values.location.trim(),
  };
}

/**
 * Comprobación previa al envío. Devuelve los errores por campo ({} si no hay).
 * @returns {Partial<Record<keyof ElementFormValues, string>>}
 */
export function validateFormValues(values) {
  const errors = {};
  if (values.name.trim() === '') errors.name = 'El nombre es obligatorio.';
  if (values.kind === '') errors.kind = 'Selecciona un tipo.';
  else if (!ELEMENT_KINDS.includes(values.kind)) errors.kind = 'Selecciona un tipo de la lista.';
  return errors;
}

/**
 * Cuerpo de POST /api/elements: name y kind, y los opcionales solo si tienen
 * contenido (el backend no almacena vacíos). Nunca incluye id, status ni fechas.
 */
export function buildCreatePayload(values) {
  const v = normalized(values);
  const payload = { name: v.name, kind: v.kind };
  if (v.description !== '') payload.description = v.description;
  if (v.location !== '') payload.location = v.location;
  return payload;
}

/**
 * Cuerpo de PATCH /api/elements/:id: solo los campos que cambian respecto al
 * elemento guardado. Un opcional que se vacía se envía como null, que el
 * backend interpreta como «eliminar la propiedad». {} significa «sin cambios»
 * (el backend lo rechazaría con 400, así que no se envía).
 */
export function buildUpdatePayload(element, values) {
  const before = normalized(formValuesFromElement(element));
  const after = normalized(values);
  const changes = {};
  for (const field of ELEMENT_EDITABLE_FIELDS) {
    if (after[field] === before[field]) continue;
    const optional = field === 'description' || field === 'location';
    changes[field] = optional && after[field] === '' ? null : after[field];
  }
  return changes;
}

/** ¿Difieren los valores, una vez normalizados? (cambios sin guardar) */
export function hasFormChanges(initialValues, values) {
  const a = normalized(initialValues);
  const b = normalized(values);
  return ELEMENT_EDITABLE_FIELDS.some((field) => a[field] !== b[field]);
}

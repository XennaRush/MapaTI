import {
  relationshipKeys,
  useCreateConnection,
  useCreateDependency,
  useDeleteConnection,
  useDeleteDependency,
} from './useRelationships.js';

/**
 * Textos y operaciones de cada tipo de relación. DEPENDS_ON y CONNECTED_TO
 * usan lenguaje y símbolos distintos:
 * - DEPENDS_ON es dirigida (→): el elemento actual DEPENDE DEL requerido.
 * - CONNECTED_TO no es dirigida (↔): los dos elementos ESTÁN CONECTADOS; el
 *   orden de almacenamiento de los UUID nunca se muestra ni se interpreta.
 */
export const DEPENDENCY = Object.freeze({
  type: 'DEPENDS_ON',
  icon: 'arrowRight',
  useCreate: useCreateDependency,
  useDelete: useDeleteDependency,
  /** Listado del elemento actual que contiene las filas de esta sección. */
  listKey: relationshipKeys.dependencies,
  listItems: (data) => data?.dependsOn,
  /** El actual es siempre el dependiente; el otro, el requerido. */
  vars: (current, other) => ({ dependentId: current.id, requiredId: other.id }),
  symbolLabel: 'depende de',
  relatedLabel: 'Ya es dependencia',
  add: {
    open: 'Agregar dependencia',
    title: 'Agregar dependencia',
    pickerLabel: 'Elemento requerido',
    intro: (current) => (
      <>Elige el elemento que <strong>{current.name}</strong> necesita para funcionar. El elemento actual dependerá del elemento seleccionado.</>
    ),
    preview: (current, other) => `«${current.name}» dependerá de «${other.name}».`,
    note: 'El backend rechaza las dependencias duplicadas y las que formarían un ciclo.',
    submit: 'Agregar dependencia',
    pending: 'Agregando…',
    done: (current, other) => `«${current.name}» depende ahora de «${other.name}».`,
    failed: 'No se pudo agregar la dependencia.',
    unconfirmed: 'No se pudo confirmar si la dependencia se agregó.',
  },
  remove: {
    action: (other) => `Eliminar la dependencia de «${other.name}»`,
    title: '¿Eliminar la dependencia?',
    body: (current, other) => (
      <>
        <p><strong>{current.name}</strong> dejará de depender de <strong>{other.name}</strong>.</p>
        <p>Solo se elimina la relación DEPENDS_ON: ninguno de los dos elementos se elimina ni cambia de estado.</p>
      </>
    ),
    confirm: 'Eliminar dependencia',
    pending: 'Eliminando…',
    done: (current, other) => `«${current.name}» ya no depende de «${other.name}».`,
    failed: 'No se pudo eliminar la dependencia.',
    unconfirmed: 'No se pudo confirmar si la dependencia se eliminó.',
  },
});

export const CONNECTION = Object.freeze({
  type: 'CONNECTED_TO',
  icon: 'arrowsLeftRight',
  useCreate: useCreateConnection,
  useDelete: useDeleteConnection,
  listKey: relationshipKeys.connections,
  listItems: (data) => data?.connections,
  vars: (current, other) => ({ elementId: current.id, otherId: other.id }),
  symbolLabel: 'conectado con',
  relatedLabel: 'Ya conectado',
  add: {
    open: 'Agregar conexión',
    title: 'Agregar conexión',
    pickerLabel: 'Elemento a conectar',
    intro: (current) => (
      <>Conectar <strong>{current.name}</strong> con el elemento seleccionado. La conexión no tiene dirección y no implica dependencia.</>
    ),
    preview: (current, other) => `«${current.name}» y «${other.name}» quedarán conectados.`,
    note: 'Cada pareja de elementos admite una sola conexión.',
    submit: 'Conectar',
    pending: 'Conectando…',
    done: (current, other) => `«${current.name}» y «${other.name}» están conectados.`,
    failed: 'No se pudo crear la conexión.',
    unconfirmed: 'No se pudo confirmar si la conexión se creó.',
  },
  remove: {
    action: (other) => `Eliminar la conexión con «${other.name}»`,
    title: '¿Eliminar la conexión?',
    body: (current, other) => (
      <>
        <p>Se eliminará la conexión entre <strong>{current.name}</strong> y <strong>{other.name}</strong>.</p>
        <p>Solo se elimina la relación CONNECTED_TO: ninguno de los dos elementos se elimina ni cambia de estado.</p>
      </>
    ),
    confirm: 'Eliminar conexión',
    pending: 'Eliminando…',
    done: (current, other) => `Se eliminó la conexión entre «${current.name}» y «${other.name}».`,
    failed: 'No se pudo eliminar la conexión.',
    unconfirmed: 'No se pudo confirmar si la conexión se eliminó.',
  },
});

/** Resultado incierto (sin respuesta): nunca se presenta como fallo ni como éxito. */
export const UNCONFIRMED_DETAIL = 'La lista se ha vuelto a consultar, pero puede no reflejar todavía esta operación si el backend sigue procesándola. Compruébala de nuevo en unos instantes antes de repetirla.';
export const REFRESHED_DETAIL = 'Se han vuelto a consultar los datos actuales.';

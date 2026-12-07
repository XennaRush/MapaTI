import { ElementSearchPicker } from '../elements/ElementSearchPicker.jsx';

/**
 * Selección del elemento raíz del mapa (ElementSearchPicker: búsqueda por
 * nombre, paginada, sin descargar el inventario). SIN filtro de estado: se
 * puede explorar desde un elemento activo o inactivo.
 */
export function RootPicker({ onPick }) {
  return (
    <ElementSearchPicker
      title="Elige el elemento raíz"
      description="El mapa empieza solo con ese elemento. Después podrás explorar sus relaciones y las de sus vecinos, una a una."
      actionLabel="Explorar desde aquí"
      actionName={(element) => `Explorar desde «${element.name}» (${element.id})`}
      onPick={onPick}
    />
  );
}

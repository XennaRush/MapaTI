/**
 * Módulos de MapaTI en la navegación. `available` indica si la interfaz ya
 * existe; los no disponibles solo muestran una página informativa, sin datos.
 * `apiDoc` señala la documentación del backend, que sí está implementado.
 */
export const MODULES = Object.freeze([
  {
    key: 'dashboard',
    path: '/',
    label: 'Panel',
    icon: 'dashboard',
    available: true,
    summary: 'Resumen operativo: elementos, incidentes activos, carga de los técnicos y estado del backend y de Neo4j.',
  },
  {
    key: 'elements',
    path: '/elements',
    label: 'Elementos',
    icon: 'elements',
    available: true,
    summary: 'Inventario de la infraestructura: registro, consulta, edición, desactivación y reactivación de elementos, y gestión de sus dependencias y conexiones.',
  },
  {
    key: 'relationships',
    path: '/relationships',
    label: 'Relaciones',
    icon: 'relationships',
    available: true,
    summary: 'Mapa interactivo de dependencias (DEPENDS_ON) y conexiones (CONNECTED_TO), explorado paso a paso desde un elemento.',
    apiDoc: 'docs/arquitectura/api-relaciones.md',
  },
  {
    key: 'impact',
    path: '/impact',
    label: 'Análisis de impacto',
    icon: 'impact',
    available: true,
    summary: 'Elementos que dependen, directa o indirectamente, de un elemento que falla: resultado en listas y resaltado en el mapa de relaciones.',
    apiDoc: 'docs/arquitectura/api-impacto.md',
  },
  {
    key: 'incidents',
    path: '/incidents',
    label: 'Incidentes',
    icon: 'incidents',
    available: true,
    summary: 'Registro de incidentes sobre elementos, ciclo de vida (abierto, en curso, resuelto, cerrado) y asignación de técnicos activos.',
    apiDoc: 'docs/arquitectura/api-incidentes.md',
  },
  {
    key: 'technicians',
    path: '/technicians',
    label: 'Técnicos',
    icon: 'technicians',
    available: true,
    summary: 'Administración de técnicos: registro, consulta, edición, desactivación y reactivación. Un técnico inactivo conserva sus asignaciones.',
    apiDoc: 'docs/arquitectura/api-tecnicos.md',
  },
]);

export const moduleByKey = (key) => MODULES.find((m) => m.key === key);

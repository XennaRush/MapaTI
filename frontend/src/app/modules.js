/**
 * Módulos de MapaTI en la navegación. `available` indica si la interfaz ya
 * existe; los no disponibles solo muestran una página informativa, sin datos.
 * `apiDoc` señala la documentación del backend, que sí está implementado.
 * `permission` es el permiso (RBAC V1) necesario para ver el módulo: la
 * navegación solo muestra los módulos que la sesión puede abrir.
 */
export const MODULES = Object.freeze([
  {
    key: 'dashboard',
    path: '/',
    label: 'Panel',
    icon: 'dashboard',
    permission: 'dashboard:read',
    available: true,
    summary: 'Resumen operativo: elementos, incidentes activos, carga de los técnicos y estado del backend y de Neo4j.',
  },
  {
    key: 'elements',
    path: '/elements',
    label: 'Elementos',
    icon: 'elements',
    permission: 'elements:read',
    available: true,
    summary: 'Inventario de la infraestructura: registro, consulta, edición, desactivación y reactivación de elementos, y gestión de sus dependencias y conexiones.',
  },
  {
    key: 'relationships',
    path: '/relationships',
    label: 'Relaciones',
    icon: 'relationships',
    permission: 'elements:read',
    available: true,
    summary: 'Mapa interactivo de dependencias (DEPENDS_ON) y conexiones (CONNECTED_TO), explorado paso a paso desde un elemento.',
    apiDoc: 'docs/arquitectura/api-relaciones.md',
  },
  {
    key: 'impact',
    path: '/impact',
    label: 'Análisis de impacto',
    icon: 'impact',
    permission: 'impact:run',
    available: true,
    summary: 'Elementos que dependen, directa o indirectamente, de un elemento que falla: resultado en listas y resaltado en el mapa de relaciones.',
    apiDoc: 'docs/arquitectura/api-impacto.md',
  },
  {
    key: 'incidents',
    path: '/incidents',
    label: 'Incidentes',
    icon: 'incidents',
    permission: 'incidents:read',
    available: true,
    summary: 'Registro de incidentes sobre elementos, ciclo de vida (abierto, en curso, resuelto, cerrado) y asignación de técnicos activos.',
    apiDoc: 'docs/arquitectura/api-incidentes.md',
  },
  {
    key: 'technicians',
    path: '/technicians',
    label: 'Técnicos',
    icon: 'technicians',
    permission: 'technicians:read',
    available: true,
    summary: 'Administración de técnicos: registro, consulta, edición, desactivación y reactivación. Un técnico inactivo conserva sus asignaciones.',
    apiDoc: 'docs/arquitectura/api-tecnicos.md',
  },
  {
    key: 'audit',
    path: '/audit',
    label: 'Auditoría',
    icon: 'audit',
    permission: 'audit:read',
    available: true,
    summary: 'Registro de las operaciones de escritura y de los intentos denegados: quién, qué, cuándo y con qué resultado. Solo administradores.',
    apiDoc: 'docs/arquitectura/api-audit.md',
  },
]);

export const moduleByKey = (key) => MODULES.find((m) => m.key === key);

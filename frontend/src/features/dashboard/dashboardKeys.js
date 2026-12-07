/**
 * Claves de TanStack Query del panel operativo. Módulo propio y diminuto: lo
 * importan también las mutaciones de Elements, Incidents y Technicians (estas
 * dos, en fragmentos diferidos) para marcar el resumen como obsoleto sin
 * arrastrar el panel a sus fragmentos.
 */
export const dashboardKeys = Object.freeze({
  all: ['dashboard'],
  summary: ['dashboard', 'summary'],
});

/**
 * Marca el resumen como obsoleto tras una escritura que puede cambiar sus
 * métricas (o cuyo resultado se desconoce). Si el panel no está en pantalla,
 * no se pide nada: se vuelve a consultar al abrirlo. Si está en pantalla, una
 * sola petición (TanStack Query deduplica las invalidaciones simultáneas).
 */
export function invalidateDashboard(queryClient) {
  queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
}

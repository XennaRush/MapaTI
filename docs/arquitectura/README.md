# Arquitectura

Documentación de la arquitectura de MapaTI: el backend (API REST con Node.js + Express sobre Neo4j AuraDB), el frontend (React + Vite), su arquitectura operativa y las decisiones técnicas aprobadas. El modelo de datos está en `docs/modelo-datos/`. La arquitectura de seguridad está en `docs/seguridad/`: la autenticación (Authentication Foundation V1), la autorización por roles (RBAC V1) y la auditoría (Audit Trail V1) están implementadas en el código; quedan pendientes la configuración y prueba de Auth0 real y la migración en AuraDB.

## Documentos

| Documento | Contenido |
|---|---|
| `api-autenticacion.md` | Autenticación (Authentication Foundation V1): `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`, `GET /api/me`, protección de `/api` (`requireAuthenticated`), permisos por rol (`authorize`), mismo origen (CSRF), sesiones, cookies, configuración y limitaciones. |
| `api-audit.md` | Auditoría (Audit Trail V1): eventos registrados, garantías (misma transacción, fallo cerrado; `authz.denied` con fallo abierto), `GET /api/audit-events` (solo `admin`), esquema e interfaz `/audit`. |
| `cola-escritura.md` | Cola global de escritura (`writeQueue`) y helper común `runWrite`. |
| `api-elementos.md` | API de `Element`. |
| `api-relaciones.md` | API de `DEPENDS_ON` y `CONNECTED_TO`. |
| `api-incidentes.md` | API de `Incident`, `OCCURRED_ON` y `ASSIGNED_TO`. |
| `api-tecnicos.md` | API de `Technician`: registro, consulta, listado, edición (`PATCH`), desactivación y reactivación. |
| `api-impacto.md` | Análisis de impacto (`GET /api/elements/:id/impact`): solo lectura, recorre `DEPENDS_ON`. |
| `api-dashboard.md` | Panel operativo (`GET /api/dashboard/summary`): solo lectura, contrato, definición de las métricas, consultas Cypher, límites, sin datos personales, consistencia de lectura, validación en AuraDB (grafo vacío) y limitaciones. |
| `frontend.md` | Frontend: tecnologías, estructura, rutas, cliente HTTP, contratos consumidos, CORS, estilos, ejecución y pruebas. |
| `graph-explorer.md` | Explorador gráfico de la infraestructura (`/relationships`, V1): Cytoscape.js, transformación, dirección, expansión progresiva, caché, accesibilidad, consistencia y limitaciones. |
| `impact-analysis-ui.md` | Interfaz del análisis de impacto (V1): pantalla `/impact`, contrato consumido, resultados, truncamiento, overlay sobre el mapa (`impactId`), afectados fuera del mapa, caché, estados, accesibilidad y limitaciones. |
| `incidents-ui.md` | Interfaz de incidentes (V1): inventario, registro, detalle, edición, ciclo de vida, eliminación, asignación de técnicos activos, relación con elementos, impacto y mapa, caché, resultados ambiguos y limitaciones. |
| `technicians-ui.md` | Interfaz de administración de técnicos (V1): listado, registro, detalle, edición, desactivación y reactivación; `PATCH` del backend; integración con el selector de Incidentes; caché, errores, carga diferida y limitaciones. |

## Arquitectura operativa: una sola instancia del backend

**MapaTI debe ejecutarse con una sola instancia del backend Node.js.** Es la única configuración soportada (decisión arquitectónica; modelo v0.3, 6.9 y 10.3).

Implicaciones para cualquier entorno (desarrollo, pruebas o despliegue):

- **Una sola réplica** del backend.
- **Sin autoescalamiento horizontal.**
- **Sin Node.js Cluster** ni varios *workers* o procesos que compartan la misma base de datos.
- **Todas las escrituras de la aplicación pasan por el mismo proceso** y por su cola global `writeQueue` (vía `runWrite`).
- **Las sesiones de usuario viven en la memoria de ese proceso**: reiniciarlo cierra todas las sesiones, y una segunda instancia no las conocería (`api-autenticacion.md`).
- **El script de cuentas (`npm run users:create`) se ejecuta con el backend detenido**: tiene su propia cola de escritura, y se niega a escribir si el backend responde en el puerto configurado.
- **No se ejecutan varios procesos independientes del backend** contra la misma base de datos. Tampoco una segunda instancia «temporal» para pruebas sobre una base compartida.
- **Ningún otro servicio escribe directamente en Neo4j** sin respetar las mismas reglas de serialización. Las escrituras manuales (consola de Neo4j, scripts) quedan fuera de las garantías del backend. Si se hacen, deben revisarse después con las auditorías del modelo (sección 9).

### Por qué

`writeQueue` (`backend/src/infrastructure/write-queue.js`) es una cola **en memoria, local al proceso**, con concurrencia 1:

- **Lo que garantiza:** dentro de un proceso, las comprobaciones de integridad y la escritura de cada operación se ejecutan sin intercalarse con otra escritura del mismo proceso.
- **Lo que no es:** ni un mecanismo de coordinación distribuida ni un bloqueo global de Neo4j. Otro proceso tiene su propia cola y no ve la del primero.
- **Lo que no protege:** las escrituras hechas fuera del backend.

Varias reglas del modelo se cumplen **solo** gracias a esa serialización, porque Neo4j no tiene restricciones de cardinalidad de relaciones:

| Regla | Cómo la mantiene el backend | Restricción nativa de Neo4j |
|---|---|---|
| Exactamente una `OCCURRED_ON` por `Incident` (4.5) | El incidente y su relación se crean en una sola transacción; ninguna operación de la API modifica esa relación. | No. `element_id_unique` e `incident_id_unique` solo hacen único el `id`. |
| Como máximo una `ASSIGNED_TO` por `Incident` (4.4) | La reasignación borra la anterior y crea la nueva en una transacción, serializada por la cola. | No. |
| Transiciones de estado de `Incident` y `Technician` sin repeticiones | Lectura del estado y escritura protegida en una transacción, serializada por la cola. | No. |
| `DEPENDS_ON` sin ciclos ni duplicados (6.3, 6.4) | Comprobación y escritura en una transacción, serializada por la cola. | No. |
| `email` de `Technician` único (6.1) | Comprobación en la transacción **y** restricción `technician_email_unique`. | **Sí**: se mantiene también con varias instancias. |

### Qué ocurre si no se respeta

Comprobado en AuraDB (`MapaTI-Development`, campaña del 2026-12-06) con dos instancias del backend sobre la misma base, fuera de la configuración soportada:

- dos `start` simultáneos del mismo incidente se aplicaron **ambos** (200 y 200);
- dos asignaciones simultáneas de técnicos distintos dejaron **dos `ASSIGNED_TO`** en el mismo incidente (5 de 5 rondas).

En la misma campaña, con **una** instancia, las mismas pruebas de concurrencia cumplieron las reglas. Detalle en `api-incidentes.md` («Concurrencia») y `api-tecnicos.md` («Validación en AuraDB»).

Soportar varias instancias exigiría un rediseño de las escrituras (bloqueos en la base o coordinación distribuida). Está fuera del alcance de la versión actual.

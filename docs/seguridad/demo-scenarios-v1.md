# Escenarios de demostración V1: autenticación, roles y auditoría

**Estado:** guion preparado. Los resultados esperados están verificados con las pruebas automatizadas (proveedor OIDC simulado y dobles de Neo4j) y en el navegador contra la compilación de producción con un backend simulado. **Todavía no se han ejecutado contra Auth0 real ni contra AuraDB.** Antes de la demostración hace falta:

1. Configurar Auth0 (`auth0-setup-v1.md`).
2. Ejecutar `npm run db:init` en AuraDB (restricciones de `UserAccount` y `AuditEvent`, índices de auditoría).
3. Crear las tres cuentas con `npm run users:create` (la primera debe ser `admin`).

Referencias: `permissions-matrix-v1.md` (permisos), `docs/arquitectura/api-audit.md` (auditoría), `docs/arquitectura/api-autenticacion.md` (sesión).

## Cuentas de la demostración

| Cuenta | Rol | Para qué sirve en la demo |
|---|---|---|
| Admin | `admin` | Todo, incluida la eliminación de incidentes, la gestión de técnicos y la auditoría. |
| Operador | `operator` | Operación diaria: elementos, relaciones e incidentes; ve el email de los técnicos. |
| Consulta | `viewer` | Solo lectura; no ve emails ni la salud de Neo4j. |

## 1. Administrador (`admin`)

| # | Pantalla | Acción | Endpoint | Resultado esperado |
|---|---|---|---|---|
| A1 | `/login` | Iniciar sesión | `GET /auth/login` → Auth0 → `GET /auth/callback` | Entra en el panel; la barra lateral incluye **Auditoría**. |
| A2 | Panel `/` | Ver estado del sistema | `GET /api/health/neo4j` | Tarjeta «Base de datos Neo4j» e indicador Neo4j en la barra superior. |
| A3 | `/technicians/new` | Registrar un técnico con email | `POST /api/technicians` | 201; el técnico aparece con su email. Evento `technician.created` (sin email). |
| A4 | `/incidents/:id` | Eliminar un incidente abierto | `DELETE /api/incidents/:id` | 204; evento `incident.deleted`. |
| A5 | `/audit` | Consultar el registro | `GET /api/audit-events` | Eventos de A3 y A4 (más recientes primero) con el nombre del admin, acción, recurso, id y resultado «Correcto». |
| A6 | `/audit` | Filtrar «Resultado: Denegado» | `GET /api/audit-events?outcome=denied` | Solo los intentos denegados de O5 y V3 (si ya se ejecutaron). |
| A7 | `/audit` | Filtrar por id del recurso de A4 | `GET /api/audit-events?resourceId=<uuid>` | La historia del incidente: creado, iniciado, … eliminado. |

## 2. Operador (`operator`)

| # | Pantalla | Acción | Endpoint | Resultado esperado |
|---|---|---|---|---|
| O1 | Barra lateral | — | `GET /api/me` | Sin enlace **Auditoría**. Indicador Neo4j visible. |
| O2 | `/elements/new` | Registrar un elemento | `POST /api/elements` | 201; evento `element.created`. |
| O3 | Detalle de elemento | Agregar una dependencia | `POST /api/elements/:id/dependencies` | 201; evento `dependency.created` con id `<dependiente>:<requerido>`. |
| O4 | `/incidents/:id` | Iniciar, asignar técnico y resolver | `POST …/start`, `PUT …/technician`, `POST …/resolve` | 200; eventos `incident.started`, `incident.assigned`, `incident.resolved`. No aparece el botón **Eliminar**. |
| O5 | Escribir la URL `/technicians/new` | — | — | Pantalla **«No tiene permiso para acceder a esta página»**; no se envía ninguna petición. Si se fuerza la petición (p. ej. con `curl` y la cookie de sesión): `POST /api/technicians` → **403** y evento `authz.denied` (`outcome: denied`). |
| O6 | Escribir la URL `/audit` | — | — | Pantalla 403; `GET /api/audit-events` respondería 403 (no se registra: es una lectura). |
| O7 | `/technicians` | Ver técnicos | `GET /api/technicians` | Columna **Email** visible; sin botones de edición ni de alta. |

## 3. Consulta (`viewer`)

| # | Pantalla | Acción | Endpoint | Resultado esperado |
|---|---|---|---|---|
| V1 | Panel `/` | — | `GET /api/dashboard/summary` | Métricas visibles; **sin** tarjeta ni indicador de Neo4j (no se llama a `/api/health/neo4j`). |
| V2 | `/elements`, detalle, `/relationships`, `/impact`, `/incidents` | Consultar y analizar impacto | `GET …`, `GET /api/elements/:id/impact` | Todo se lee; no hay botones de alta, edición, ciclo de vida, relaciones ni asignación. |
| V3 | Escribir la URL `/elements/new` | — | — | Pantalla 403. Una petición forzada `POST /api/elements` → **403** y evento `authz.denied` sin `resourceId`. |
| V4 | `/technicians` y detalle | Ver técnicos | `GET /api/technicians` | **Sin columna Email**; la respuesta del backend no contiene la propiedad `email`. |
| V5 | Escribir la URL `/audit` | — | — | Pantalla 403. |

## 4. Cierre de sesión y cambio de usuario

| # | Acción | Resultado esperado |
|---|---|---|
| S1 | Menú de usuario → «Cerrar sesión» | `POST /auth/logout`; vuelta a `/login`; la caché del navegador queda sin datos protegidos. |
| S2 | Entrar con otra cuenta en la misma pestaña | No se ven datos del usuario anterior: al cambiar el usuario de la sesión se eliminan todos los datos en caché. |
| S3 | Cambiar el rol de una cuenta en Neo4j con la sesión abierta | La siguiente petición usa el rol nuevo (se lee de Neo4j en cada petición); tras un 403, la interfaz vuelve a pedir `/api/me` y oculta las acciones. |

## Qué no se demuestra

- No hay pantallas de administración de cuentas: las cuentas se crean con el script (`user.created`, actor «Sistema»).
- La auditoría es append-only **por política de la aplicación**; no es inmutable frente a un administrador de Neo4j.

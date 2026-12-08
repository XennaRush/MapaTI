# Inventario de operaciones y matriz de permisos V1

**Estado: implementada en el código (RBAC V1).** Esta matriz es la autoridad: `backend/src/security/policy.js` la transcribe y `backend/test/security/policy.test.js` comprueba que coincidan. Cada endpoint de §3 declara su permiso con `authorize(...)`; las diferencias con el diseño original están en §5.1. El inventario de §1 describe el estado anterior a la autenticación (auditoría de diseño del 2026-12-07).

Convenciones: **H** = hecho verificado en el código (ruta y archivo), **I** = inferencia, **R** = recomendación.

## 1. Inventario de endpoints (H)

Fuente: `backend/src/app.js` y `backend/src/routes/*.js` (33 rutas). Todas responden JSON. Ninguna exige hoy sesión.

Tipos: **L** lectura · **C** creación · **M** modificación · **E** eliminación · **S** cambio de estado · **A** asignación/desasignación · **N** análisis (lectura costosa).

Sensibilidad de la respuesta (ver `threat-model-v1.md`, §3): **S1** pública · **S2** interna · **S3** confidencial de infraestructura · **S4** datos personales.

| # | Método | Ruta | Módulo | Recurso afectado | Tipo | Riesgo | Sensibilidad | Permiso propuesto |
|---|---|---|---|---|---|---|---|---|
| 1 | GET | `/api/health` | Health | — | L | Bajo | S1 (nombre del servicio, uptime) | público |
| 2 | GET | `/api/health/neo4j` | Health | conexión Neo4j (abre conexión por petición) | L | Medio | S2 (versión del servidor: `Neo4j/5.27-aura`) | `system:health` |
| 3 | GET | `/api/elements` | Elements | `Element` | L | Medio | S3 (nombre, tipo, descripción, ubicación) | `elements:read` |
| 4 | POST | `/api/elements` | Elements | `Element` | C | Medio | S3 | `elements:write` |
| 5 | GET | `/api/elements/:id` | Elements | `Element` | L | Medio | S3 | `elements:read` |
| 6 | PATCH | `/api/elements/:id` | Elements | `Element` | M | Medio | S3 | `elements:write` |
| 7 | POST | `/api/elements/:id/deactivate` | Elements | `Element.status` (excluye del impacto) | S | **Alto** | S3 | `elements:lifecycle` |
| 8 | POST | `/api/elements/:id/reactivate` | Elements | `Element.status` | S | Alto | S3 | `elements:lifecycle` |
| 9 | GET | `/api/elements/:id/dependencies` | Relationships | `DEPENDS_ON` | L | Medio | S3 (topología) | `elements:read` |
| 10 | POST | `/api/elements/:id/dependencies` | Relationships | `DEPENDS_ON` | C | **Alto** (altera el análisis de impacto) | S3 | `relationships:write` |
| 11 | DELETE | `/api/elements/:id/dependencies/:requiredId` | Relationships | `DEPENDS_ON` | E | **Alto** | S3 | `relationships:write` |
| 12 | GET | `/api/elements/:id/connections` | Relationships | `CONNECTED_TO` | L | Medio | S3 | `elements:read` |
| 13 | POST | `/api/elements/:id/connections` | Relationships | `CONNECTED_TO` | C | Medio | S3 | `relationships:write` |
| 14 | DELETE | `/api/elements/:id/connections/:otherId` | Relationships | `CONNECTED_TO` | E | Medio | S3 | `relationships:write` |
| 15 | GET | `/api/elements/:id/impact` | Impact | recorrido `DEPENDS_ON` (hasta 10 niveles) | N | Medio (coste de lectura; revela dependientes) | S3 | `impact:run` |
| 16 | GET | `/api/elements/:id/incidents` | Incidents | `Incident` de un elemento | L | Medio | S3 (títulos, descripciones) | `incidents:read` |
| 17 | GET | `/api/incidents` | Incidents | `Incident` | L | Medio | S3 | `incidents:read` |
| 18 | POST | `/api/incidents` | Incidents | `Incident` + `OCCURRED_ON` | C | Medio | S3 | `incidents:write` |
| 19 | GET | `/api/incidents/:id` | Incidents | `Incident` | L | Medio | S3 (incluye `technician {id,name,active}`) | `incidents:read` |
| 20 | PATCH | `/api/incidents/:id` | Incidents | `Incident` (título, descripción, gravedad) | M | Medio | S3 | `incidents:write` |
| 21 | DELETE | `/api/incidents/:id` | Incidents | `Incident` (eliminación **física**, solo `open`) | E | **Alto** (pérdida de registro) | S3 | `incidents:delete` |
| 22 | POST | `/api/incidents/:id/start` | Incidents | `Incident.status` | S | Medio | S3 | `incidents:transition` |
| 23 | POST | `/api/incidents/:id/resolve` | Incidents | `Incident.status`, `resolvedAt` | S | Medio | S3 | `incidents:transition` |
| 24 | POST | `/api/incidents/:id/close` | Incidents | `Incident.status` (terminal) | S | Medio-alto (irreversible) | S3 | `incidents:transition` |
| 25 | PUT | `/api/incidents/:id/technician` | Incidents | `ASSIGNED_TO` (asigna o reasigna) | A | Medio | S3/S4 (nombre del técnico) | `incidents:assign` |
| 26 | DELETE | `/api/incidents/:id/technician` | Incidents | `ASSIGNED_TO` | A | Medio | S3 | `incidents:assign` |
| 27 | GET | `/api/technicians` | Technicians | `Technician` | L | **Alto** | **S4** (`email`; `name` de uso operativo), S2 (`specialty`) | `technicians:read` |
| 28 | POST | `/api/technicians` | Technicians | `Technician` | C | Medio | S4 | `technicians:write` |
| 29 | GET | `/api/technicians/:id` | Technicians | `Technician` | L | Alto | **S4** (`email`; `name`), S2 (`specialty`) | `technicians:read` |
| 30 | PATCH | `/api/technicians/:id` | Technicians | `Technician` (nombre, especialidad, email) | M | Medio | S4 | `technicians:write` |
| 31 | POST | `/api/technicians/:id/deactivate` | Technicians | `Technician.active` (deja de ser asignable) | S | Medio | S4 | `technicians:lifecycle` |
| 32 | POST | `/api/technicians/:id/reactivate` | Technicians | `Technician.active` | S | Medio | S4 | `technicians:lifecycle` |
| 33 | GET | `/api/dashboard/summary` | Dashboard | agregados de los tres nodos | L/N | Medio | S3 (sin email; nombres de técnicos) | `dashboard:read` |

Totales: 13 lecturas o análisis (12 L y el impacto), 5 creaciones, 3 modificaciones, 3 eliminaciones (2 de relaciones y 1 de incidente), 7 cambios de estado y 2 de asignación/desasignación. Todas las escrituras (20) pasan por `runWrite` y la cola global (H: servicios construidos con `writeQueue` en `app.js`).

Operaciones «pequeñas» que modifican el grafo y suelen pasarse por alto (H):

- `deactivate` de un elemento: el elemento deja de participar en el análisis de impacto (`api-impacto.md`), es decir, **oculta dependientes** a quien analice un fallo.
- `DELETE …/dependencies/:requiredId`: borra una arista `DEPENDS_ON`; cambia el resultado del impacto sin tocar ningún nodo.
- `PUT …/technician`: además de asignar, **reasigna** sin confirmación (sobrescribe la asignación anterior).
- `close`: estado terminal; no hay transición inversa en el modelo v0.3.

## 2. Roles propuestos (R)

Se adoptan los tres roles sugeridos, con dos ajustes justificados. No se añaden más.

| Rol | Propósito |
|---|---|
| `admin` | Técnicos (datos personales), eliminación de incidentes, consulta de auditoría, y todo lo de `operator`. La administración de cuentas y roles se hace por script en el alcance académico (interfaz: mejora futura). |
| `operator` | Ingeniero/operador: mantiene la infraestructura y gestiona incidentes. Sin administración de cuentas, sin escritura de técnicos. |
| `viewer` | Consulta de infraestructura, grafo, impacto, incidentes y técnicos (sin datos de contacto). |

Ajustes respecto a la propuesta inicial:

1. **Escritura de técnicos solo `admin`.** La propuesta daba a Engineer solo «Consultar técnicos». Los técnicos contienen datos personales (email) y su desactivación cambia quién puede recibir incidentes: es administración de personas, no operación.
2. **Email de técnicos solo `operator` y `admin`** (permiso `technicians:read-contact`). Un `viewer` necesita saber quién atiende un incidente, no su correo. `name` y `specialty` siguen visibles para `viewer`: `specialty` se reclasifica como información interna (S2) y `name` es el dato personal mínimo para coordinar (justificación en `threat-model-v1.md`, §3). Implica **cambiar el contrato** de `GET /api/technicians` para `viewer` en la fase 2; el contrato actual no cambia en esta fase (D-6).
3. **Eliminación de incidentes solo `admin`** (D-7).

No se crea un rol «auditor»: la auditoría la consulta `admin`. Si en el futuro hay auditores externos sin permisos de administración, se añadirá entonces.

## 3. Matriz endpoint × rol (R)

✔ permitido · ✘ denegado (403) · todas las filas exigen sesión válida (401 sin ella), salvo la 1.

| # | Endpoint | Permiso | viewer | operator | admin |
|---|---|---|---|---|---|
| 1 | `GET /api/health` | público | ✔ (sin sesión) | ✔ | ✔ |
| 2 | `GET /api/health/neo4j` | `system:health` | ✘ | ✔ | ✔ |
| 3, 5 | `GET /api/elements`, `GET /api/elements/:id` | `elements:read` | ✔ | ✔ | ✔ |
| 4, 6 | `POST /api/elements`, `PATCH /api/elements/:id` | `elements:write` | ✘ | ✔ | ✔ |
| 7, 8 | `POST /api/elements/:id/deactivate` · `/reactivate` | `elements:lifecycle` | ✘ | ✔ | ✔ |
| 9, 12 | `GET …/dependencies`, `GET …/connections` | `elements:read` | ✔ | ✔ | ✔ |
| 10, 11, 13, 14 | `POST`/`DELETE` de `…/dependencies` y `…/connections` | `relationships:write` | ✘ | ✔ | ✔ |
| 15 | `GET /api/elements/:id/impact` | `impact:run` | ✔ | ✔ | ✔ |
| 16, 17, 19 | `GET` de incidentes | `incidents:read` | ✔ | ✔ | ✔ |
| 18, 20 | `POST /api/incidents`, `PATCH /api/incidents/:id` | `incidents:write` | ✘ | ✔ | ✔ |
| 21 | `DELETE /api/incidents/:id` | `incidents:delete` | ✘ | ✘ (D-7) | ✔ |
| 22–24 | `POST …/start` · `/resolve` · `/close` | `incidents:transition` | ✘ | ✔ | ✔ |
| 25, 26 | `PUT`/`DELETE /api/incidents/:id/technician` | `incidents:assign` | ✘ | ✔ | ✔ |
| 27, 29 | `GET /api/technicians`, `GET /api/technicians/:id` | `technicians:read` (+ `technicians:read-contact` para `email`) | ✔ sin `email` | ✔ | ✔ |
| 28, 30 | `POST /api/technicians`, `PATCH /api/technicians/:id` | `technicians:write` | ✘ | ✘ | ✔ |
| 31, 32 | `POST /api/technicians/:id/deactivate` · `/reactivate` | `technicians:lifecycle` | ✘ | ✘ | ✔ |
| 33 | `GET /api/dashboard/summary` | `dashboard:read` | ✔ | ✔ | ✔ |
| futuro (fuera del alcance académico) | `/api/admin/users…` | `users:admin` | ✘ | ✘ | ✔ |
| 34 | `GET /api/audit-events` (el diseño la llamaba `/api/admin/audit`) | `audit:read` | ✘ | ✘ | ✔ |
| 35 | `GET /api/me` | autenticado (cualquier rol conocido) | ✔ | ✔ | ✔ |

Sobre la fila 25 (asignación): el permiso no basta. La regla de negocio actual ya impide asignar a un técnico **inactivo** (H: `incident.service.js`, 409). La amenaza «asignar a técnicos no autorizados» se reduce a esa regla más el permiso `incidents:assign`; no se propone una lista de técnicos permitidos por operador (no hay requisito).

D-7 (implementada): la eliminación física de incidentes `open` es **exclusiva de `admin`**. Un `operator` que registre un incidente por error lo comunica a un administrador. Cada eliminación deja un evento `incident.deleted` con el actor, la fecha y el id del incidente. **Desviación:** el evento no copia campos del incidente eliminado (título, descripción…): Audit Trail V1 fija los campos del evento y prohíbe el texto libre.

### Contrato de técnicos por rol (implementado)

| Campo | `viewer` | `operator` | `admin` |
|---|---|---|---|
| `id`, `name`, `active` | ✔ | ✔ | ✔ |
| `specialty` | ✔ | ✔ | ✔ |
| `email` | omitido (la propiedad no aparece) | ✔ | ✔ |

Aplica a `GET /api/technicians` y `GET /api/technicians/:id` (y, por la misma función `presentTechnician` de `technicians.routes.js`, a las respuestas de escritura, que de todos modos solo recibe `admin`). Las respuestas de incidentes nunca incluyen el email del técnico. El frontend trata `email` como opcional y solo muestra la columna con `technicians:read-contact`.

## 4. Mapa de permisos por rol (implementado)

```
viewer   = elements:read, impact:run, incidents:read, technicians:read, dashboard:read
operator = viewer + elements:write, elements:lifecycle, relationships:write,
           incidents:write, incidents:transition, incidents:assign,
           technicians:read-contact, system:health
admin    = operator + incidents:delete, technicians:write, technicians:lifecycle,
           users:admin, audit:read
```

## 5. Autorización centralizada y denegación por defecto (R)

Requisitos:

- **Una sola fuente de verdad**: `backend/src/security/policy.js` con el mapa rol → permisos de §4 y la tabla ruta → permiso de §3. Nada de `if (user.role === …)` en servicios o controladores.
- **Declaración en el registro de la ruta**: `router.post('/:id/deactivate', authorize('elements:lifecycle'), rejectNonJsonBody, handler)`. El middleware consulta el mapa; el handler no sabe de roles.
- **Denegación por defecto**, en tres capas:
  1. `authenticate` se monta **antes** de todos los routers de `/api` excepto `GET /api/health`; sin identidad válida → 401.
  2. Un middleware final `requireAuthorizationDecision` rechaza con 403 cualquier petición autenticada que haya llegado al handler **sin** pasar por `authorize(...)` (marca en `req`): una ruta nueva sin permiso declarado falla cerrada.
  3. Una prueba recorre el árbol de rutas de `app` y exige que cada ruta tenga un permiso de la tabla, y que la tabla no tenga rutas inexistentes.
- **Reglas de datos** (p. ej. omitir `email` sin `technicians:read-contact`) en una función de serialización por permiso, no en el repositorio.
- **El frontend no es barrera**: solo oculta acciones según `GET /api/me` (rol y permisos efectivos). Toda decisión se repite en el backend.
- **Errores**: 401 `{ status: 'error', message: 'Sesión no válida o caducada.' }`; 403 `{ status: 'error', message: 'No tiene permiso para realizar esta operación.' }`. Sin indicar qué permiso falta ni si el recurso existe (el 403 se decide **antes** de leer el recurso, así no revela existencia).
- **Cuenta desactivada** = 401 aunque el token sea válido (ver `auth-architecture-v1.md`, §6).

### 5.1 Implementación (RBAC V1)

| Pieza | Archivo | Notas |
|---|---|---|
| Tabla de permisos | `backend/src/security/policy.js` | Permiso → roles, descripción y recursos. `hasPermission` deniega rol o permiso desconocido. |
| `authorize(permiso, { resource })` | `backend/src/security/authorize.js` | Usa `req.user` de `requireAuthenticated` (rol leído de Neo4j en cada petición). Un permiso desconocido en una ruta se deniega siempre (403) y se registra un error al arrancar. |
| Denegación por defecto | `createSecureRouter()` en el mismo archivo | **Desviación de diseño:** en lugar de un middleware final `requireAuthorizationDecision`, todos los routers usan un router seguro que antepone un 403 a cualquier ruta cuyo **primer** manejador no sea una política declarada. Efecto equivalente (una ruta nueva sin permiso falla cerrada), comprobado al registrar la ruta y no en cada petición. |
| Rutas públicas y «solo autenticado» | `publicAccess`, `authenticated()` | Públicas: `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`, `GET /api/health`. Solo autenticado: `GET /api/me`. |
| Prueba de cobertura | `backend/test/app/authorization.test.js` | Recorre el árbol de rutas de Express y exige una política conocida en cada ruta; matriz rol × endpoint completa contra la aplicación real. |
| Email por permiso | `presentTechnician` en `technicians.routes.js` | Sin `technicians:read-contact` la propiedad no aparece. |
| Permisos en la sesión | `GET /api/me` | Devuelve `permissions` (derivados del rol); el frontend los usa con `can(user, permiso)`. |
| Escrituras denegadas | `authorize` + `audit.service.js` | Evento `authz.denied` (ver `docs/arquitectura/api-audit.md`, §4). |

Cuerpo real de los errores: 401 `{ status: 'error', code: 'UNAUTHENTICATED', message: 'Sesión no válida o caducada. Inicie sesión de nuevo.' }`; 403 `{ status: 'error', code: 'FORBIDDEN', message: 'No tiene permiso para realizar esta operación.' }` (se añade `code` respecto al diseño).

**Último administrador.** No existen endpoints de cambio de rol ni de estado de cuentas (§6, fuera del alcance). La regla se mantiene en el script de cuentas (la primera cuenta debe ser `admin`). Cualquier operación futura que cambie roles o desactive cuentas deberá comprobar, dentro de la misma transacción y de la cola global, que queda al menos un `admin` activo.

## 6. Administración de usuarios (mejora futura, fuera del alcance académico, R)

En el alcance académico, las cuentas se gestionan con un script de línea de comandos (`auth-architecture-v1.md`, flujos), que aplica la misma protección del último administrador. Diseño de referencia para la interfaz y la API:

Endpoints (`users:admin`), todos escrituras por `runWrite` y la cola global, todos auditados:

| Operación | Endpoint propuesto | Reglas |
|---|---|---|
| Listar cuentas | `GET /api/admin/users` | Paginado; muestra rol, estado, técnico vinculado. |
| Invitar | `POST /api/admin/users/invitations` | Crea la cuenta en el proveedor (invitación por email) y la `UserAccount` en estado `invited` con rol inicial. |
| Cambiar rol | `PATCH /api/admin/users/:id` `{ role }` | No puede dejar el sistema sin `admin` activo. |
| Desactivar / reactivar | `POST /api/admin/users/:id/deactivate` · `/reactivate` | Efecto inmediato en MapaTI (siguiente petición → 401); además revoca sesiones en el proveedor. |
| Revocar sesiones | `POST /api/admin/users/:id/revoke-sessions` | Sin cambiar el estado de la cuenta. |
| Vincular / desvincular técnico | `PUT`/`DELETE /api/admin/users/:id/technician` | 0..1 por lado; un técnico solo puede vincularse a una cuenta. |

**Protección del último administrador**: degradar o desactivar una cuenta `admin` comprueba, **dentro de la misma transacción de escritura** y bajo la cola global (serialización de una sola instancia), que quede al menos **otra** cuenta `admin` activa; si no, 409 «Debe existir al menos un administrador activo». Un administrador puede degradarse a sí mismo solo si hay otro. La recuperación cuando no queda ningún administrador utilizable es el procedimiento fuera de banda de `auth-architecture-v1.md`, §8.

# Frontend

Interfaz web de MapaTI (`frontend/`). Consume la API REST del backend. No accede a Neo4j, no conoce credenciales y no guarda estado propio fuera del navegador.

**Estado:** están disponibles el **Dashboard** (panel operativo: métricas de `GET /api/dashboard/summary` y estado del backend y de Neo4j; ver «Panel operativo»), la **gestión de elementos** (inventario con búsqueda, filtros, orden y paginación; registro; detalle con edición; desactivación y reactivación), la **gestión de relaciones desde el detalle de cada elemento** (dependencias `DEPENDS_ON` y conexiones `CONNECTED_TO`: consulta, alta y baja) el módulo **Relaciones**: el **explorador gráfico** de la infraestructura (Infrastructure Graph Explorer V1, solo consulta, expansión progresiva desde un elemento raíz; detalle en `graph-explorer.md`) el **Análisis de impacto** (pantalla `/impact` y resaltado sobre el mapa; detalle en `impact-analysis-ui.md`) la **gestión de incidentes** (inventario, registro, detalle, edición, ciclo de vida, eliminación y asignación de técnicos activos; detalle en `incidents-ui.md`) y la **administración de técnicos** (listado, registro, detalle, edición, desactivación y reactivación; detalle en `technicians-ui.md`). Los seis módulos están disponibles.

## Tecnologías

| Pieza | Versión | Motivo |
|---|---|---|
| JavaScript (ESM) + JSX | — | Decisión documentada del proyecto (CLAUDE.md, README: «JavaScript», «React + Vite»). Se usa JSDoc para documentar formas de datos. No se introduce TypeScript. |
| React | 19.3.1 | Decisión documentada. |
| Vite + `@vitejs/plugin-react` | 8.4.1 / 6.3.1 | Decisión documentada. Incluye CSS Modules y variables `VITE_*` sin dependencias adicionales. |
| React Router (`react-router`) | 8.5.3 | Rutas reales con URL compartible (`/elements?kind=server&page=2`), botón atrás y enlaces al detalle. Se usa como router de datos (`createBrowserRouter` + `RouterProvider`), necesario para `useBlocker` (protección de cambios sin guardar). |
| TanStack Query (`@tanstack/react-query`) | 5.108.6 | Estado remoto: caché por clave de consulta, cancelación de peticiones obsoletas, conservación de la página anterior al paginar, reintento controlado, actualización periódica del estado de salud y mutaciones con invalidación de caché. Evita reimplementar todo eso a mano. |
| Cytoscape.js (`cytoscape`) | 3.35.0 (exacta) | Explorador gráfico de `/relationships`: modelo de grafo, canvas, eventos, zoom y distribución `breadthfirst`. MIT, sin dependencias propias. Se usa directamente desde React (sin wrapper) y solo en `features/graph/GraphCanvas.jsx`; la ruta se carga bajo demanda. Justificación en `graph-explorer.md`. |
| Vitest + Testing Library + jsdom | 5.1.2 / 16.3.3 / 31.0.1 | Pruebas (solo desarrollo). Vitest reutiliza la configuración de Vite. |

Sin otras dependencias de ejecución; ni la gestión de elementos ni la de relaciones añadieron ninguna. No se usa gestor de estado global (Redux, Zustand): el estado remoto vive en TanStack Query, el estado de los filtros en la URL y el de los formularios en cada formulario. Tampoco hay biblioteca de formularios, de diálogos, de iconos (SVG propios en línea), de componentes ni de CSS. La única biblioteca de grafos es Cytoscape.js, sin extensiones. `npm audit`: 0 vulnerabilidades.

No hay linter configurado (tampoco en el backend). Queda como decisión pendiente.

## Estructura

```
frontend/
├── index.html
├── vite.config.js            # servidor localhost:5173 (strictPort), proxy de /api y /auth al backend, Vitest
├── .env.example              # sin variables (mismo origen)
├── public/favicon.svg
└── src/
    ├── main.jsx              # crea el cliente HTTP, el QueryClient y el router de datos
    ├── app/
    │   ├── AppProviders.jsx  # ApiClientProvider + QueryClientProvider
    │   ├── routes.jsx        # tabla de rutas (objetos de ruta)
    │   ├── modules.js        # registro de módulos (navegación y panel)
    │   └── queryClient.js    # política de reintentos y caché
    ├── components/
    │   ├── layout/           # AppLayout, Sidebar, Topbar
    │   └── common/           # Icon, StatusBadge, Pagination, ViewStates, Notice, Dialog, ConfirmDialog; form.module.css
    ├── features/
    │   ├── dashboard/        # DashboardPage, useHealth, useDashboardSummary, dashboardKeys (clave e invalidación)
    │   ├── elements/         # ElementsPage, ElementsFilters, ElementsTable, ElementDetailPage, ElementCreatePage,
    │   │                     # ElementForm, elementForm, listParams, useElements, useElementStatusAction,
    │   │                     # ElementSearchPicker (selector paginado compartido)
    │   ├── relationships/    # ElementRelationships (área del detalle), ElementPicker, relationshipTypes,
    │   │                     # useRelationships, useRelationshipManager
    │   ├── graph/            # explorador gráfico: graphModel (puro), neighborhood, useGraphExplorer,
    │   │                     # GraphCanvas (Cytoscape), GraphExplorer, RootPicker, GraphImpactPanel, GraphExplorerPage
    │   ├── impact/           # análisis de impacto: impactModel (puro), useImpactAnalysis, ImpactResults,
    │   │                     # ImpactAnalysisPage
    │   ├── incidents/        # incidentes (carga diferida, entrada IncidentsRoutes.js): incidentModel (puro), useIncidents, IncidentsPage, IncidentsFilters,
    │   │                     # IncidentsTable, IncidentCreatePage, IncidentDetailPage, IncidentForm,
    │   │                     # IncidentBadges, IncidentTechnician (asignación y selector de técnicos)
    │   ├── technicians/      # técnicos (carga diferida, entrada TechniciansRoutes.js): technicianModel (puro), useTechnicians (compartido con
    │   │                     # el selector de incidentes), TechniciansPage, TechniciansFilters, TechniciansTable, TechnicianForm,
    │   │                     # TechnicianCreatePage, TechnicianDetailPage, TechnicianStatusBadge, useTechnicianStatusAction
    │   └── modules/          # ModulePlaceholderPage (sin uso: todos los módulos disponibles), NotFoundPage, RouteStates (carga y error de rutas diferidas)
    ├── hooks/                # useUnsavedChangesGuard
    ├── services/api/         # client, config, contracts, elements, relationships, impact, incidents, technicians,
    │                         # health, ApiClientContext
    ├── utils/                # format.js (etiquetas en español, fechas, números, duraciones), uuid.js
    ├── styles/               # tokens.css (variables de diseño), global.css
    └── test/                 # setup y utilidades SOLO de pruebas
```

Cada funcionalidad vive en `features/<nombre>/`, con sus componentes, hooks y estilos. Lo compartido va en `components/`, `services/` y `utils/`. Un módulo nuevo añade su carpeta en `features/`, sus funciones de API en `services/api/` y su ruta en `routes.jsx`, y cambia `available` en `modules.js`.

## Rutas

| Ruta | Pantalla | API |
|---|---|---|
| `/login` | Pantalla de acceso (**pública**): botón «Iniciar sesión» hacia `/auth/login` y mensajes de `?error=` | `GET /api/me` (si ya hay sesión, vuelve a la ruta de regreso) |
| `/` | Dashboard (panel operativo): métricas, carga de técnicos, incidentes recientes, estado del backend y de Neo4j y accesos rápidos | `GET /api/dashboard/summary`, `GET /api/health`, `GET /api/health/neo4j` |
| `/elements` | Inventario de elementos, con acciones por fila | `GET /api/elements`; `POST /api/elements/:id/deactivate` \| `reactivate` |
| `/elements/new` | Registro de un elemento | `POST /api/elements` |
| `/elements/:id` | Detalle de un elemento con modo edición, ciclo de vida y área «Relaciones» | `GET /api/elements/:id`, `PATCH /api/elements/:id`, `POST /api/elements/:id/deactivate` \| `reactivate`; `GET`, `POST` y `DELETE` de `/api/elements/:id/dependencies` y `/connections`; `GET /api/elements` (selector) |
| `/relationships` | Explorador gráfico (carga diferida). Sin `rootId`: selector del elemento raíz; con `?rootId=<uuid>`: mapa desde ese elemento; con `&impactId=<uuid>`: análisis de impacto resaltado sobre el mapa | `GET /api/elements` (selector), `GET /api/elements/:id`, `GET /api/elements/:id/dependencies` y `/connections`; `GET /api/elements/:id/impact` |
| `/impact` | Análisis de impacto. Sin `elementId`: selector del elemento que falla; con `?elementId=<uuid>`: datos del elemento y análisis bajo demanda | `GET /api/elements` (selector), `GET /api/elements/:id`, `GET /api/elements/:id/impact` |
| `/incidents` | (Carga diferida, como `/incidents/new` y `/incidents/:id`.) Inventario de incidentes con búsqueda por título, filtros (estado, gravedad, elemento), orden y paginación en la URL | `GET /api/incidents`; `GET /api/elements/:id` (filtro por elemento) |
| `/incidents/new` | Registro de un incidente; `?elementId=<uuid>` preselecciona el elemento afectado | `GET /api/elements` (selector), `GET /api/elements/:id`, `POST /api/incidents` |
| `/incidents/:id` | Detalle: edición, ciclo de vida, eliminación (solo abiertos), técnico asignado y accesos al elemento, al análisis de impacto y al mapa | `GET`, `PATCH`, `DELETE /api/incidents/:id`; `POST /api/incidents/:id/start` \| `resolve` \| `close`; `PUT` y `DELETE /api/incidents/:id/technician`; `GET /api/technicians` (selector) |
| `/technicians` | (Carga diferida, como `/technicians/new` y `/technicians/:id`.) Listado de técnicos con búsqueda por nombre, filtro de estado, orden y paginación en la URL | `GET /api/technicians` |
| `/technicians/new` | Registro de un técnico | `POST /api/technicians` |
| `/technicians/:id` | Detalle: edición, desactivar y reactivar | `GET` y `PATCH /api/technicians/:id`; `POST /api/technicians/:id/deactivate` \| `reactivate` |
| `/audit` | (Carga diferida; solo `audit:read`, es decir, `admin`.) Registro de auditoría: tabla de eventos con fecha, usuario (nombre visible, nunca email), acción, recurso, id y resultado; filtros por usuario, acción, recurso, id, resultado y rango de fechas en la URL; paginación del backend. Solo lectura | `GET /api/audit-events` (`api-audit.md`) |
| `*` | Página no encontrada | ninguna |

Todas las rutas salvo `/login` están dentro de `RequireAuth` (`src/features/auth/`): sin sesión llevan a `/login?returnTo=<ruta>`. Detalle en `api-autenticacion.md`.

La barra superior consulta en todas las páginas `GET /api/health` y, solo con `system:health`, `GET /api/health/neo4j` (cada 30 s) para el indicador de conexión. Usa la misma caché que el panel. También muestra el usuario de la sesión (nombre y rol) y el botón «Cerrar sesión».

### Permisos por rol (RBAC V1)

La autoridad es siempre el backend; el frontend solo evita mostrar lo que el rol no puede hacer.

- **`can(user, permiso)`** (`src/features/auth/permissions.js`) es la única comprobación: usa la lista `permissions` de `GET /api/me` (nunca deduce permisos del nombre del rol). `useCan()` la expone a los componentes. Un usuario sin sesión o un permiso desconocido → `false`.
- **Rutas:** cada página está envuelta en `RequirePermission` (`routes.jsx`, `withPermission`) con el permiso de su módulo (`app/modules.js`) o de la acción (`/elements/new` → `elements:write`, `/technicians/new` → `technicians:write`, `/audit` → `audit:read`…). Sin permiso, una URL escrita a mano muestra `ForbiddenPage` («No tiene permiso para acceder a esta página», enlace al panel) y no se hace ninguna petición de la página.
- **Navegación:** la barra lateral y los accesos rápidos del panel se filtran con `can`; «Auditoría» (sección «Administración») solo aparece con `audit:read`.
- **Acciones ocultas sin permiso:** alta, edición y ciclo de vida de elementos; agregar o quitar dependencias y conexiones (`relationships:write`); registrar, editar y cambiar de estado incidentes; eliminar incidentes (`incidents:delete`, solo `admin`); asignar técnico (`incidents:assign`); alta, edición y ciclo de vida de técnicos (`technicians:write` / `lifecycle`, solo `admin`). Las columnas «Acciones» desaparecen si no queda ninguna acción.
- **Email de técnicos:** columna y fila «Email» solo con `technicians:read-contact`; a `viewer` el backend ya no envía la propiedad.
- **Neo4j:** sin `system:health` (`viewer`) no se consulta `/api/health/neo4j` ni se muestran su indicador ni su tarjeta.
- **Caché entre usuarios:** `watchSessionUser` (`session.js`, montado en `AppProviders`) elimina todos los datos protegidos de la caché cuando cambia el usuario de la sesión o se cierra. Además, un `403` de cualquier petición (salvo `/api/me`) invalida `['auth', 'me']` (`onForbidden` del cliente): si el rol cambió, la interfaz se ajusta sin recargar.
- Pruebas: `src/features/auth/Rbac.test.jsx`, `src/features/audit/AuditPage.test.jsx` y los contratos de permisos y auditoría en `src/services/api/contracts.test.js` (comparan con `backend/src/security/policy.js` y `audit.validation.js`).

## Cliente HTTP (`src/services/api/client.js`)

- **Mismo origen (Authentication Foundation V1):** la aplicación usa la URL base `''` (rutas relativas `/api/...` y `/auth/...`) con `credentials: 'same-origin'`; Vite (desarrollo) o el proxy inverso (producción) las reenvían al backend. La sesión viaja en la cookie `HttpOnly` del backend: el cliente no maneja tokens. `VITE_API_BASE_URL` y `config.js` se eliminaron. Una URL base `null` (solo en pruebas) sigue produciendo el error `config` sin llamadas de red.
- **401:** antes de lanzar el `ApiError`, el cliente llama a `onUnauthorized`, que marca la sesión como cerrada; la protección de rutas lleva a `/login` (ver `api-autenticacion.md`, «Frontend»).
- **403:** el cliente llama a `onForbidden` (vuelve a consultar `/api/me`, ver «Permisos por rol») y lanza el `ApiError` con el mensaje del backend.
- **Inyección:** el cliente llega a los hooks por contexto (`ApiClientProvider`). Las pruebas pasan uno con un `fetch` simulado. La aplicación no contiene mocks.
- **Peticiones:** envían `Accept: application/json`. Solo se añade `Content-Type: application/json` cuando hay cuerpo, así que los GET y los `POST` sin cuerpo (desactivar, reactivar) son peticiones CORS «simples» (sin *preflight*). `PATCH` y los `POST` con JSON sí generan *preflight*, que el backend atiende (ver «CORS y origen»). Los parámetros `undefined`, `null` o vacíos no se envían.
- **Respuestas:** cuerpo JSON. `204` y cuerpos vacíos devuelven `null`.
- **Tiempo máximo** para la respuesta completa (cabeceras y cuerpo), con `AbortController`:
  - lecturas (`GET`): 15 s;
  - escrituras (cualquier otro método): 60 s (`WRITE_TIMEOUT_MS`). El backend puede tardar legítimamente hasta 15 s en la cola de escritura (`WRITE_QUEUE_TIMEOUT_MS`) más 30 s de transacción (`NEO4J_WRITE_TRANSACTION_TIMEOUT_MS`); un límite menor abandonaría escrituras que el servidor todavía puede confirmar.
- **Cancelación:** una cancelación pedida por TanStack Query (la consulta ya no se necesita) se propaga tal cual y no se presenta como error.
- **Escrituras ambiguas:** si una escritura no recibe respuesta (red o tiempo agotado), no se sabe si el servidor la aplicó. Abortar la petición en el navegador no cancela la operación en el backend. El error lleva `ambiguous: true` y un mensaje que pide comprobar el estado antes de repetirla. Ver «Reconciliación de escrituras ambiguas».
- **Errores:** todo fallo es un `ApiError` con `kind`, `status`, `code`, `body` y un `message` apto para mostrar:

| `kind` | Cuándo | Mensaje mostrado |
|---|---|---|
| `config` | Cliente sin URL base (solo pruebas) | «La URL del backend no está configurada.» |
| `network` | Sin respuesta: backend detenido, CORS rechazado, red | Lectura: «No se pudo conectar con el backend. Comprueba que está en ejecución.» Escritura: «…Si la operación llegó a enviarse, pudo haberse aplicado: comprueba el estado actual antes de repetirla.» |
| `timeout` | Más de 15 s (lectura) o 60 s (escritura) | Lectura: «El backend no respondió a tiempo. Inténtalo de nuevo.» Escritura: «…La operación pudo haberse aplicado: comprueba el estado actual antes de repetirla.» |
| `http` 4xx | Respuesta de error (400, 404, 409, 413…) | El `message` público del backend (p. ej. «Elemento no encontrado.», «El elemento ya está inactivo.»). |
| `http` 503 | Cola de escritura, Neo4j | El `message` del backend, que es fijo y público. `code` se conserva (`WRITE_QUEUE_FULL`, `WRITE_QUEUE_TIMEOUT`). |
| `http` 500 y demás 5xx | Error del servidor | Mensaje propio. **Nunca** se muestra el texto recibido. |
| `parse` | Una respuesta 2xx que no es JSON o no tiene la forma documentada | «El backend devolvió una respuesta inesperada.» |

- **Validación de forma:** `elements.js` y `health.js` comprueban la estructura de cada respuesta antes de entregarla a la interfaz.
- **Reintentos** (`queryClient.js`): en las consultas, uno solo, y solo para `network`, `timeout` y `5xx`; un 4xx no se reintenta. Las **mutaciones nunca se reintentan** automáticamente: repetir una escritura es decisión del usuario.

## Contratos consumidos

El backend es la autoridad. `src/services/api/contracts.js` reproduce los catálogos y límites de `backend/src/validation/element.validation.js`, y `contracts.test.js` los compara con las constantes del backend: si el backend cambia, la prueba falla. Los catálogos y límites de incidentes (`INCIDENT_*`) se comparan igual en `services/api/incidents.test.js`, y los de técnicos (`TECHNICIAN_*`) en `services/api/technicians.test.js`. Referencias completas: `api-elementos.md`, `api-relaciones.md`, `api-incidentes.md`, `api-tecnicos.md`, `api-impacto.md` y `api-dashboard.md`.

### `GET /api/health`

`200 { status: 'ok', service: 'mapati-backend', timestamp }` (pública; liveness mínima, sin `uptimeSeconds` desde Authentication Foundation V1, así que el panel ya no muestra «Tiempo en ejecución»). Si no hay respuesta, el panel muestra «Sin conexión».

`GET /api/health/neo4j` exige sesión, pero su sondeo automático no renueva la inactividad de la sesión (`api-autenticacion.md`).

### `GET /api/health/neo4j`

- `200 { status: 'ok', neo4j: 'connected', server, timestamp }`.
- `503 { status: 'error', neo4j: 'unreachable', message, timestamp }`: el panel lo muestra como estado «Sin conexión» con el mensaje del backend, no como fallo de la petición.

Otro 503 sin `neo4j: 'unreachable'` se trata como error.

### `GET /api/elements`

| Parámetro | Regla del backend | Qué hace el frontend |
|---|---|---|
| `page` | Entero positivo estricto (`^[1-9][0-9]*$`), predeterminado 1 | Se lee de la URL. Si no es válido, se usa 1. |
| `limit` | Entero 1–100, predeterminado 20 | Selector con 10/20/50/100. Un valor inválido en la URL vuelve a 20. |
| `kind` | Uno de `server`, `router`, `switch`, `computer`, `database`, `application`, `service`, `firewall`, `access_point`, `storage`, `other` | Selector cerrado. Un valor inválido en la URL se descarta. |
| `status` | `active` \| `inactive` | Selector cerrado. |
| `search` | Texto recortado, máx. 100 puntos de código; contiene, sin distinguir mayúsculas | Campo con `maxLength=100` y espera de 350 ms. Se recorta y se limita a 100 puntos de código. Vacío equivale a ausente. |
| `sortBy` | `name`, `kind`, `status`, `createdAt`, `updatedAt`; predeterminado `createdAt` | Selector. |
| `sortOrder` | `asc` \| `desc`; predeterminado `asc` para `name`/`kind`/`status` y `desc` para fechas | Selector. Al cambiar de campo se aplica su sentido predeterminado. |

Reglas adicionales del backend que el frontend respeta:

- Un parámetro **desconocido** o **repetido** se rechaza con 400. El frontend solo envía los siete parámetros anteriores, una vez cada uno.
- Valores de la URL del navegador no admitidos (mayúsculas, `page=0`, `limit=500`, parámetros repetidos o desconocidos) se descartan antes de llamar a la API.
- `contracts.test.js` pasa por la validación real del backend los estados producidos a partir de URL inválidas.

Respuesta `200 { status, data: Element[], pagination: { page, limit, total, totalPages, hasNextPage, hasPreviousPage } }`:

- `Element`: `{ id, name, kind, status, description?, location?, createdAt, updatedAt }`. `description` y `location` **se omiten** cuando no existen; la tabla muestra «—».
- Fechas: ISO 8601 con nueve decimales; se formatean recortando a milisegundos.
- Una página fuera de rango devuelve 200 con `data: []` y el `total` real; la interfaz ofrece volver a la página 1.
- Los botones de paginación se habilitan según `hasPreviousPage` y `hasNextPage`.

Errores: 400 con `message` (se muestra) y 500 (mensaje propio).

### `GET /api/elements/:id`

- `200 { status, data: Element }`.
- `400` «El identificador del elemento no es un UUID válido.» y `404` «Elemento no encontrado.»: se muestra el mensaje del backend, sin botón de reintento.
- Otros errores ofrecen reintento.

### `POST /api/elements`

Cuerpo: `name` y `kind` obligatorios; `description` y `location` opcionales. El backend asigna `id` (UUID v4), `status: 'active'`, `createdAt` y `updatedAt`, y rechaza con 400 cualquiera de esos campos si los envía el cliente, igual que los campos no reconocidos.

- El formulario envía `name` recortado, `kind` del catálogo y los opcionales recortados **solo si tienen contenido**. Nunca envía `id`, `status` ni fechas.
- `201 { status, data: Element }` (con cabecera `Location`). El elemento devuelto se guarda en la caché del detalle.
- Errores: 400 con el mensaje de validación, 413 si el cuerpo supera 100 kB, 503 de la cola (`WRITE_QUEUE_FULL`, `WRITE_QUEUE_TIMEOUT`) y 500. El backend no responde 409 en el alta (`name` no es único); la interfaz mostraría igualmente el mensaje de cualquier 4xx.

### `PATCH /api/elements/:id`

Campos editables: `name`, `kind`, `description`, `location` (backend: `ELEMENT_EDITABLE_FIELDS`). `id`, `status`, `createdAt` y `updatedAt` no se pueden modificar (400); el estado solo cambia con desactivar o reactivar.

- El formulario envía **solo los campos que cambian** respecto a la versión con la que empezó la edición (`buildUpdatePayload`). Un opcional vaciado se envía como `null`, que el backend interpreta como «eliminar la propiedad».
- Sin cambios no se envía nada: el backend rechazaría `{}` con 400, y el botón «Guardar cambios» está deshabilitado.
- Se pueden editar elementos activos e inactivos; editar no cambia el estado.
- `200 { status, data: Element }`; 400, 404 «Elemento no encontrado.», 503 y 500.
- Última escritura gana: el backend no tiene control optimista de concurrencia.

### `POST /api/elements/:id/deactivate` y `/reactivate`

- Se envían **sin cuerpo** y sin `Content-Type` (el backend admite ninguno o `{}`).
- `200 { status, data: Element, warnings: [{ code, message, … }] }`. La interfaz muestra el `message` de cada advertencia: `PENDING_INCIDENTS` (al desactivar con incidentes abiertos o en progreso) y `RETAINED_RELATIONSHIPS` (al reactivar un elemento que conserva relaciones).
- 409 con mensaje público: ya estaba en el estado de destino, ciclo de `DEPENDS_ON` al reactivar, integridad no verificable, o estado cambiado durante la operación. También 400, 404, 503 y 500.
- No existe eliminación física.

### Relaciones (`services/api/relationships.js`)

Contrato: `docs/arquitectura/api-relaciones.md`. Ninguna operación crea, modifica ni elimina elementos.

| Método y ruta | Cuerpo | Respuesta usada |
|---|---|---|
| `GET /api/elements/:id/dependencies` | — | `200 { data: { elementId, dependsOn, dependents } }` |
| `POST /api/elements/:id/dependencies` | `{ "requiredId": "<uuid>" }` | `201 { data: { dependentId, requiredId } }` |
| `DELETE /api/elements/:id/dependencies/:requiredId` | ninguno | `204` sin cuerpo |
| `GET /api/elements/:id/connections` | — | `200 { data: { elementId, connections } }` |
| `POST /api/elements/:id/connections` | `{ "elementId": "<uuid>" }` | `201 { data: { elementId, connectedElementId } }` |
| `DELETE /api/elements/:id/connections/:otherId` | ninguno | `204` sin cuerpo |

- **`DEPENDS_ON`:** `(dependiente)-[:DEPENDS_ON]->(requerido)`. En la ruta, `:id` es siempre el dependiente, y la interfaz siempre usa el elemento actual como `:id`: lo que se crea desde un detalle es siempre «este elemento depende del seleccionado». `dependsOn` lista lo que el elemento necesita; `dependents`, lo que lo necesita.
- **`CONNECTED_TO`:** sin dirección. El backend la almacena del UUID menor al mayor, pero ese orden no se muestra ni se interpreta; `DELETE …/A/connections/B` equivale a `DELETE …/B/connections/A`.
- Cada vecino de un listado tiene exactamente `name`, `id`, `kind` y `status`, incluidos los **inactivos**. Los listados no se paginan y llegan ordenados por nombre sin mayúsculas e `id`; la interfaz conserva ese orden. Una respuesta con otra forma es un error, no se completa con datos inventados.
- Errores con mensaje público: 400 (cuerpo, UUID, autorrelación), 404 (elemento o relación inexistente), 409 (elemento inactivo al crear, duplicado, ciclo, ciclo no verificable, estado cambiado durante la operación), 413, 503 (cola de escritura) y 500.
- `DELETE` se envía sin cuerpo y sin `Content-Type`.

### Comprobación de contratos de escritura

En esta fase no se ejecutaron escrituras contra AuraDB. Los contratos de escritura se verifican así:

- `elementForm.test.js` pasa los cuerpos que genera el formulario por la validación **real** del backend (`validateCreateElementInput`, `validateUpdateElementInput`): todo formulario válido produce un cuerpo aceptado, con los mismos valores normalizados, y lo que el formulario rechaza también lo rechaza el backend.
- `contracts.test.js` compara `ELEMENT_EDITABLE_FIELDS` y los catálogos con las constantes del backend.
- `relationships.test.js` pasa los cuerpos de alta de dependencias y conexiones por la validación **real** del backend (`validateCreateDependencyInput`, `validateCreateConnectionInput`).
- El *preflight* de `DELETE` no necesita comprobación adicional: el método está entre los admitidos por la configuración CORS del backend (ver «CORS y origen») y la petición no lleva cabeceras propias.
- El *preflight* CORS de `PATCH` y de `POST` con JSON se comprobó con el paquete `cors` del backend y su misma configuración (`origin: 'http://localhost:5173'`), en una aplicación aislada sin `.env` ni Neo4j: 204, `Access-Control-Allow-Methods: GET,HEAD,PUT,PATCH,POST,DELETE` y `Access-Control-Allow-Headers: content-type`.

### Comprobación con el backend real (2026-12-06, Frontend Foundation)

Backend local (`npm start`) y `vite preview` en `http://localhost:5173`. Solo peticiones GET, sin escrituras ni datos creados.

| Petición (con `Origin: http://localhost:5173`) | Resultado |
|---|---|
| `GET /api/health` | 200, forma esperada |
| `GET /api/health/neo4j` | 200, `neo4j: 'connected'` |
| `GET /api/elements?page=1&limit=20&sortBy=createdAt&sortOrder=desc` | 200, `data: []`, `total: 0` (base vacía) |
| `GET /api/elements?limit=101` | 400, mensaje público |
| `GET /api/elements/abc` | 400, mensaje público |
| `GET /api/elements/<uuid inexistente>` | 404, mensaje público |

Todas las respuestas incluyeron `Access-Control-Allow-Origin: http://localhost:5173`.

## CORS y origen

> **Actualización (Authentication Foundation V1):** la aplicación es ahora de **mismo origen**: el navegador solo habla con `http://localhost:5173` y Vite reenvía `/api` y `/auth` al backend (`MAPATI_BACKEND_URL` permite otro puerto). Las peticiones de la aplicación ya no son de origen cruzado y no dependen de CORS, que el backend mantiene solo para herramientas de desarrollo. Las escrituras exigen `Origin` igual a `FRONTEND_ORIGIN` (`api-autenticacion.md`, «Mismo origen»). El resto de esta sección describe la configuración anterior y se conserva como referencia; `strictPort` y abrir con `localhost` siguen siendo necesarios (la cookie y la URL de retorno de Auth0 son de ese origen).

El backend (`backend/src/app.js`) admite **un solo origen**, `FRONTEND_ORIGIN` (en `backend/.env.example`: `http://localhost:5173`). Responde siempre con ese valor en `Access-Control-Allow-Origin`, de modo que el navegador bloquea cualquier otro origen.

Con la configuración predeterminada del paquete `cors`, el *preflight* (`OPTIONS`) admite los métodos `GET`, `HEAD`, `PUT`, `PATCH`, `POST` y `DELETE` y refleja las cabeceras pedidas (`Content-Type`), así que las escrituras del frontend no necesitan cambios en el backend.

Por eso:

- `vite.config.js` fija el servidor de desarrollo y `vite preview` en `localhost:5173` con `strictPort`: si el puerto está ocupado, Vite falla en lugar de elegir otro que CORS rechazaría.
- Hay que abrir la aplicación en **`http://localhost:5173`**, no en `http://127.0.0.1:5173`, que es un origen distinto y quedaría bloqueado.
- Si se sirve el frontend desde otro origen, hay que ajustar `FRONTEND_ORIGIN` en el `.env` del backend.

No se ha modificado el backend: no había bloqueo de integración.

## Estado remoto

TanStack Query, con claves `['health', 'backend' | 'neo4j']`, `['dashboard', 'summary']` (panel operativo; ver «Panel operativo»), `['elements', 'list', params]`, `['elements', 'detail', id]`, `['relationships', 'dependencies', id]`, `['relationships', 'connections', id]`, `['graph', 'neighborhood', id]` (explorador gráfico; dura lo que la sesión del explorador, ver `graph-explorer.md`) `['impact', id]` (análisis de impacto: bajo demanda, sin reintentos, separado de las demás; ver `impact-analysis-ui.md`), `['incidents', 'list', params]`, `['incidents', 'detail', id]` (ver `incidents-ui.md`), `['technicians', 'list', params]` y `['technicians', 'detail', id]` (administración de técnicos y, con `active: true`, selector de asignación de los incidentes; ver `technicians-ui.md`). Editar, desactivar o reactivar un técnico invalida también `['incidents']`. Las escrituras de elementos invalidan también `['incidents']`, porque cada incidente muestra el nombre, el tipo y el estado de su elemento. La búsqueda de candidatos del selector de relaciones es un listado de elementos (`['elements', 'list', params]`) y comparte su invalidación.

### Consultas

- El listado usa `placeholderData: keepPreviousData`: al paginar o filtrar, la tabla anterior sigue visible con un indicador de actualización.
- Si falla una actualización con datos ya mostrados, se muestra el error encima de la tabla sin borrarla.
- Caché: `staleTime` de 30 s y sin recarga al volver a la ventana.
- Salud: se actualiza cada 30 s y no se reintenta (el estado se muestra tal cual).
- Estado de los filtros: en la URL, la única fuente de verdad (`features/elements/listParams.js`). Cambiar un filtro, el orden o el tamaño de página vuelve a la página 1.

### Mutaciones (`features/elements/useElements.js`)

| Hook | Endpoint | Éxito | 404, 409 o escritura ambigua |
|---|---|---|---|
| `useCreateElement` | `POST /api/elements` | El elemento devuelto se escribe en la caché del detalle; se invalidan todos los listados. | Se invalidan los listados. |
| `useUpdateElement` | `PATCH /api/elements/:id` | Ídem: detalle actualizado sin otra petición y listados invalidados. | Se invalidan el detalle y los listados (se vuelven a leer). |
| `useChangeElementStatus` | `POST …/deactivate` \| `reactivate` | Ídem. | Ídem. |

Las tres invalidan además los listados de relaciones (`['relationships']`), que muestran el nombre, el tipo y el estado de cada vecino.

**Relaciones** (`features/relationships/useRelationships.js`):

| Hook | Endpoint | Éxito | 404, 409 o escritura ambigua |
|---|---|---|---|
| `useCreateDependency`, `useDeleteDependency` | `POST`/`DELETE` de `…/dependencies` | Se invalidan las dependencias de **los dos** elementos (la relación aparece en `dependsOn` de uno y en `dependents` del otro). | Además, el detalle de ambos y los listados de elementos: el rechazo puede deberse a un cambio de estado o a un elemento que ya no existe. |
| `useCreateConnection`, `useDeleteConnection` | `POST`/`DELETE` de `…/connections` | Se invalidan las conexiones de los dos elementos. | Ídem. |

- **Sin actualizaciones optimistas:** una relación solo se muestra cuando el backend la ha aceptado; el backend podría rechazarla por ciclo, duplicado o estado.

- **Listados:** se invalidan **todos** (`['elements', 'list']`), porque un cambio puede alterar filtros, orden, totales y páginas. Los visibles se vuelven a pedir al momento; los demás, al volver a mostrarse.
- **Errores:** un 400 o un 503 no tocan la caché (no se escribió nada). Un 404, un 409 o una escritura sin respuesta sí, porque el estado mostrado puede no ser el real. En el último caso, la lectura puede adelantarse a la escritura (ver «Reconciliación de escrituras ambiguas»).
- **Formularios:** el estado de cada formulario es local (`useState`). No hay estado global.

### Reconciliación de escrituras ambiguas

Tras una escritura sin respuesta, la interfaz:

1. **No la presenta como fallo.** El aviso dice que **no se pudo confirmar** («No se pudo confirmar el registro», «No se pudo confirmar si los cambios se guardaron», «No se pudo confirmar la desactivación de…»). Se muestra en tono de advertencia y se anuncia como alerta.
2. **Vuelve a leer el estado real:** invalida el detalle y los listados, que se piden de nuevo con `GET`.
3. **No presenta esa lectura como definitiva.** Un `GET` no pasa por la cola de escritura del backend, así que puede llegar **antes** de que termine la escritura original, que puede seguir en la cola o en su transacción. Por eso el aviso dice que el estado mostrado puede no reflejar todavía la operación y que debe comprobarse de nuevo antes de repetirla.
4. **No reintenta:** repetir la escritura es decisión del usuario.
   - En el alta, el aviso advierte del riesgo de duplicado: `name` no es único y el backend no tiene idempotencia entre peticiones distintas.
   - En la edición, repetir el guardado deja los mismos valores.
5. **Conserva el formulario** con lo escrito.

En las relaciones se aplica lo mismo («No se pudo confirmar si la dependencia se agregó», «…si la conexión se eliminó»…): el diálogo se cierra, se releen los listados de los dos elementos y el aviso indica que la lista puede no reflejar todavía la operación. Repetir es seguro para el grafo: un alta ya aplicada responde 409 (duplicado) y una baja ya aplicada, 404. El backend documenta que un reintento interno de `executeWrite` también puede dar esas respuestas aunque la operación se aplicara (`api-relaciones.md`, «Reintentos tras un resultado ambiguo»); por eso, tras un 404 o un 409, la interfaz muestra el mensaje y vuelve a consultar el estado real.

La semántica del backend no cambia: la interfaz no puede saber cuándo termina una escritura que ya no espera.

## Estilos e identidad visual

- **CSS Modules** por componente (incluidos en Vite) y **variables CSS** en `src/styles/tokens.css`. Sin frameworks de CSS.
- **Paleta:** base sobria azul marino y grises fríos, y un único acento verde azulado (conectividad del grafo). El verde, el gris y el rojo se reservan para estados reales (activo, inactivo, error).
- **Tipografía** del sistema (sin descargas externas) y monoespaciada para identificadores.
- **Estructura:** barra lateral oscura con secciones (General, Infraestructura, Operación); barra superior con la sección actual y los indicadores de conexión; área principal ancha (máx. 1440 px) con tarjetas y tablas.
- **Responsivo:**
  - por debajo de 1100 px (tableta), la barra lateral se compacta a iconos y el detalle pasa a una columna;
  - por debajo de 720 px, los indicadores ocultan su texto;
  - las tablas se desplazan horizontalmente si no caben.
- **Accesibilidad:**
  - foco visible y regiones con nombre accesible; `aria-current` en la navegación;
  - `role="alert"` en los errores y `role="status"` en los avisos de éxito o advertencia;
  - esqueletos ocultos a lectores de pantalla; `prefers-reduced-motion` respetado;
  - formularios con `<label>` asociado, `aria-required`, `aria-invalid` y errores enlazados con `aria-describedby`; foco en el primer campo con error;
  - diálogos `role="alertdialog"` con `aria-modal`, foco inicial en la opción segura (cancelar), foco atrapado con Tab, Escape para cancelar (salvo con la operación en curso) y foco devuelto al botón que lo abrió;
  - acciones de fila con nombre accesible completo («Desactivar SRV-WEB-01»).
- **Formularios y diálogos:** mismos controles, bordes y colores que la barra de filtros. El formulario usa dos columnas en escritorio y una por debajo de 720 px; el diálogo se ajusta al ancho disponible.
- **Animaciones:** solo el brillo de los esqueletos de carga, sin degradados decorativos.

## Panel operativo

Página de inicio (`/`, `features/dashboard/DashboardPage.jsx`), título «Dashboard». Contrato del endpoint en `api-dashboard.md`.

### Datos

- `GET /api/dashboard/summary` (`services/api/dashboard.js`): una petición por carga. Se comprueba la forma completa de la respuesta (catálogos completos, enteros no negativos, referencias `{ id, name }` o `null`); una respuesta 2xx distinta es un error. Se conservan solo las propiedades del contrato: un `email` u otra propiedad inesperada se descarta.
- Las tarjetas de estado reutilizan `useBackendHealth` y `useNeo4jHealth` (las mismas consultas que la barra superior, sin duplicar peticiones).

### Secciones

- **Encabezado:** título, descripción, fecha de generación del resumen y botón «Actualizar» (vuelve a pedir el resumen y la salud; desactivado y «Actualizando…» mientras tanto).
- **Infraestructura:** elementos (total, activos, inactivos) y técnicos (total, activos, inactivos), y los tipos con al menos un elemento. Enlaces: `/elements`, `/elements?status=active|inactive`, `/elements?kind=<tipo>`, `/technicians`, `/technicians?active=true|false`.
- **Incidentes:** abiertos (`/incidents?status=open`), en curso (`/incidents?status=in_progress`), activos y activos sin técnico (sin enlace: el listado no tiene esos filtros). Distribución por gravedad con barras CSS decorativas (`aria-hidden`) y la cifra y el porcentaje en texto; cada gravedad enlaza a `/incidents?severity=<valor>`. Carga de técnicos: hasta 5, enlace a `/technicians/:id`, «Inactivo» señalado, y un mensaje si nadie tiene incidentes activos.
- **Incidentes recientes:** tabla con enlaces al incidente, al elemento y al técnico («Sin asignar» si no hay).
- **Estado del sistema** (backend y Neo4j) y **Accesos rápidos** a los cinco módulos restantes.

### Estados

- Carga: esqueleto con `role="status"`.
- Error sin datos: `ErrorState` con «Reintentar». Error al actualizar con datos: se conservan los datos anteriores con un aviso.
- Grafo vacío (sin elementos, incidentes ni técnicos): estado vacío con «Nuevo elemento» y «Nuevo técnico».
- Disponibilidad parcial: el resumen y la salud son consultas independientes; si una falla, el resto se muestra.

### Caché

- Clave `['dashboard', 'summary']` (`dashboardKeys.js`), con la política global (`staleTime` 30 s, sin recarga al volver a la ventana, reintento único de errores transitorios). Sin sondeo periódico.
- `invalidateDashboard(queryClient)` se llama en las mutaciones de Elements (crear, editar, desactivar, reactivar), Incidents (crear, editar, iniciar, resolver, cerrar, eliminar, asignar, reasignar, desasignar) y Technicians (crear, editar, desactivar, reactivar), tanto al confirmarse como ante un resultado incierto (404, 409 o escritura ambigua). Las relaciones (`DEPENDS_ON`, `CONNECTED_TO`) no afectan a las métricas y no lo invalidan. Si el panel no está en pantalla, no se hace ninguna petición hasta abrirlo.
- `dashboardKeys.js` no depende de React ni del panel, para que los fragmentos diferidos de Incidentes y Técnicos lo importen sin arrastrar el panel.

## Gestión de elementos

### Operaciones disponibles

| Operación | Dónde | Endpoint |
|---|---|---|
| Consultar el inventario | `/elements` | `GET /api/elements` |
| Registrar | Botón «Registrar elemento» del inventario → `/elements/new` | `POST /api/elements` |
| Ver el detalle | Nombre del elemento → `/elements/:id` | `GET /api/elements/:id` |
| Editar | «Editar» en el detalle o en la fila del inventario (abre el detalle en modo edición) | `PATCH /api/elements/:id` |
| Desactivar | Botón contextual (elementos activos), en el detalle o en la fila, **con confirmación** | `POST /api/elements/:id/deactivate` |
| Reactivar | Botón contextual (elementos inactivos), en el detalle o en la fila, sin confirmación | `POST /api/elements/:id/reactivate` |

No existe eliminación física (modelo 6.14): la baja es la desactivación.

### Formularios (`ElementForm`, `elementForm.js`)

- **Campos:** exactamente los que admite el backend: Nombre y Tipo (obligatorios), Descripción y Ubicación (opcionales). No hay campos de estado, identificador ni fechas.
- **Alta:** el tipo empieza sin seleccionar. Una nota indica que el backend asigna el identificador y las fechas y registra el elemento como activo.
- **Edición:** el formulario parte de la versión mostrada al pulsar «Editar». Si un opcional se vacía, se elimina. «Guardar cambios» solo se habilita si hay cambios reales (los espacios iniciales y finales no cuentan).

### Validación

- **Antes de enviar**, solo las reglas que documenta el backend: nombre no vacío tras recortar y tipo del catálogo. Los errores se muestran junto a cada campo, el foco va al primero y no se hace ninguna petición.
- **Sin longitudes máximas inventadas:** ni el backend ni el modelo v0.3 las definen. El único límite es el tamaño del cuerpo (100 kB, error 413), que se muestra como cualquier otro error del servidor.
- **Normalización:** recorte de espacios y omisión de opcionales vacíos, igual que el backend.
- **El servidor decide:** cualquier 4xx se muestra con su mensaje público en un aviso dentro del formulario. **Lo escrito se conserva:** el formulario no se desmonta ni se limpia.

### Prevención de envíos duplicados

- Bloqueo síncrono (`useRef`) además del estado `isPending` de la mutación. Un doble clic o Intro repetido produce **una** petición.
- Mientras se envía:
  - los campos y botones se deshabilitan;
  - el botón muestra «Registrando…» o «Guardando…»;
  - en desactivar, el diálogo muestra «Desactivando…», sus botones se deshabilitan y Escape no lo cierra.
- En el inventario solo puede haber **una** operación de estado a la vez: todas las acciones de estado se deshabilitan hasta que termine.

### Cambios sin guardar (`hooks/useUnsavedChangesGuard.js`)

- **Cancelar:** con cambios, el formulario pide confirmación («¿Descartar los cambios?»).
- **Navegar dentro de la aplicación** (menú, enlaces, atrás): se bloquea con `useBlocker` hasta confirmar «Salir sin guardar».
- **Cerrar o recargar la pestaña:** aviso nativo del navegador (`beforeunload`).
- Tras guardar o registrar, salir ya no pide confirmación.

### Ciclo de vida

- **Botón contextual:** «Desactivar» para elementos activos y «Reactivar» para los inactivos, en el detalle y en cada fila.
- **Desactivar:** pide confirmación. El diálogo explica que es una baja lógica que conserva relaciones e incidentes y que los elementos inactivos no participan en el análisis de impacto.
- **Resultado:** aviso de éxito o, si el backend devuelve advertencias, aviso de advertencia con su texto.
- **Conflictos (409):** se muestra el mensaje del backend y se vuelven a leer el detalle y los listados. La interfaz pasa a reflejar el estado real (p. ej. el botón cambia a «Reactivar»).

## Gestión de relaciones

Área **Relaciones** del detalle de cada elemento (`features/relationships/ElementRelationships.jsx`), debajo de sus propiedades. Siempre opera sobre el elemento **persistido**.

### Secciones

| Sección | Contenido | Acciones |
|---|---|---|
| **Este elemento depende de** (`DEPENDS_ON`, icono →) | `dependsOn`: elementos que el actual necesita para funcionar. | Agregar dependencia; eliminar cada una. |
| ↳ **Elementos que dependen de este** | `dependents`: los que se ven afectados si el actual falla. Grupo separado, con la flecha invertida. | Solo consulta: se gestionan desde el detalle del elemento dependiente, donde son «sus» dependencias. |
| **Elementos conectados** (`CONNECTED_TO`, icono ↔) | `connections`: vecinos sin dirección. Una fila por pareja, tal como la devuelve la API. | Agregar conexión; eliminar cada una. |

- Cada fila muestra el nombre (enlace a su detalle, que conserva el contexto del inventario), el tipo, la insignia de estado y el identificador (los nombres no son únicos).
- Los vecinos **inactivos** se muestran con su estado; sus relaciones se pueden eliminar.
- `DEPENDS_ON` y `CONNECTED_TO` usan iconos, textos y etiquetas distintos. Las dependencias se describen con «depende de»; las conexiones, con «conectado con» y «entre ambos elementos», nunca como origen y destino.
- Cada sección tiene estado de carga, vacío («No depende de ningún elemento.», «No tiene conexiones.») y error con reintento.

### Selector de elementos (`ElementPicker.jsx`)

- Consulta `GET /api/elements` solo con parámetros admitidos: `status=active`, `search` (nombre, coincidencia parcial; máximo 100 caracteres, el límite del backend), `sortBy=name`, `sortOrder=asc`, `page` y `limit=10`. La búsqueda espera 300 ms tras la última tecla. No se descarga el inventario completo: se pagina con «Anteriores» y «Siguientes».
- Solo candidatos **activos** (modelo 6.6). El elemento actual se excluye (autorrelación). Los ya relacionados aparecen deshabilitados («Ya es dependencia», «Ya conectado»).
- Grupo de botones de opción nativos: flechas del teclado para moverse, nombre accesible con nombre, tipo y estado, y número de resultados anunciado. Estados de carga, sin resultados y error con reintento.
- No calcula ciclos: lo decide el backend.

### Alta

1. «Agregar dependencia» / «Agregar conexión» abre un diálogo modal con el selector (foco en la búsqueda).
2. Al elegir, una vista previa confirma el sentido: ««Portal Web» dependerá de «Base de datos».» o ««A» y «B» quedarán conectados.».
3. Antes de enviar se comprueba que hay selección, que no es el elemento actual y que no hay otra petición en curso (bloqueo síncrono además del estado de la mutación).
4. Éxito: el diálogo se cierra, el listado se vuelve a leer, se muestra la confirmación y el usuario sigue en el detalle.
5. Rechazo (400, 404, 409, 413, 503, 500): el diálogo sigue abierto con el mensaje (los 5xx distintos de 503 usan el mensaje genérico del cliente). Tras un 404 o un 409 se releen los datos y el selector deja de ofrecer, por ejemplo, un candidato que se desactivó.
6. Sin respuesta: ver «Reconciliación de escrituras ambiguas».

### Baja

- Diálogo de confirmación (`alertdialog`, foco en «Cancelar») que aclara que solo se elimina la relación y que ningún elemento se elimina ni cambia de estado. Para las conexiones: «Se eliminará la conexión entre A y B».
- Mientras se elimina, el botón muestra «Eliminando…», el diálogo no se puede cerrar y las demás acciones de la sección quedan deshabilitadas.
- Resultado con aviso en la sección; 404 o 409, con relectura.
- **Foco:** cuando la baja retira la fila (éxito, o 404 porque la relación ya no existía), el foco pasa al encabezado de la sección («Este elemento depende de» o «Elementos conectados»), que admite foco programático (`tabIndex="-1"`) sin entrar en el orden de Tab. Al cancelar, o si la fila sigue (error), el foco vuelve al botón que abrió la confirmación. `Dialog` y `ConfirmDialog` admiten para ello `fallbackFocusRef` (destino si el control original ya no está en el documento) y `preferFallbackFocus` (quien abre el diálogo anuncia que ese control va a desaparecer: la fila se retira al releer el listado, después de cerrar el diálogo). Los demás diálogos no los usan y conservan su comportamiento.
- **Foco tras una baja sin respuesta:** el foco vuelve primero al botón de la fila. Cuando termina la relectura del listado que lanzó la mutación (se observa su promesa con `refetchQueries` y `cancelRefetch: false`, que se une a la petición en curso sin lanzar otra; sin temporizadores), si la relación ya no aparece y el foco sigue en ese botón, o se perdió al retirarse la fila, pasa al encabezado de la sección. Si la relación sigue, o el usuario ya movió el foco a otro control, no se toca. Solo se gestiona el foco: el aviso sigue diciendo que el resultado no está confirmado, porque la ausencia de la relación no prueba que esta petición se aplicara.

### Reglas de interfaz

- **Escrituras:** pasan por el cliente central con el tiempo máximo de escritura (60 s) y nunca se reintentan automáticamente; una escritura sin respuesta se trata como en «Reconciliación de escrituras ambiguas».
- **Modo edición:** mientras se edita el elemento, las relaciones se ven pero no se pueden crear ni eliminar («Guarda o cancela los cambios del elemento para gestionar sus relaciones.»).
- **Elemento inactivo:** no se ofrecen altas (el backend las rechazaría); las bajas sí, como limpieza (modelo 6.15). Desactivar un elemento no elimina sus relaciones: siguen visibles.
- El área del detalle no dibuja un grafo: la vista gráfica es el explorador de `/relationships` (enlace «Explorar en mapa»; ver `graph-explorer.md`), que es solo de consulta. «Analizar impacto» abre `/impact?elementId=<id>` (ver `impact-analysis-ui.md`).

## Variables de entorno

El frontend **no necesita variables de entorno** desde Authentication Foundation V1 (mismo origen). `VITE_API_BASE_URL` ya no se usa. Para que el proxy de desarrollo apunte a otro puerto del backend, exportar en el shell `MAPATI_BACKEND_URL` (p. ej. `http://localhost:3001`); la lee `vite.config.js` y no llega al código del navegador.

Vite incluye en el código del navegador **todas** las variables `VITE_*`. Por eso aquí solo puede haber valores públicos: nunca credenciales ni datos de Neo4j, que solo existen en el `.env` del backend.

`frontend/.env` y `frontend/.env.local` están excluidos por el `.gitignore` raíz.

## Ejecución local

```bash
# 1. Backend (otra terminal), con su .env configurado
cd backend
npm install
npm run dev            # http://localhost:3000

# 2. Frontend
cd frontend
npm install
npm run dev            # http://localhost:5173  (abrir con «localhost», no 127.0.0.1)
```

Requiere Node.js 24 o superior (`engines`).

## Build

```bash
cd frontend
npm run build          # genera dist/ (excluido de Git)
npm run preview        # sirve dist/ en http://localhost:5173
```

El build no contiene la dirección del backend: usa rutas relativas. `npm run preview` también reenvía `/api` y `/auth` al backend.

### Carga diferida

Tres secciones se cargan bajo demanda con `lazy` del router de datos (`lazyRoute` en `routes.jsx`):
- el explorador gráfico (`/relationships`, por Cytoscape);
- los incidentes (`/incidents`, `/incidents/new` y `/incidents/:id`, un único fragmento);
- los técnicos (`/technicians`, `/technicians/new` y `/technicians/:id`, un único fragmento).

El Panel, Elementos y Análisis de impacto van en el fragmento inicial y no descargan ninguna de las tres. Las consultas de técnicos que comparten Incidentes y Técnicos (`useTechnicians`) quedan en un fragmento común pequeño, que Vite separa sin configuración.

- **Abrir por URL:** `RouteLoading` aparece dentro del layout mientras llega el fragmento. Es un esqueleto con la forma de una página y el aviso «Cargando la sección…».
- **Navegar dentro de la aplicación:** se conserva la página actual, con una barra de progreso bajo la barra superior (tras 150 ms), un aviso accesible y `aria-busy` en `<main>`.
- **Si la descarga falla:** `RouteErrorPage` aparece dentro del layout, sin el texto interno del error, con «Reintentar» (recarga la página).
- **Proveedores:** no se duplican. Los fragmentos diferidos usan el mismo `QueryClient`, cliente HTTP y router.
- **Cambios sin guardar:** el bloqueo (`useBlocker`) actúa antes de descargar la ruta de destino.

Build de producción:

| Fragmento | Tamaño | Gzip | Se descarga |
|---|---|---|---|
| `index-*.js` | 460,09 kB | 139,98 kB | Siempre (448,85 kB / 137,20 kB antes del panel operativo; 493,11 kB / 147,79 kB antes de diferir Incidentes) |
| `index-*.css` | 33,08 kB | 6,67 kB | Siempre (29,66 kB / 6,08 kB antes del panel operativo) |
| `IncidentsRoutes-*.js` + `.css` | 45,66 kB + 5,14 kB | 12,83 kB + 1,36 kB | Al abrir Incidentes |
| `TechniciansRoutes-*.js` | 22,81 kB | 7,16 kB | Al abrir Técnicos |
| `useTechnicians-*.js` | 2,83 kB | 1,15 kB | Al abrir Incidentes o Técnicos |
| `GraphExplorerPage-*.js` + `.css` | 474,95 kB + 6,29 kB | 150,07 kB + 1,65 kB | Al abrir el mapa |

Sin `manualChunks` ni dependencias añadidas, y sin advertencias del build. El panel operativo es la página de inicio y va en el fragmento inicial (+11,2 kB, +2,8 kB gzip): no usa bibliotecas de gráficos y no importa los módulos diferidos (las etiquetas de gravedad y estado de incidentes están en `utils/format.js`). Detalle en `incidents-ui.md` («Carga diferida y rendimiento»), `technicians-ui.md` («Carga diferida») y `graph-explorer.md`.

`dist/` es estático. Para servirlo en producción hace falta un servidor que devuelva `index.html` en cualquier ruta (enrutado del lado del cliente).

## Despliegue: consideraciones operativas

> **Actualización (Authentication Foundation V1):** el despliegue previsto es de mismo origen: un proxy inverso sirve `dist/` y reenvía `/api` y `/auth` al backend sin alterar `Origin`; `FRONTEND_ORIGIN` es el origen público (`https`) y la configuración de Auth0 es obligatoria en producción (`api-autenticacion.md`, `docs/seguridad/auth0-setup-v1.md`). Ya no hace falta un build por entorno ni CORS para la aplicación. Las viñetas siguientes describen el esquema anterior. No exponer MapaTI fuera de un entorno local de confianza antes de completar RBAC.

- **Origen admitido hoy:** el backend solo permite por CORS `http://localhost:5173` (`FRONTEND_ORIGIN` en `backend/.env.example`).
- **Desarrollo local:** el frontend debe ejecutarse y abrirse en esa dirección exacta (`npm run dev` o `npm run preview`, ambos fijados a `localhost:5173`).
- **Despliegue:** antes de publicar el frontend en otro dominio, hay que configurar el CORS del backend para ese dominio (`FRONTEND_ORIGIN` con el origen exacto, p. ej. `https://mapati.ejemplo.org`). Si no se hace, el navegador bloqueará todas las peticiones y la interfaz mostrará «No se pudo conectar con el backend». Esta etapa no modifica el backend ni su configuración CORS.
- **URL de la API en el build:** `VITE_API_BASE_URL` se incorpora al código durante `npm run build`; no se lee en tiempo de ejecución. Hay que generar un build por entorno con la URL de su backend, por ejemplo `VITE_API_BASE_URL=https://api.mapati.ejemplo.org npm run build`, o con un `.env.production` local no versionado.
- **Sin secretos:** el valor queda visible en el JavaScript publicado. Es una dirección pública, nunca una credencial.

## Pruebas

```bash
cd frontend
npm test               # vitest run
npm run test:watch
```

27 archivos y 458 pruebas, con `fetch` simulado y sin red:

| Archivo | Cubre |
|---|---|
| `services/api/client.test.js` | URL base, construcción de la consulta, JSON, 204, errores 400/404/413/500/502/503 con `code`, red, tiempo máximo (también durante la lectura del cuerpo), cancelación, falta de configuración, ausencia de `Content-Type` en GET y en POST sin cuerpo, tiempo de escritura y escrituras ambiguas. |
| `services/api/endpoints.test.js` | Endpoints de elementos (listado, detalle, alta, edición, desactivar y reactivar sin cuerpo, advertencias, 409) y salud; validación de forma; 503 de Neo4j como estado. |
| `services/api/contracts.test.js` | Catálogos, campos editables y límites comparados con el backend; los estados producidos por URL inválidas pasan la validación real del backend. |
| `features/elements/listParams.test.js` | Saneado de la URL (enteros estrictos, enumerados exactos, repetidos, desconocidos, búsqueda por puntos de código), ida y vuelta URL↔estado, reglas de página 1 y sentido predeterminado. |
| `features/elements/elementForm.test.js` | Validación previa, normalización, cuerpos de alta y edición (solo cambios, `null` al vaciar), ausencia de longitudes inventadas; cuerpos generados aceptados por la validación real del backend. |
| `features/elements/ElementsManagement.test.jsx` | Alta: correcta, validaciones, opcionales, 400, 409 genérico, 503, sin respuesta (no confirmada, aviso de duplicado, sin reintento), envíos duplicados, «Registrar otro», caché e inventario actualizado. Cambios sin guardar: cancelar, menú lateral (`useBlocker`), `beforeunload`. Edición: guardado de solo los cambios, cancelación, validación, 400, 404, sin respuesta (no confirmada, relectura, sin reintento), guardado en curso, elemento inactivo, edición desde la fila. Ciclo de vida: confirmación, desactivar, advertencias, reactivar, 409 con relectura, sin respuesta (no confirmada, estado releído provisional, sin reintento), acciones desde el inventario. Accesibilidad de diálogo y formulario. |
| `services/api/relationships.test.js` | Endpoints de relaciones: rutas, métodos, cuerpos (`requiredId`, `elementId`), `DELETE` sin cuerpo y 204, validación de forma, 404 y 409 con su mensaje, escritura ambigua sin reintento; cuerpos aceptados por la validación real del backend. |
| `features/relationships/Relationships.test.jsx` | Dependencias: listado con dirección, dependientes aparte, vacío, alta, baja, autorrelación, duplicado, ciclo, inexistente, inactivo, 503, ambiguo al crear y al eliminar, 404 al eliminar, caché de los dos extremos. Conexiones: listado desde ambos extremos, vacío, alta, baja con elemento inactivo, duplicado, autorrelación, elemento inactivo, relaciones visibles tras desactivar, ambiguo. Selector: parámetros, solo activos, exclusión del actual, carga, sin resultados, error, accesibilidad. Integración: navegación con contexto, modo edición, carga y error de listados, envíos duplicados, 500. Foco tras eliminar: encabezados con `tabIndex=-1`, cancelar, última fila, fila con otras restantes, 404 y fallo; baja ambigua con la relación ausente o presente tras la relectura, espera a la relectura y usuario que mueve el foco (resultado no confirmado y sin reintento). |
| `features/elements/ElementsPage.test.jsx` | Esqueletos, tabla y opcionales; filtros, búsqueda con espera, orden, paginación y tamaño de página; vacío, sin coincidencias, página fuera de rango; error de red con reintento, 400 y 500; detalle, 404 y 400, volver conservando filtros. |
| `features/graph/graphModel.test.js`, `useGraphExplorer.test.jsx`, `GraphExplorer.test.jsx`, `GraphLifecycle.test.jsx`, `GraphSynthetic.test.jsx` | Explorador gráfico: transformación, dirección, dedupe, selector de raíz, `rootId`, expansión, concurrencia y restablecimiento, caché y su alcance, errores, interfaz, accesibilidad, ciclo de vida de Cytoscape (también en StrictMode) y grafos sintéticos de 25 a 200 elementos. Cytoscape real en modo headless (`vi.mock` solo en pruebas). Detalle en `graph-explorer.md`. |
| `services/api/impact.test.js`, `features/impact/impactModel.test.js`, `ImpactAnalysisPage.test.jsx`, `features/graph/GraphImpact.test.jsx` | Análisis de impacto: contrato y su validación (respuestas construidas con el backend real), errores, cancelación; modelo puro; pantalla `/impact` (selector, URL, ejecución, resultados, truncado, inactivo, reanálisis, errores, caché, StrictMode, teclado, navegación, detalle del elemento); overlay en el mapa, URL `rootId`/`impactId`, afectados fuera del mapa, limpiar, respuestas antiguas y ciclo de vida. Detalle en `impact-analysis-ui.md`. |
| `services/api/incidents.test.js`, `features/incidents/incidentModel.test.js`, `IncidentsPage.test.jsx`, `IncidentDetail.test.jsx` | Incidentes: contratos frente al backend, las 10 operaciones, errores 400/404/409/413/503/500, ambigüedad, cancelación; modelo puro con cuerpos y parámetros aceptados por la validación real; inventario, registro, detalle, edición, ciclo de vida, eliminación, asignación, integración con elementos, impacto y mapa, StrictMode y teclado. Backend simulado con la validación real (`test/incidentsBackend.js`). Detalle en `incidents-ui.md`. |
| `app/IncidentsLazy.test.jsx`, `app/LazyRouteStates.test.jsx`, `app/LazyRouteError.test.jsx` | Carga diferida de Incidentes y estados de las rutas diferidas: qué secciones no lo cargan, carga única para sus tres rutas, rutas por URL, proveedores únicos, estado de carga, error de descarga y cambios sin guardar. Detalle en `incidents-ui.md`. |
| `services/api/technicians.test.js`, `features/technicians/technicianModel.test.js`, `Technicians.test.jsx`, `app/TechniciansLazy.test.jsx` | Técnicos: contratos, las 6 operaciones y sus errores; modelo puro (patrón de email igual al del backend, cuerpos y URL aceptados por la validación real); listado, registro, detalle, edición, ciclo de vida, integración con el selector de Incidentes, StrictMode y carga diferida. Detalle en `technicians-ui.md`. |
| `app/App.test.jsx` | Navegación (seis módulos disponibles), enlace activo, 404 de ruta, barra superior; panel con Neo4j conectado, 503, backend detenido y sin configuración; accesos rápidos; política de reintentos. |
| `features/dashboard/DashboardPage.test.jsx`, `dashboardInvalidation.test.jsx` | Panel operativo: encabezado, cifras y enlaces (solo filtros reales), distribución por gravedad con texto accesible, carga de técnicos (vacía e inactivos), recientes con enlaces, navegación; carga, vacío, error y reintento, forma inválida, disponibilidad parcial, una sola petición, «Actualizar», actualización fallida con datos conservados, propiedades fuera del contrato descartadas. Invalidación del resumen tras cada escritura de Elements, Incidents y Technicians (éxito y errores inciertos), no tras un 400; mutaciones sin reintento. |
| `components/common/components.test.jsx` | Paginación, estados de error y vacío, avisos (`Notice`), insignias, formato de fechas y duraciones; `Dialog` y `ConfirmDialog`: foco inicial, Tab y Mayús+Tab circulares, Escape, operación en curso, restauración del foco y destino alternativo. |

## Limitaciones conocidas

- Las escrituras de la interfaz (elementos, relaciones, incidentes y técnicos) no se han ejecutado contra AuraDB (restricción de estas fases): se validan con pruebas de contrato contra la validación real del backend y con un backend simulado en las pruebas, que reproduce sus reglas documentadas.
- Edición concurrente: última escritura gana (el backend no tiene control optimista). El formulario no detecta que otro usuario haya cambiado el elemento mientras se edita.
- Escrituras ambiguas: la interfaz no puede confirmar su resultado. La relectura puede adelantarse a una escritura aún en curso, y en el alta repetir puede crear un duplicado.
- Las advertencias de desactivar y reactivar se muestran como texto. No enlazan con los incidentes del elemento ni con el área de relaciones.
- Relaciones: los ciclos solo los detecta el backend; la interfaz no anticipa cuáles se rechazarán. La lista de un elemento puede quedar desactualizada si otro usuario cambia sus relaciones (se corrige al recargar o tras un 404/409). Los listados no se paginan (decisión del backend).
- Las dependencias entrantes (`dependents`) son de solo consulta en el detalle del elemento requerido.
- El comportamiento responsivo se ha revisado en CSS, no con pruebas automatizadas: jsdom no aplica media queries.
- Técnicos: sin fechas (el modelo no las define), el detalle no lista los incidentes del técnico (el backend no ofrece ese filtro) y sus escrituras no se han ejecutado desde el navegador contra AuraDB (el endpoint `PATCH` sí está validado en AuraDB mediante la API, campaña del 2026-12-07). Limitaciones completas en `technicians-ui.md`.
- Incidentes: sin historial de transiciones (el backend no lo guarda), escrituras no ejecutadas contra AuraDB en esta fase. Limitaciones completas en `incidents-ui.md`.
- Análisis de impacto: resultado de una ejecución (no se actualiza solo); el truncamiento no indica cuántos afectados faltan; los afectados fuera del mapa no se dibujan. Limitaciones completas en `impact-analysis-ui.md`.
- Explorador gráfico: solo consulta. No es una fotografía simultánea de la infraestructura (consultas por elemento, actualización manual) y no tiene límite visual. Limitaciones completas en `graph-explorer.md`.
- Autenticación (Authentication Foundation V1): pantalla `/login`, todas las páginas protegidas y «Cerrar sesión». Restricciones por rol (RBAC V1) y página `/audit` (Audit Trail V1): ver «Permisos por rol». Detalle en `api-autenticacion.md` y `api-audit.md`.
- Panel operativo: no se actualiza solo (sin sondeo; «Actualizar» o invalidación tras escrituras de esta pestaña). Los cambios hechos desde otra pestaña u otro usuario se ven al refrescar o cuando la caché caduca (30 s) y se vuelve al panel. «Activos» y «Activos sin técnico» no enlazan a un listado: `/incidents` no tiene esos filtros. Limitaciones del endpoint en `api-dashboard.md`.
- La búsqueda distingue acentos (comportamiento del backend: «avila» no encuentra «Ávila»).
- Sin linter.
- La URL de la API queda fijada al construir.
- Las pruebas usan jsdom; no hay pruebas de extremo a extremo en navegador. El lienzo del explorador se comprobó a mano en un navegador con una API simulada, no con pruebas automatizadas.

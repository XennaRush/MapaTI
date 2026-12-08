# Interfaz de incidentes (V1)

Gestión de incidentes en el frontend: inventario, registro, detalle, edición, ciclo de vida, eliminación y asignación de técnicos activos. Conecta cada incidente con su elemento afectado, con el análisis de impacto y con el mapa de la infraestructura.

Contrato del backend: `api-incidentes.md` (rutas en `backend/src/routes/incidents.routes.js`, validación en `backend/src/validation/incident.validation.js`, reglas en `backend/src/services/incident.service.js`) y, para el selector de técnicos, `api-tecnicos.md`. **Esta entrega no cambió el backend, el modelo v0.3, el Cypher ni los contratos.** Al revisar el código y la documentación no se encontraron discrepancias. (La administración de técnicos añadió después `PATCH /api/technicians/:id`, sin efecto en los contratos de incidentes: ver `technicians-ui.md`.)

## Rutas

| Ruta | Pantalla | API |
|---|---|---|
| `/incidents` | Inventario con búsqueda, filtros, orden y paginación en la URL | `GET /api/incidents`; `GET /api/elements/:id` (nombre del filtro por elemento) |
| `/incidents/new` | Registro. `?elementId=<uuid>` preselecciona el elemento afectado | `GET /api/elements` (selector), `GET /api/elements/:id`, `POST /api/incidents` |
| `/incidents/:id` | Detalle y administración | `GET`, `PATCH` y `DELETE /api/incidents/:id`; `POST /api/incidents/:id/start` \| `resolve` \| `close`; `PUT` y `DELETE /api/incidents/:id/technician`; `GET /api/technicians` (selector) |

Desde el detalle de un elemento (`/elements/:id`): **Registrar incidente** (`/incidents/new?elementId=<id>`) y **Ver los incidentes de este elemento** (`/incidents?elementId=<id>`). Las tres pantallas se cargan bajo demanda en un fragmento propio (ver «Carga diferida y rendimiento») y no usan Cytoscape.

## Arquitectura

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Contratos | `services/api/contracts.js` | Catálogos (`severity`, `status`), campos editables, orden, predeterminados y límites. `incidents.test.js` los compara con las constantes del backend. |
| API | `services/api/incidents.js` | Las 10 operaciones de incidentes por el cliente HTTP centralizado. Valida la forma de cada respuesta 2xx y copia solo las propiedades del contrato. |
| Técnicos | `features/technicians/useTechnicians.js` (`useActiveTechnicianOptions`) | Consulta compartida con la administración de técnicos (`technicians-ui.md`). Su `select` **descarta el `email`** antes de entregar los técnicos al selector. |
| Modelo | `features/incidents/incidentModel.js` | Funciones puras: etiquetas, transición disponible por estado, permisos por estado, cuerpos de alta y edición, estado del inventario ↔ URL, resultado de una operación fallida. |
| Hooks | `features/incidents/useIncidents.js` | Consultas y mutaciones de TanStack Query con su política de caché. |
| Pantallas | `IncidentsPage`, `IncidentCreatePage`, `IncidentDetailPage` | Inventario, registro y detalle. |
| Componentes | `IncidentsFilters`, `IncidentsTable`, `IncidentForm`, `IncidentBadges`, `IncidentTechnician` | Filtros, tabla, formulario, insignias y ciclo de vida, técnico y selector. |

Reutiliza `ElementSearchPicker` (selector de elementos), `useUnsavedChangesGuard`, `ConfirmDialog`, `Dialog`, `Notice`, `Pagination` y la estructura visual de Elementos (`elements.module.css`). No hay otro cliente HTTP ni otro gestor de estado global.

## Inventario (`/incidents`)

- **Columnas:** título (enlace al detalle, con el UUID), gravedad, estado, elemento afectado (nombre con enlace, tipo y estado), técnico asignado (o «Sin asignar»; «Inactivo» si lo está), fecha de reporte y última actualización.
- **Sin N+1:** `GET /api/incidents` ya devuelve `element { id, name, kind, status }` y `technician { id, name, active }` de cada incidente. La tabla no hace ninguna petición por fila.
- **Búsqueda:** `search`, sobre el título, sin distinguir mayúsculas, con 350 ms de espera al escribir y como máximo 100 caracteres.
- **Filtros:** `status` y `severity` (catálogos exactos del backend) y `elementId` (UUID). El filtro por elemento se muestra aparte, con el nombre del elemento (una consulta), un enlace a su ficha y la opción de quitarlo.
- **Orden:** `sortBy` entre `reportedAt`, `updatedAt`, `title`, `severity` y `status`. Cambiar de campo aplica su sentido predeterminado en el backend: `desc` para las fechas y la gravedad, `asc` para el título y el estado. La gravedad y el estado se ordenan por rango (backend).
- **Paginación:** la del backend (`page`, `limit` ≤ 100, objeto `pagination`), con tamaños 10, 20, 50 y 100. No hay paginación local. Cambiar un filtro o el orden vuelve a la página 1. Cambiar de página conserva filtros y búsqueda.
- **URL:** es la fuente del estado y omite los valores predeterminados. Un valor no admitido (o repetido) se descarta y se usa el predeterminado, así que nunca se envía un parámetro que el backend rechazaría con 400. Una prueba comprueba los estados generados contra `validateListIncidentsQuery`.
- **Estados:** cargando (esqueleto), sin incidentes, sin coincidencias (con «Limpiar filtros»), página fuera de rango («Ir a la primera página»), error con reintento y error al actualizar conservando la página anterior.
- **Acción:** «Registrar incidente». Con filtro por elemento, preselecciona ese elemento.
- **Aviso al volver** tras una eliminación. Se retira del historial para que no reaparezca al recargar.

## Registro (`/incidents/new`)

Pantalla en dos pasos.

**1. Elemento afectado**
- Se elige con `ElementSearchPicker`: búsqueda paginada por nombre, filtros de tipo y estado, y resultados con nombre, tipo, estado y UUID (los nombres pueden repetirse). No descarga el inventario completo.
- Se admiten **elementos activos e inactivos**, porque el backend lo permite (6.6). Un elemento inactivo muestra un aviso informativo que no bloquea el registro.
- El elemento elegido en el selector se escribe en la caché de su detalle, así que no se pide otra vez.
- `?elementId=` lo preselecciona. Un UUID no válido muestra «Identificador no válido» y un elemento inexistente, «Elemento no encontrado». En ambos casos se ofrece «Elegir otro elemento».
- La URL **nunca** dispara el `POST`.

**2. Datos del incidente**
- `title` (obligatorio), `severity` (obligatoria, del catálogo) y `description` (opcional).
- No hay longitudes máximas en el backend ni en el modelo, así que el formulario no las inventa; el único límite es el del cuerpo (100 kB → 413, que se muestra con el mensaje del backend).

**Cuerpo del `POST`:** `{ title, severity, elementId, description? }`, con los textos recortados y sin `description` si está vacía. Nunca envía `id`, `status`, fechas ni técnico: los asigna el backend o su propia operación. Una prueba lo pasa por `validateCreateIncidentInput`.

**Al registrar:**
- confirmación con el identificador y el elemento;
- se invalidan los listados de incidentes;
- se ofrecen **Ver incidente** (el detalle se sirve de la caché, sin otra petición), **Registrar otro** (con el mismo elemento) e **Ir al inventario**.

**Protección:** hay un solo envío a la vez y se pide confirmación ante cambios sin guardar al cancelar, al navegar o al cerrar o recargar la pestaña.

## Detalle (`/incidents/:id`)

| Sección | Contenido |
|---|---|
| Resumen | Título, gravedad y estado (insignias distintas), ciclo de vida, identificador, descripción. |
| Acciones | La transición disponible, **Editar**, **Eliminar** (solo las que el estado admite) y **Actualizar** (vuelve a consultar). |
| Elemento afectado | Nombre, tipo, estado y UUID. **Ver elemento** (`/elements/:id`), **Analizar impacto** (`/impact?elementId=`) y **Visualizar en el mapa** (`/relationships?rootId=`). La relación `OCCURRED_ON` es inmutable: no hay forma de cambiar el elemento. |
| Técnico asignado | Nombre (enlace a su ficha, `/technicians/:id`), estado y UUID (sin email: el contrato no lo incluye). Asignar, reasignar y desasignar. |
| Fechas | `reportedAt`, `resolvedAt` (solo si existe) y `updatedAt`. Se indica que el backend no guarda la fecha de cada cambio de estado: no se inventan. |

Los avisos de resultado viven a nivel de página: siguen visibles aunque el incidente deje de existir (p. ej. una eliminación ambigua seguida de un 404).

## Estados y operaciones permitidas

| Estado | Transición | Editar | Técnico | Eliminar |
|---|---|---|---|---|
| `open` (Abierto) | **Iniciar atención** → `in_progress` | Sí | Asignar, reasignar, desasignar | Sí |
| `in_progress` (En curso) | **Marcar como resuelto** → `resolved` | Sí | Asignar, reasignar, desasignar | No |
| `resolved` (Resuelto) | **Cerrar incidente** → `closed` | No | Se conserva, sin cambios | No |
| `closed` (Cerrado) | Ninguna (estado final, sin reapertura) | No | Se conserva, sin cambios | No |

La tabla reproduce `INCIDENT_TRANSITIONS` del backend: una prueba lo comprueba. Un estado fuera del catálogo (solo posible por escrituras externas) se muestra tal cual y no ofrece acciones.

## Edición

- Solo en `open` e `in_progress`, y solo `title`, `description` y `severity`. El formulario no tiene ningún control para el elemento, el estado, las fechas ni el técnico.
- Los cambios se calculan sobre la versión mostrada al empezar a editar. El `PATCH` envía **solo los campos cambiados**, y una descripción vaciada se envía como `null` (el backend elimina la propiedad).
- **Guardar** está deshabilitado sin cambios reales (tras recortar espacios); `{}` no se envía nunca, porque el backend lo rechazaría.
- Los errores se muestran sin perder lo escrito.
- Un 409 (el incidente ya no es editable) o un 404 cierran el formulario, con el mensaje real y el estado vuelto a consultar.
- Cambios sin guardar: confirmación al cancelar, al navegar y al cerrar la pestaña (`useUnsavedChangesGuard`).

## Ciclo de vida

- Un botón con la **única** transición posible: no se pueden saltar estados, retroceder, repetir el estado actual ni reabrir.
- Cada transición pide confirmación, con su consecuencia. Por ejemplo, resolver fija `resolvedAt` y bloquea la edición; cerrar es definitivo y conserva `resolvedAt`.
- Hay una sola petición aunque se pulse dos veces (bloqueo síncrono y botones deshabilitados).
- **409** (p. ej. otro usuario ya lo inició): se muestra el mensaje del backend, se vuelve a consultar el incidente y el estado local no se cambia artificialmente.
- **Foco:** vuelve al botón del ciclo de vida, que pasa a ofrecer la siguiente transición. Tras cerrar ya no hay botón y el foco va al título (`h1`, `tabIndex=-1`).

## Eliminación

- Solo en incidentes `open`.
- Antes de confirmar, el `ConfirmDialog` explica que:
  - se elimina el registro del incidente;
  - se eliminan sus relaciones `OCCURRED_ON` y `ASSIGNED_TO`;
  - el elemento afectado y el técnico, si lo hay, **se conservan**.
- `DELETE` sin cuerpo → 204. Después:
  - se vuelve al inventario, con un aviso de confirmación;
  - se invalidan los listados;
  - el detalle queda marcado como obsoleto **sin** volver a pedirlo (la página va a salir).
- **409/404:** se muestra el error real y se vuelve a consultar el incidente; si ya no existe, la página muestra «Incidente no encontrado».
- No existe eliminación de elementos ni de técnicos desde esta pantalla.

## Asignación de técnico

- **Asignar y reasignar:** `PUT /api/incidents/:id/technician { technicianId }`. Reasignar es **una sola operación**: el backend sustituye la asignación anterior en la misma transacción, y la interfaz no desasigna antes.
- **Desasignar:** `DELETE /api/incidents/:id/technician`, con confirmación. El técnico no se elimina ni cambia de estado.
- **Solo en `open` e `in_progress`.** En `resolved` y `closed` el técnico se muestra como registro, sin acciones.

**Selector** (diálogo):
- `GET /api/technicians?active=true&sortBy=name&sortOrder=asc`, con búsqueda **por nombre** (no por email), 300 ms de espera, 10 por página y paginación del backend.
- Muestra nombre, especialidad (o «Sin especialidad registrada») y UUID.
- El técnico asignado aparece como «Asignado actualmente», sin botón: el backend respondería 409.
- Confirmar envía un único `PUT`.

**Técnico inactivo ya asignado:** sigue visible como asignado, con la insignia «Inactivo» y la explicación de que conserva la asignación pero no admite nuevas. Se puede desasignar si el estado del incidente lo permite, y no aparece en el selector.

**Errores:**
- Si el técnico no existe (404) o se desactivó entretanto (409), el diálogo sigue abierto con el motivo y la lista de técnicos se vuelve a pedir.
- Cualquier otro rechazo también se muestra en el diálogo.

**Sin técnicos activos:** estado vacío que lo explica, con «Ir a la administración de técnicos» y «Volver a consultar». No se crean técnicos ni registros de ejemplo.

**Alcance:** el selector **asigna técnicos activos; no los administra**. El alta, la edición, la desactivación y la reactivación están en la administración de técnicos (`technicians-ui.md`). Esas escrituras invalidan los listados de técnicos (también los del selector) y, salvo el alta, los incidentes.

## Relación con Elements, Impact Analysis y Graph Explorer

- El elemento afectado es el punto de entrada:
  - **Analizar impacto** abre `/impact?elementId=<id>`, que no se ejecuta solo;
  - **Visualizar en el mapa** abre `/relationships?rootId=<id>`, que se carga bajo demanda con Cytoscape.
- El explorador gráfico sigue mostrando **solo la topología de elementos**: no se añaden nodos `Incident` ni relaciones `OCCURRED_ON` o `ASSIGNED_TO`, y el mapa no consulta incidentes.
- El algoritmo y el overlay del análisis de impacto no cambian.
- Editar, desactivar o reactivar un elemento invalida también las consultas de incidentes (`['incidents']`), porque muestran el nombre, el tipo y el estado de su elemento.

## Caché (TanStack Query)

| Clave | Contenido |
|---|---|
| `['incidents', 'list', params]` | Página del inventario (conserva la anterior mientras llega la nueva). |
| `['incidents', 'detail', id]` | Incidente con elemento y técnico. |
| `['technicians', 'list', params]` | Página de técnicos activos del selector (`active: true`). Clave compartida con la administración; el componente recibe los datos sin email (`select`). |

Las claves están separadas de Elements (`['elements', …]`), Relationships (`['relationships', …]`), las vecindades del mapa (`['graph', …]`) y el análisis de impacto (`['impact', …]`).

**Mutaciones:** crear, editar, transicionar, asignar, reasignar y desasignar siguen la misma política:
- **Éxito:** el incidente devuelto se escribe en el detalle y se invalidan todos los listados de incidentes.
- **Eliminar:** el detalle queda obsoleto sin pedirlo y se invalidan los listados.
- **404, 409 o escritura ambigua:** se invalidan el detalle y los listados para volver a leerlos.

No hay actualizaciones optimistas: el backend decide estados y asignaciones.

## Errores, tiempos máximos y resultados ambiguos

Se usa el cliente HTTP común (`frontend.md`, «Cliente HTTP»):
- lecturas de 15 s y escrituras de 60 s;
- las mutaciones no se reintentan nunca;
- los 4xx y los 503 muestran el mensaje público del backend; los 500, un mensaje propio, nunca el texto interno.

Una escritura sin respuesta (red o tiempo agotado) es **ambigua**: no se presenta como fallo ni como éxito.

| Operación | Tratamiento |
|---|---|
| Registro | «No se pudo confirmar el registro del incidente». Advierte de que repetirlo podría crear un duplicado (el `id` lo genera el backend), ofrece consultar los incidentes del elemento y no repite el `POST`. Conserva lo escrito. |
| Edición, transición, asignación, desasignación | «No se pudo confirmar…». El incidente se vuelve a consultar y la lectura se presenta como **provisional** (el `GET` no espera a la cola de escritura y puede adelantarse a la operación). Se ofrece «Actualizar». Sin reintento automático. |
| Eliminación | «No se pudo confirmar la eliminación». Se vuelve a consultar; aunque responda 404 («Incidente no encontrado»), el aviso sigue indicando que la eliminación no está confirmada. |

Repetir manualmente una operación ambigua puede responder 409 o 404 aunque la primera se aplicara (`api-incidentes.md`, «Reintentos tras un resultado ambiguo»). El mensaje real se muestra junto con la relectura.

## Diseño y accesibilidad

- **Gravedad y estado no se confunden:**
  - la gravedad es una etiqueta rectangular con su nivel en barras (1–4) y el texto (Baja, Media, Alta, Crítica);
  - el estado es una insignia redondeada con el texto (Abierto, En curso, Resuelto, Cerrado);
  - ninguna depende solo del color, y en el encabezado del detalle llevan un prefijo accesible («Gravedad:», «Estado:»).
- **Ciclo de vida:** lista ordenada con `aria-current="step"` en el estado actual y «(completado)» en los anteriores.
- **Avisos:** con `role="status"`, o `role="alert"` para los errores y los resultados no confirmados. Los diálogos son modales accesibles (foco inicial, Tab circular, Escape, foco de vuelta).
- **Responsive:** la tabla se desplaza horizontalmente, el detalle pasa a una columna por debajo de 1100 px y el selector de técnicos se apila en pantallas estrechas. Se revisó en CSS; jsdom no aplica media queries.

## Limitaciones

- Edición concurrente: gana la última escritura (el backend no tiene control optimista).
- Las escrituras de esta interfaz no se han ejecutado contra AuraDB (restricción de esta fase). Se validan con pruebas de contrato contra la validación real del backend y con un backend simulado que usa esa validación.
- No hay historial de transiciones: el backend solo guarda `reportedAt`, `updatedAt` y `resolvedAt`.
- El detalle del técnico no incluye email ni especialidad (contrato). El selector muestra la especialidad, que sí viene en `GET /api/technicians`.
- Si no hay técnicos activos, hay que registrarlos o reactivarlos en la administración de técnicos antes de asignar.
- El detalle del elemento enlaza con sus incidentes, pero no los lista en su propia página (`GET /api/elements/:id/incidents` no se usa todavía).
- Los incidentes no aparecen en el mapa ni influyen en el análisis de impacto (decisión de alcance: el mapa es la topología de elementos).
- Con varias instancias del backend o escrituras externas podría haber más de una `ASSIGNED_TO`; el contrato devuelve un solo técnico (`api-incidentes.md`). Fuera de la arquitectura soportada.
- Autenticación desde Authentication Foundation V1 (`api-autenticacion.md`) y permisos por rol desde RBAC V1: `viewer` solo consulta; `operator` registra, edita, cambia de estado y asigna; solo `admin` elimina incidentes abiertos. Las acciones sin permiso no se muestran (`frontend.md`, «Permisos por rol»). Cada operación queda auditada (`api-audit.md`).

## Pruebas

| Archivo | Cubre |
|---|---|
| `services/api/incidents.test.js` | Contratos frente a las constantes del backend y sus transiciones. Rutas, métodos y cuerpos de las 10 operaciones; los cuerpos y parámetros pasan la validación real. Validación de forma, `element` nulo, propiedades extra, email descartado del resumen `technician`. El listado de técnicos se prueba en `services/api/technicians.test.js`. Errores 400, 404, 409, 413, 503 y 500 (sin detalles internos), escritura ambigua, cancelación. |
| `features/incidents/incidentModel.test.js` | Transiciones y permisos por estado frente al backend. Validación previa y cuerpos de alta y edición aceptados por `validateCreateIncidentInput` y `validateUpdateIncidentInput`. Estado del inventario ↔ URL, descarte de valores no válidos y aceptación por `validateListIncidentsQuery`. Resultado de operaciones fallidas. |
| `features/incidents/IncidentsPage.test.jsx` | Inventario: columnas, sin N+1, sin email, técnico inactivo, búsqueda, filtros, orden y sentido, paginación con filtros, fuera de rango, vacío, sin coincidencias, parámetros no válidos, error y reintento, filtro por elemento desde su ficha. Registro: desde la ficha del elemento (preselección, sin `POST` automático, caché), selector paginado, elemento inactivo con aviso, descripción opcional, «Registrar otro», obligatorios, UUID no válido e inexistente, 400/404/503, resultado ambiguo (aviso de duplicado, sin reintento, consulta), doble envío, cambios sin guardar, inventario invalidado. |
| `app/IncidentsLazy.test.jsx`, `app/LazyRouteStates.test.jsx`, `app/LazyRouteError.test.jsx` | Carga diferida: Panel, Elementos y Análisis de impacto no cargan el módulo; se carga al navegar a `/incidents`, una sola vez para sus tres rutas; `/incidents/new` y `/incidents/:id` por URL; página anterior conservada con aviso de carga durante la navegación; proveedores únicos (misma caché y cliente HTTP); estado de carga dentro del layout al abrir por URL (también `/relationships`); error de descarga sin texto interno y con la aplicación utilizable; cambios sin guardar (menú, enlaces, ruta diferida de destino, `beforeunload`, desde Elementos hacia Incidentes). El módulo se sustituye con `vi.mock` para contar sus cargas y retenerlo con una promesa, sin temporizadores. |
| `features/incidents/IncidentDetail.test.jsx` | Detalle (resumen, elemento, accesos, fechas reales, sin email), navegación a Impact Analysis, al mapa (sin nodos de incidentes) y a la ficha, UUID no válido e inexistente, StrictMode. Edición (solo cambios, `null` al vaciar, sin controles no editables, cancelar, cambios sin guardar, permitida en `in_progress`, bloqueada en `resolved`/`closed`, 409, ambigua). Ciclo de vida completo con fechas, cancelar, 409 concurrente, doble pulsación, ambigua, teclado y foco. Eliminación (consecuencias, elemento y técnico conservados, cancelar, 409, ambigua con 404 posterior). Asignación (solo activos, búsqueda, asignar, reasignar con un solo `PUT`, desasignar, técnico inactivo asignado, 404 y 409 del técnico, sin técnicos con enlace a la administración y «Volver a consultar», ambigua, error del listado; enlace a la ficha del técnico). Ficha del elemento → incidentes. |

`test/incidentsBackend.js` (solo pruebas) simula el backend de incidentes y técnicos **con la validación real del backend** y sus mensajes y reglas de transición. Un cuerpo o parámetro que el backend rechazaría también se rechaza en las pruebas de la interfaz.

## Carga diferida y rendimiento

Las tres rutas de incidentes se cargan **bajo demanda**, con el mismo mecanismo que `/relationships` (`lazy` del router de datos).

**Estrategia.**
- `routes.jsx` declara `/incidents`, `/incidents/new` y `/incidents/:id` con `lazyRoute(...)`, que hace un `import()` dinámico de `features/incidents/IncidentsRoutes.js`. Ese módulo de entrada reexporta las tres páginas.
- Vite genera **un solo fragmento** para el módulo (`IncidentsRoutes-*.js` y su CSS), con:
  - las páginas, los componentes, `useIncidents` e `incidentModel`;
  - `services/api/incidents.js`.
- Las consultas de técnicos (`features/technicians/useTechnicians.js` y `services/api/technicians.js`) se comparten con la administración de técnicos. Vite las separa en un fragmento común pequeño (`useTechnicians-*.js`, ≈ 2,8 kB) que se descarga con Incidentes o con Técnicos. Abrir Incidentes **no** descarga la administración de técnicos (`TechniciansRoutes-*.js`).
- Ese código solo se importa desde los módulos de entrada diferidos. Nada del fragmento inicial importa estas piezas de forma estática.
- Se descarga la primera vez que se abre cualquiera de las tres rutas. Después, moverse entre ellas, o salir y volver, no descarga nada más.
- El enlace del menú lateral no precarga el módulo: el fragmento solo se pide al navegar.
- **Lo compartido sigue en el fragmento inicial y no se duplica:**
  - cliente HTTP, proveedores, layout;
  - `ElementSearchPicker`, `Dialog`, `ConfirmDialog`, `Notice`, `Pagination`;
  - `useUnsavedChangesGuard`, `elements.module.css`;
  - las constantes de `contracts.js`, unos cientos de bytes.
- No se ha añadido configuración manual de fragmentos (`manualChunks`) ni ninguna dependencia.

**Proveedores.** El módulo diferido usa el `QueryClient`, el cliente HTTP (`ApiClientProvider`) y el router de la aplicación: no crea otros. Las pruebas comprueban que la caché se comparte, por ejemplo con el elemento leído en su ficha, que el registro no vuelve a pedir.

**Estados de carga** (`features/modules/RouteStates.jsx`, compartidos con `/relationships`):
- **Abrir la ruta por URL** (primera carga de la página): `RouteLoading` se muestra dentro del layout, con la barra lateral y la superior visibles. Es un esqueleto con la forma de una página (encabezado y tarjeta) y un aviso `role="status"` «Cargando la sección…». No hay pantalla en blanco ni salto de diseño.
- **Navegación interna:** el router conserva la página actual hasta que llega el módulo.
  - `AppLayout` muestra una barra de progreso fina bajo la barra superior. Aparece tras 150 ms para no parpadear y es estática con `prefers-reduced-motion`.
  - Se añade un aviso accesible «Cargando la sección…» y `aria-busy` en `<main>`.
  - Las navegaciones que no descargan nada (filtros, paginación, rutas ya cargadas) no pasan por este estado.
- **Fallo al descargar** (red, o una versión nueva publicada): `RouteErrorPage` se muestra dentro del layout.
  - Dice «No se pudo cargar esta sección» y no muestra el texto interno del error.
  - «Reintentar» recarga la página.
  - El resto de la aplicación sigue funcionando desde el menú.
  - El mismo `errorElement` recoge un error inesperado al mostrar la página.

**Protección de navegación.** La carga diferida no cambia `useUnsavedChangesGuard`: `useBlocker` actúa antes de que el router descargue la ruta de destino.
- Un formulario de incidentes con cambios bloquea la navegación hacia cualquier ruta, sea diferida (el mapa) o no.
- Un formulario de Elementos con cambios bloquea la navegación hacia Incidentes.
- Al cerrar o recargar la pestaña se mantiene el aviso `beforeunload`.

**Tamaños del build de producción:**

| Fragmento | Antes (carga inicial) | Ahora |
|---|---|---|
| `index-*.js` (carga inicial) | 493,11 kB (147,79 kB gzip) | **449,33 kB (137,28 kB gzip)**, −43,8 kB (−8,9 %) |
| `index-*.css` | 33,94 kB (6,73 kB gzip) | 29,66 kB (6,08 kB gzip) |
| `IncidentsRoutes-*.js` | (en `index`) | 46,34 kB (13,05 kB gzip) |
| `IncidentsRoutes-*.css` | (en `index`) | 5,14 kB (1,36 kB gzip) |
| `GraphExplorerPage-*.js` | 474,94 kB (150,05 kB gzip) | 474,95 kB (150,04 kB gzip), sin cambios |
| `GraphExplorerPage-*.css` | 6,29 kB (1,65 kB gzip) | 6,29 kB (1,65 kB gzip) |

- El fragmento inicial vuelve prácticamente al tamaño previo a la interfaz de incidentes (≈ 446 kB) y queda lejos del umbral de aviso de Vite (500 kB).
- El resto del fragmento inicial es React, React Router, TanStack Query y los módulos que se cargan con la aplicación. Reducirlo más exigiría diferir también Elementos o Análisis de impacto, fuera del alcance de esta fase.
- Cytoscape sigue fuera del fragmento inicial.

**Comprobado en el build de producción** con un navegador real contra un backend simulado:
- Panel, Elementos y Análisis de impacto solo descargan `index-*`.
- Al abrir Incidentes se descarga `IncidentsRoutes-*` una vez. Detalle, registro y vuelta al inventario no descargan nada más.
- El mapa descarga `GraphExplorerPage-*` solo al abrirlo.
- No hay errores en la consola.

Otros datos de rendimiento: el inventario hace una sola consulta por página (sin N+1), y el selector de técnicos pide páginas de 10 solo mientras el diálogo está abierto.

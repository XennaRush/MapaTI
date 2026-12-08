# Interfaz de administración de técnicos (Technician Management UI V1)

Administración de técnicos en el frontend: listado, registro, detalle, edición, desactivación y reactivación. Comparte las consultas de técnicos con el selector de asignación de los incidentes (`incidents-ui.md`).

Contrato del backend: `api-tecnicos.md` (rutas en `backend/src/routes/technicians.routes.js`, validación en `backend/src/validation/technician.validation.js`, reglas en `backend/src/services/technician.service.js`).

## Cambios en el backend

Esta entrega añade **`PATCH /api/technicians/:id`** (edición de `name`, `specialty` y `email`, permitida por el modelo v0.3, 6.12). Detalle en `api-tecnicos.md`, «Editar».

- Misma semántica que `PATCH /api/elements/:id`: un campo omitido conserva su valor; `null` o en blanco elimina un opcional; `{}` → 400; valores iguales a los guardados → 200.
- Rechaza `id`, `active`, `createdAt`, `updatedAt` y campos desconocidos (400).
- `email` recortado, en minúsculas y validado; único entre los **demás** técnicos (comprobación en la transacción y restricción `technician_email_unique` → 409).
- Escribe con `runWrite` (cola global, sesión de escritura, tiempo máximo).
- Sin `DELETE`. Sin cambios en el modelo, los nodos, las relaciones ni las reglas de `ASSIGNED_TO`.

**Decisión: sin fechas.** La especificación de esta etapa pedía actualizar `updatedAt` y mostrar las fechas del técnico, pero el modelo v0.3 (3.3) no define `createdAt` ni `updatedAt` para `Technician`, y la regla es no modificar el modelo. Se aplica el modelo: `PATCH` no genera fechas y las rechaza en el cuerpo; el detalle indica que el modelo no las registra.

**Estado de verificación:**

- **Implementación y pruebas automáticas:** `PATCH` está probado con dobles de Neo4j (backend) y con la API en memoria de las pruebas del frontend, que usa la validación real del backend.
- **Integración real:** `PATCH /api/technicians/:id` está **validado contra AuraDB** (`MapaTI-Development`, Neo4j 5.27-aura) el 2026-12-07, con la API y una sola instancia del backend: 84 PASS, 0 FAIL y limpieza completa (0 nodos, 0 relaciones). Comprobados:
  - la consulta `UPDATE_TECHNICIAN`;
  - edición parcial, eliminar opcionales con `null` o `""`, e idempotencia;
  - normalización del email y 409 por email duplicado;
  - la restricción nativa `technician_email_unique`;
  - validaciones 400/404;
  - conservación de `ASSIGNED_TO` y `OCCURRED_ON`, y nombre nuevo sin email en el incidente.

  Detalle en `api-tecnicos.md`, «Validación de `PATCH` en AuraDB».
- **Interfaz web:** sus escrituras no se han ejecutado contra AuraDB desde el navegador. La campaña usó la API directamente, y la interfaz se valida con pruebas de contrato.

## Rutas

| Ruta | Pantalla | Endpoints |
|---|---|---|
| `/technicians` | Listado con búsqueda, filtro de estado, orden y paginación en la URL | `GET /api/technicians` |
| `/technicians/new` | Registro | `POST /api/technicians` |
| `/technicians/:id` | Detalle, edición, desactivar y reactivar | `GET` y `PATCH /api/technicians/:id`; `POST /api/technicians/:id/deactivate` \| `reactivate` |

Las tres rutas se cargan **bajo demanda** (ver «Carga diferida»).

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| API | `services/api/technicians.js` | Las 6 operaciones. Comprueba la forma de cada respuesta. Conserva el `email`: lo necesita la administración. |
| Contratos | `services/api/contracts.js` | `TECHNICIAN_*`: predeterminados, orden, campos editables y límites, comparados con el backend en una prueba. |
| Consultas | `features/technicians/useTechnicians.js` | Claves, consultas y mutaciones **compartidas** con Incidentes. |
| Modelo | `features/technicians/technicianModel.js` | Funciones puras: validación previa, cuerpos de alta y edición, estado del listado ↔ URL, resultados de error. |
| Páginas | `TechniciansPage`, `TechnicianCreatePage`, `TechnicianDetailPage` | Las tres rutas. Entrada diferida: `TechniciansRoutes.js`. |
| Componentes | `TechniciansFilters`, `TechniciansTable`, `TechnicianForm`, `TechnicianStatusBadge`, `useTechnicianStatusAction` | Filtros, tabla, formulario, insignia de estado, y desactivar/reactivar con su confirmación. |

Reutiliza los componentes comunes (`Button`, `Badge`, `ConfirmDialog`, `Notice`, `Pagination`, `PageHeader`, estados vacío y de error) y los estilos de Elementos. Sin dependencias nuevas.

## Listado (`/technicians`)

- **Columnas:** nombre (enlace al detalle, con el UUID para distinguir nombres repetidos), especialidad, email, estado («Activo» / «Inactivo») y acciones («Editar», «Desactivar» o «Reactivar»). Los opcionales ausentes se muestran como «—».
- **Filtros:** estado (Todos / Activos / Inactivos → `active` ausente, `true`, `false`) y búsqueda **solo por nombre**, con 350 ms de espera. El backend no busca por email, y la interfaz tampoco lo ofrece.
- **Orden:** por nombre, A → Z o Z → A (`sortBy=name` es el único que admite el backend).
- **Paginación del backend:** 10, 20, 50 o 100 por página.
- **URL:** `page`, `limit`, `active`, `search` y `sortOrder`. Solo se escriben los valores distintos del predeterminado. Los valores no admitidos o repetidos se descartan al leer la URL, así que la interfaz nunca provoca un 400 del listado. Cambiar un filtro vuelve a la página 1.
- **Estados:** carga (esqueleto), error con «Reintentar», sin técnicos («Todavía no hay técnicos registrados» y «Registrar técnico»), sin coincidencias («Limpiar filtros») y página fuera de rango («Ir a la primera página»).
- El encabezado muestra el total que devuelve el backend (`pagination.total`) y el botón «Registrar técnico».

## Registro (`/technicians/new`)

- **Campos:** nombre (obligatorio), especialidad y email (opcionales).
- **Validación previa:** nombre no vacío y formato de email con el **mismo patrón** que el backend. Una prueba compara ambos con una batería de casos. No se inventan longitudes máximas: el backend no las fija salvo los 254 caracteres del email, incluidos en el patrón.
- **Cuerpo del `POST`:** `{ name, specialty?, email? }`, con los textos recortados, el email en minúsculas y sin opcionales vacíos. Nunca envía `id` ni `active`. Una prueba lo pasa por `validateCreateTechnicianInput`.
- **Éxito:** confirmación con «Ver detalle» (sin otra petición: el técnico creado ya está en la caché), «Registrar otro» e «Ir al listado».
- **Email en uso (409):** el mensaje del backend aparece en el aviso y en el campo Email, que recibe el foco. **Los datos escritos se conservan** para corregirlos.
- **Sin respuesta (resultado ambiguo):** «No se pudo confirmar el registro del técnico». Advierte de que repetir podría crear un técnico duplicado. Ofrece buscarlo por nombre en el listado (`/technicians?search=<nombre>`). No reintenta el `POST`.
- **Doble envío:** el botón se desactiva mientras la petición está en curso.
- **Cambios sin guardar:** salir pide confirmación (navegación interna con `useBlocker` y cierre de la pestaña con `beforeunload`).

## Detalle y edición (`/technicians/:id`)

- **Datos:** nombre con su estado, especialidad, email, estado y UUID. El modelo no registra fechas de alta ni de modificación de los técnicos, y la pantalla lo indica en lugar de inventarlas.
- **UUID no válido:** «Identificador no válido», sin petición. **Inexistente (404):** «Técnico no encontrado».
- **Editar:**
  - Envía **solo los campos cambiados**. Vaciar la especialidad o el email envía `null` (elimina la propiedad).
  - El email se compara ya normalizado: cambiar solo mayúsculas o espacios no es un cambio.
  - «Guardar cambios» está desactivado mientras no hay cambios. Cancelar con cambios, o salir de la pantalla, pide confirmación.
  - Un técnico **inactivo** también se puede editar; la pantalla avisa de que editarlo no cambia su estado.
  - Errores:
    - **409** (email en uso): el formulario sigue abierto con lo escrito y el error en el campo Email.
    - **400**: el formulario sigue abierto con el mensaje del backend.
    - **404**: el formulario se cierra y se avisa.
    - **Sin respuesta:** «No se pudo confirmar si los cambios se guardaron». El formulario se conserva, se vuelven a pedir los datos y no se reintenta.
- **Desactivar:** pide confirmación y explica que **las asignaciones actuales a incidentes se conservan**, pero que el técnico deja de poder asignarse a otros incidentes.
- **Reactivar:** sin confirmación adicional.
- **409 en desactivar o reactivar** (otro usuario ya lo cambió): mensaje del backend y relectura del técnico.
- **Asignaciones del técnico:** el backend no permite filtrar incidentes por técnico (`GET /api/incidents` no tiene ese filtro), así que el detalle no las lista. Ofrece un enlace a Incidentes.
- No existe eliminación (el modelo la prohíbe).

## Integración con Incidentes

- **Mismas consultas:** el selector de asignación de los incidentes usa `useActiveTechnicianOptions` de `features/technicians/useTechnicians.js`. Comparte la clave (`['technicians', 'list', params]`), el cliente de API y la forma de datos con el listado de la administración.
- **Invalidaciones:**
  - registrar, editar, desactivar o reactivar invalida **todos** los listados de técnicos, también los del selector;
  - editar, desactivar o reactivar invalida además `['incidents']`, porque cada incidente muestra el nombre y el estado de su técnico.
- **Solo técnicos activos** en el selector: siempre `active=true`. El técnico inactivo ya asignado sigue visible en el incidente, con la insignia «Inactivo». El backend sigue rechazando asignaciones nuevas a técnicos inactivos (409).
- **Sin email en Incidentes:** el `select` de la consulta del selector entrega al componente `{ id, name, specialty?, active }`. El email está en la caché compartida, pero ningún componente de Incidentes lo recibe, y el resumen `technician` de los incidentes no lo incluye (contrato del backend).
- **Enlace:** el nombre del técnico asignado enlaza con su ficha (`/technicians/:id`).
- **Sin técnicos activos:** el selector lo explica y ofrece «Ir a la administración de técnicos» y «Volver a consultar». Incidentes **nunca** crea técnicos.

## Caché

| Clave | Contenido |
|---|---|
| `['technicians', 'list', params]` | Página del listado; también el selector de incidentes (con `active: true`). |
| `['technicians', 'detail', id]` | Técnico. Se rellena con la respuesta de cada escritura. |

Sin actualizaciones optimistas: la caché solo cambia con respuestas del backend. Un 404, un 409 o una escritura ambigua invalidan el detalle y los listados para volver a leerlos.

## Errores

| Situación | Comportamiento |
|---|---|
| 400 | Mensaje del backend; formulario conservado. |
| 404 | Lectura: «Técnico no encontrado». Escritura: aviso y relectura. |
| 409 | Email en uso: error en el campo y datos conservados. `active`: mensaje del backend y relectura. |
| 413 | Mensaje del backend. |
| 503 | Mensaje del backend (cola llena o tiempo agotado). Las lecturas se reintentan una vez; las escrituras, nunca. |
| 500 | Mensaje propio, sin detalles internos. |
| Red / tiempo agotado | Lecturas: error con «Reintentar». Escrituras: resultado **no confirmado**, sin reintento automático. |

Las escrituras siguen la misma política de 60 s que el resto de la interfaz (`frontend.md`).

## Accesibilidad

- Etiquetas visibles en todos los campos; obligatorio marcado; `aria-invalid` y `aria-describedby` con el mensaje de error; foco en el primer campo con error.
- Botones de fila con nombre accesible completo («Desactivar Ana Pérez (<uuid>)»), porque puede haber nombres repetidos.
- Confirmaciones en `alertdialog` con el foco gestionado por `ConfirmDialog`.
- Avisos de resultado en regiones vivas (`status` o `alert` según su importancia).
- Estado transmitido con texto («Activo» / «Inactivo»), no solo con color.

## Carga diferida

Como Incidentes: `lazyRoute` en `app/routes.jsx`, con una sola entrada (`TechniciansRoutes.js`) para las tres rutas.

| Fragmento | Tamaño | Gzip | Se descarga |
|---|---|---|---|
| `TechniciansRoutes-*.js` | 22,81 kB | 7,17 kB | Al abrir Técnicos |
| `useTechnicians-*.js` | 2,81 kB | 1,14 kB | Al abrir Incidentes o Técnicos (consultas compartidas) |
| `IncidentsRoutes-*.js` | 45,87 kB | 12,86 kB | Al abrir Incidentes |
| `index-*.js` | 448,85 kB | 137,20 kB | Siempre |

- Vite separa por sí solo el fragmento común `useTechnicians-*`, sin `manualChunks`.
- El fragmento inicial **no** contiene código de la administración de técnicos.
- En un navegador real con el build de producción, el Panel, Elementos y Análisis de impacto solo descargaron `index`. Incidentes descargó su fragmento y el común, no la administración de técnicos. `TechniciansRoutes` se descargó una vez, al abrir la ficha de un técnico, y moverse entre el listado y el registro no descargó nada más. Sin errores en consola.

## Pruebas

| Archivo | Cubre |
|---|---|
| `services/api/technicians.test.js` | Contratos frente al backend. Forma de un técnico. Parámetros, cuerpos de `POST` y `PATCH` aceptados por la validación real. Desactivar y reactivar sin cuerpo. Errores 400/404/409/413/503/500, escritura ambigua y respuesta con otra forma. |
| `features/technicians/technicianModel.test.js` | Patrón de email igual al del backend. Cuerpos de alta y edición (solo cambios, `null` al vaciar, email normalizado) aceptados por la validación real. Estado de la URL siempre aceptado por `validateListTechniciansQuery`. Resultados de error. |
| `features/technicians/Technicians.test.jsx` | Listado (columnas, nombres repetidos, filtros, búsqueda por nombre, orden, paginación, fuera de rango, vacío, parámetros no válidos, error y reintento, desactivar desde la fila). Registro (normalización, opcionales, validación previa, 409 con datos conservados, ambiguo, doble envío). Detalle y edición (solo cambios, `null`, cambio solo de mayúsculas, cambios sin guardar, 409, técnico inactivo, ambigua, UUID no válido e inexistente, StrictMode). Ciclo de vida (confirmación, asignaciones conservadas, reactivar, 409, ambigua). Integración con Incidentes (el selector deja de ofrecer al desactivado, el nombre editado aparece en el incidente). |
| `app/TechniciansLazy.test.jsx` | Panel, Elementos, Relaciones, Análisis de impacto e Incidentes (con el selector) no cargan la administración; una sola carga para las tres rutas; estado de carga; rutas por URL. |
| `features/incidents/IncidentDetail.test.jsx` | Estado vacío del selector con enlace a la administración y «Volver a consultar». Enlace del técnico asignado a su ficha. |
| Backend: `test/validation`, `test/repositories`, `test/services` y `test/routes` de técnicos | `PATCH`: validación, consulta, servicio (cola, transacción, email propio y ajeno, restricción → 409, carrera, 404, idempotencia, concurrencia) y rutas. |

`test/incidentsBackend.js` (solo pruebas) simula también los endpoints de técnicos **con la validación real del backend** y sus mensajes, sobre el mismo estado que los incidentes.

## Limitaciones

- Las escrituras de esta interfaz no se han ejecutado contra AuraDB desde el navegador. El endpoint `PATCH` sí está validado en AuraDB mediante la API, salvo la traducción a 409 de un rechazo de la restricción en una carrera real, que solo cubren las pruebas con dobles.
- Sin fechas de alta ni de modificación: el modelo v0.3 no las define.
- Edición concurrente: última escritura gana; el formulario no detecta que otro usuario haya cambiado el técnico.
- El detalle no lista los incidentes del técnico: el backend no ofrece ese filtro.
- La búsqueda es solo por nombre y distingue acentos (comportamiento del backend).
- Resultados ambiguos: la interfaz no puede confirmarlos; en el registro, repetir podría crear un duplicado (con otro email, o sin email).
- Autenticación desde Authentication Foundation V1 y permisos por rol desde RBAC V1: `viewer` no ve los emails (el backend no los envía) ni acciones; `operator` ve los emails pero no da de alta, edita ni desactiva; solo `admin` gestiona técnicos (`frontend.md`, «Permisos por rol»).

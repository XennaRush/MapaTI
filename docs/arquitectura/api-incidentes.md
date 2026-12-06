# API de incidentes

## Objetivo y alcance

Registrar y gestionar los incidentes del modelo: creación sobre un elemento (`OCCURRED_ON`), consulta, listado con filtros y paginación, edición de los campos descriptivos, transiciones del ciclo de vida, asignación de un técnico (`ASSIGNED_TO`) y eliminación física de incidentes `open`. Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.2, 4.3, 4.4, 4.5, 6.0, 6.2, 6.6, 6.8 a 6.12, 6.14, 9.3 A6/A9 y 10).

Fuera de alcance:

- **Administración de `Technician`**: tiene su propia API mínima (registrar, consultar, listar, desactivar y reactivar), documentada en `api-tecnicos.md`. Aquí solo se describe la asignación.
- Análisis de impacto (7, 8): tiene su propia API, `GET /api/elements/:id/impact` (`api-impacto.md`). Para el elemento de un incidente se usa su `elementId` (`OCCURRED_ON`); el estado, la severidad y el técnico de los incidentes no intervienen en el cálculo (7.7).
- Auditorías (9).

**Estado de verificación:** probado con dobles de Neo4j (pruebas unitarias y HTTP dentro del proceso) y **validado contra AuraDB** (`MapaTI-Development`, Neo4j 5.27-aura) el 2026-12-06, mediante la API real con datos temporales eliminados al terminar. Alcance y resultados en «Validación en AuraDB». Con **dos instancias** del backend (fuera de la configuración soportada) se observaron incumplimientos de las garantías de concurrencia (ver «Concurrencia»).

**Requisito operativo:** el backend se ejecuta como **una sola instancia** (ver `README.md` de esta carpeta, «Arquitectura operativa»). Las garantías de este documento se refieren a esa configuración.

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/incidents.routes.js` | `createIncidentsRouter` en `/api/incidents`; `createElementIncidentsRouter` en `/api/elements` (`GET /:id/incidents`). |
| Servicio | `backend/src/services/incident.service.js` | Validar, leer el estado en la transacción, decidir 404/409, escribir con `runWrite`, leer con `withSession` + `executeRead`. |
| Validación | `backend/src/validation/incident.validation.js` | Cuerpos, UUID, enumerados y parámetros de consulta (funciones puras). |
| Parámetros de listados | `backend/src/validation/list-query.js` | Reglas comunes de `page`, `limit`, enumerados, búsqueda y repetidos; compartido con `GET /api/elements` y `GET /api/technicians`. |
| Repositorio | `backend/src/repositories/incident.repository.js` | Cypher fijo y parametrizado (`INCIDENT_QUERIES`) y traducción de resultados. |
| Escritura común | `backend/src/infrastructure/run-write.js` | Cola global → sesión → una transacción `executeWrite` con `timeout`. |

`app.js` construye el servicio con el driver compartido y la **misma** cola global que elementos y relaciones.

## Modelo `Incident` (3.2)

| Propiedad | Obligatoria | Quién la asigna | Edición |
|---|---|---|---|
| `id` | sí | servidor (UUID v4 en minúsculas) | inmutable |
| `title` | sí | usuario | solo en `open` o `in_progress` |
| `description` | no | usuario | solo en `open` o `in_progress`; vacía la elimina |
| `severity` | sí | usuario | solo en `open` o `in_progress` |
| `status` | sí | servidor (`open` al crear) | solo mediante transiciones |
| `reportedAt` | sí | servidor, `datetime()` al crear | inmutable |
| `updatedAt` | sí | servidor; igual a `reportedAt` al crear | se actualiza en ediciones, transiciones y cambios de asignación |
| `resolvedAt` | condicional | servidor, al pasar a `resolved` | se conserva al cerrar; ausente en `open` e `in_progress` |

- `severity`: `low`, `medium`, `high`, `critical` (valor exacto, minúsculas).
- `status`: `open`, `in_progress`, `resolved`, `closed`.
- Las fechas son `DateTime` de Neo4j y se envían como cadenas ISO 8601.

### Representación en la API

```json
{
  "id": "…",
  "title": "Falla de disco",
  "description": "Sin acceso al volumen",
  "severity": "critical",
  "status": "open",
  "reportedAt": "2026-12-05T10:30:00.123Z",
  "updatedAt": "2026-12-05T10:30:00.123Z",
  "resolvedAt": null,
  "element": { "id": "…", "name": "NAS-01", "kind": "storage", "status": "active" },
  "technician": null
}
```

- `description` se **omite** si no existe (misma convención que en elementos).
- `resolvedAt` es **`null`** mientras no existe en la base (decisión de la API: es una fecha del servidor, como `updatedAt`).
- `element`: el elemento de `OCCURRED_ON` (resumen). `null` solo si faltara la relación por datos externos (auditoría A6).
- `technician`: `{ id, name, active }` del técnico de `ASSIGNED_TO`, o `null`. No se expone `email` (dato personal) ni `specialty`.
- `GET /api/elements/:id/incidents` devuelve incidentes **sin** `element` ni `technician` (solo `id`, `title`, `description`, `severity`, `status`, `reportedAt`, `updatedAt`, `resolvedAt`).

## `OCCURRED_ON` (4.3, 4.5)

- Dirección: `(:Incident)-[:OCCURRED_ON]->(:Element)`. Todas las consultas la recorren en ese sentido.
- **Exactamente una** por incidente. Se crea con el incidente en la **misma consulta**, después de localizar el elemento con `MATCH` (6.2): si el elemento no existe, no se crea nada (404, sin nodos huérfanos).
- **Inmutable:** ninguna operación la modifica. `PATCH` rechaza `elementId` y `element`. Para corregir el elemento de un incidente `open` se elimina y se registra de nuevo (6.14).
- Se admiten incidentes sobre elementos **inactivos** (6.6). El elemento nunca se modifica.
- Desaparece solo con la eliminación física del incidente `open`.

**Cómo se mantiene la cardinalidad.** Neo4j no tiene restricciones de cardinalidad de relaciones. Esta regla la mantiene el backend (6.0, 4.5), no la base:

- La creación del incidente y de su `OCCURRED_ON` es una única operación transaccional (`CREATE_INCIDENT` dentro de `runWrite`): o se confirman ambos o ninguno.
- La API no ofrece ninguna operación que añada, cambie o elimine esa relación por separado. Solo desaparece, junto con el incidente, al eliminar un incidente `open`.
- Las escrituras pasan por la cola global (6.9), así que dentro de la instancia ninguna otra operación del backend se intercala.

Las restricciones de unicidad (`element_id_unique`, `incident_id_unique`) garantizan que un `id` identifica como mucho un nodo de cada etiqueta. Eso **no** es una restricción de cardinalidad de la relación: solo hace que el `MATCH` del elemento localice un único nodo. Esta garantía corresponde al uso del backend en la arquitectura operativa soportada. Las escrituras hechas fuera del backend pueden romperla; la auditoría A6 (9.3) lo detecta.

## Endpoints

| Método y ruta | Cuerpo | Éxito |
|---|---|---|
| `POST /api/incidents` | `{ title, severity, elementId, description? }` | **201** `{ status, data }` + `Location` |
| `GET /api/incidents` | — (parámetros de consulta) | **200** `{ status, data: [...], pagination }` |
| `GET /api/incidents/:id` | — | **200** `{ status, data }` |
| `PATCH /api/incidents/:id` | al menos uno de `title`, `description`, `severity` | **200** `{ status, data }` |
| `POST /api/incidents/:id/start` | ninguno | **200** `{ status, data }` (`open → in_progress`) |
| `POST /api/incidents/:id/resolve` | ninguno | **200** `{ status, data }` (`in_progress → resolved`) |
| `POST /api/incidents/:id/close` | ninguno | **200** `{ status, data }` (`resolved → closed`) |
| `PUT /api/incidents/:id/technician` | `{ technicianId }` | **200** `{ status, data }` |
| `DELETE /api/incidents/:id/technician` | ninguno | **200** `{ status, data }` |
| `DELETE /api/incidents/:id` | ninguno | **204** sin cuerpo |
| `GET /api/elements/:id/incidents` | — (`status`, `severity` opcionales) | **200** `{ status, data: [...] }` |

«Ninguno»: se admite sin cuerpo o con `{}`. Un cuerpo JSON con datos o un cuerpo no JSON con contenido → **400** `Esta operación no admite datos en el cuerpo de la solicitud.` (mismo contrato que desactivar/reactivar elementos).

No existe `reopen` ni ninguna otra transición: cualquier otra ruta responde **404** `Recurso no encontrado.`

### Crear

```http
POST /api/incidents
Content-Type: application/json

{ "title": "Falla de disco", "severity": "critical", "elementId": "<uuid>", "description": "Sin acceso" }
```

- `title`: texto no vacío, recortado. `severity`: valor exacto del catálogo. `elementId`: UUID (se normaliza a minúsculas). `description`: opcional; vacía o en blanco no se almacena.
- Se rechazan con 400: `id`, `status`, `reportedAt`, `updatedAt`, `resolvedAt`, `technicianId`, `technician`, `element` y cualquier campo no reconocido.
- Elemento inexistente → **404** `El elemento no existe.`

### Editar

- Solo `title`, `description` y `severity`. Un campo omitido no cambia. `title` y `severity` no admiten `null` ni vacío; `description` `null`, vacía o en blanco **elimina** la propiedad.
- Se rechazan con 400: `id`, `status`, `reportedAt`, `updatedAt`, `resolvedAt`, `elementId`, `element`, `technicianId`, `technician` y desconocidos.
- Estado `resolved` o `closed` → **409** `Solo se pueden editar incidentes en estado open o in_progress.`
- `updatedAt` se actualiza solo si la edición se aplica. No hay control optimista: la última edición gana.

## Transiciones (6.10)

```
open ──start──► in_progress ──resolve──► resolved ──close──► closed
```

| Operación | Desde | Hacia | Efecto en fechas |
|---|---|---|---|
| `start` | `open` | `in_progress` | `updatedAt` |
| `resolve` | `in_progress` | `resolved` | `resolvedAt` = `updatedAt` = `datetime()` |
| `close` | `resolved` | `closed` | `updatedAt`; `resolvedAt` se conserva |

No permitido (409): saltos (`open → resolved`), retrocesos, transición al mismo estado y cualquier operación desde `closed`. No hay reapertura.

Mensajes 409:

- Ya en el estado de destino: `El incidente ya está en estado <estado>.`
- Otro estado: `No se puede <iniciar|resolver|cerrar> el incidente: su estado es <estado> y la operación requiere <origen>.`

Dentro de una transacción de escritura: lectura del estado (404 si no existe; 409 si `status` no es uno de los cuatro valores), comprobación del origen y escritura protegida con `WHERE i.status = '<origen>'`. Si la escritura no devuelve filas → **409** `El estado del incidente cambió durante la operación. Vuelve a intentarlo.`

### Operaciones por estado (resumen de 6.10)

| Operación | `open` | `in_progress` | `resolved` | `closed` |
|---|:-:|:-:|:-:|:-:|
| Editar `title`, `description`, `severity` | ✔ | ✔ | ✘ | ✘ |
| Asignar, reasignar o desasignar técnico | ✔ | ✔ | ✘ | ✘ |
| Avanzar al siguiente estado | ✔ | ✔ | ✔ | — |
| Eliminar físicamente | ✔ | ✘ | ✘ | ✘ |

## Asignación de técnico: `ASSIGNED_TO` (4.4, 6.11)

- Dirección: `(:Incident)-[:ASSIGNED_TO]->(:Technician)`. Cardinalidad 0..1.
- `PUT /api/incidents/:id/technician` con `{ "technicianId": "<uuid>" }` asigna o **reasigna**: elimina la `ASSIGNED_TO` anterior y crea la nueva en la **misma consulta** y transacción.
- `DELETE /api/incidents/:id/technician` desasigna.
- Ambas actualizan `updatedAt` y devuelven el incidente con su técnico.
- El técnico se localiza con `MATCH`, **nunca** se crea ni se modifica.

**Cómo se mantiene la cardinalidad 0..1.** No existe una restricción de Neo4j que la imponga. La mantiene el backend, no la base:

- La asignación lee el técnico actual, borra la `ASSIGNED_TO` anterior y crea la nueva en **una** transacción.
- La cola global de la instancia impide que otra escritura del backend se intercale.

Esta garantía corresponde al uso del backend en la arquitectura operativa soportada (una sola instancia). Con varias instancias, o con escrituras externas, pueden quedar dos o más `ASSIGNED_TO` en un incidente. Con dos instancias se comprobó en AuraDB (ver «Concurrencia»). La auditoría A6 (9.3) lo detecta. `DELETE …/technician` elimina todas las `ASSIGNED_TO` del incidente; `PUT …/technician` las sustituye todas por la nueva.

Orden de las comprobaciones (dentro de la transacción):

| # | Comprobación | Error |
|---|---|---|
| 1 | El incidente existe | 404 `Incidente no encontrado.` |
| 2 | Su estado es uno de los cuatro del modelo | 409 `El estado actual del incidente no es válido. No se ha modificado.` |
| 3 | Estado `open` o `in_progress` | 409 `Solo se puede cambiar la asignación de incidentes en estado open o in_progress.` |
| 4 | (asignar) El técnico existe | 404 `El técnico no existe.` |
| 5 | (asignar) `active === true` (un valor ausente o no booleano se rechaza) | 409 `El técnico está inactivo y no admite asignaciones nuevas.` |
| 6 | (asignar) No es ya el técnico asignado | 409 `El técnico ya está asignado a este incidente.` |
| 6 | (desasignar) Tiene técnico asignado | 404 `El incidente no tiene un técnico asignado.` |
| 7 | Escritura protegida (`WHERE` de estado y `active = true`) devuelve fila | 409 `El estado del incidente cambió durante la operación. Vuelve a intentarlo.` |

Decisiones de esta API (no son reglas del modelo):

- Asignar el técnico que ya está asignado responde **409** y no escribe (no cambia `updatedAt`), igual que crear una relación duplicada.
- Desasignar sin técnico responde **404**, igual que eliminar una relación inexistente.
- Un técnico **inactivo** ya asignado se conserva (6.11) y se muestra con `active: false`; se puede reasignar a uno activo o desasignar.

### Ejemplo: flujo completo solo con la API

Los técnicos se registran con `POST /api/technicians` (ver `api-tecnicos.md`).

```http
POST /api/technicians                       { "name": "Ana Pérez", "specialty": "Almacenamiento" }
→ 201 { "status": "ok", "data": { "id": "<ana>", "name": "Ana Pérez", "specialty": "Almacenamiento", "active": true } }

POST /api/incidents                         { "title": "Falla de disco", "severity": "critical", "elementId": "<nas>" }
→ 201 { "status": "ok", "data": { "id": "<inc>", "status": "open", "technician": null, … } }

PUT /api/incidents/<inc>/technician         { "technicianId": "<ana>" }
→ 200 { "status": "ok", "data": { "id": "<inc>", …, "technician": { "id": "<ana>", "name": "Ana Pérez", "active": true } } }

PUT /api/incidents/<inc>/technician         { "technicianId": "<ana>" }
→ 409 { "status": "error", "message": "El técnico ya está asignado a este incidente." }

PUT /api/incidents/<inc>/technician         { "technicianId": "<beto>" }      (reasignar)
→ 200 { …, "technician": { "id": "<beto>", "name": "Beto", "active": true } }

POST /api/technicians/<ana>/deactivate
PUT /api/incidents/<inc>/technician         { "technicianId": "<ana>" }
→ 409 { "status": "error", "message": "El técnico está inactivo y no admite asignaciones nuevas." }

DELETE /api/incidents/<inc>/technician
→ 200 { …, "technician": null }
```

Este flujo está cubierto por `backend/test/routes/technicians.routes.test.js` con un grafo simulado y se ejecutó también contra AuraDB (ver «Validación en AuraDB»).

## Eliminación (6.14)

- Solo incidentes `open` → **204**. Otros estados → **409** `Solo se pueden eliminar incidentes en estado open. Los demás conservan su historial.`
- Se borran de forma explícita su `OCCURRED_ON` y su `ASSIGNED_TO` (salientes) y después el nodo, en una sola consulta. **No** se usa `DETACH DELETE`. Nunca se borra el elemento ni el técnico.
- Si el incidente tuviera **otras** relaciones (solo posibles por escrituras externas), no se elimina: **409** `El incidente tiene relaciones no previstas por el modelo y no se ha eliminado. Debe revisarse con las auditorías de integridad.` La consulta repite esa guarda en su `WHERE`, así que `DELETE i` nunca falla a medias.
- La eliminación es física e irreversible (11.3: política de respaldos pendiente).

## Listado: `GET /api/incidents`

| Parámetro | Valores | Predeterminado |
|---|---|---|
| `page` | entero positivo estricto | `1` |
| `limit` | entero positivo estricto, máximo **100** | `20` |
| `status` | `open`, `in_progress`, `resolved`, `closed` | sin filtro |
| `severity` | `low`, `medium`, `high`, `critical` | sin filtro |
| `elementId` | UUID (normalizado a minúsculas); sigue `OCCURRED_ON` | sin filtro |
| `search` | texto sobre `title`; se recorta; máximo **100** caracteres | sin filtro |
| `sortBy` | `reportedAt`, `updatedAt`, `title`, `severity`, `status` | `reportedAt` |
| `sortOrder` | `asc`, `desc` | `desc` para `reportedAt`, `updatedAt` y `severity`; `asc` para `title` y `status` |

Reglas (comunes con `GET /api/elements`, en `validation/list-query.js`):

- Parámetros desconocidos o repetidos → 400. Vacíos o en blanco → ausentes.
- Todos los problemas se informan juntos en un solo 400.
- `search`: `toLower(title) CONTAINS toLower($search)`, comparación literal (nunca expresión regular); no ignora acentos.
- `severity` y `status` se ordenan por **rango** (gravedad: `low < medium < high < critical`; ciclo de vida: `open < in_progress < resolved < closed`), no alfabéticamente. `title` sin distinguir mayúsculas y, después, el título original.
- Desempate final siempre por `id` ascendente: orden total y estable entre páginas.
- Diez variantes de consulta fijas (5 campos × 2 sentidos) generadas al cargar el módulo; ningún valor del usuario entra en el texto Cypher.
- `SKIP`/`LIMIT` como enteros de Neo4j (`neo4j.int`).
- Conteo y página en la **misma** transacción de lectura. Una página fuera de rango no consulta la lista: `data: []` con el `total` real.

`pagination`: `{ page, limit, total, totalPages, hasNextPage, hasPreviousPage }` (igual que en elementos).

## Incidentes de un elemento: `GET /api/elements/:id/incidents`

- Patrón `(i:Incident)-[:OCCURRED_ON]->(e:Element {id: $elementId})`.
- Filtros opcionales `status` y `severity` (mismas reglas que el listado; otros parámetros → 400).
- Orden estable: `reportedAt` descendente y, después, `id`.
- Elemento inexistente → **404** `El elemento no existe.` Elemento sin incidentes → `data: []`.
- Sin paginación (como los listados de relaciones).

## Códigos HTTP

| Código | Cuándo |
|---|---|
| 200 | Consulta, listado, edición, transición, asignación, desasignación. |
| 201 | Creación. |
| 204 | Eliminación. |
| 400 | Validación local: cuerpo, UUID, enumerados, campos no permitidos, parámetros, JSON inválido. |
| 404 | Incidente, elemento o técnico inexistente; incidente sin técnico al desasignar; ruta inexistente. |
| 409 | Estado que no admite la operación, técnico inactivo o ya asignado, relaciones no previstas, estado cambiado durante la operación. |
| 413 | Cuerpo mayor que 100 kB. |
| 503 | `WRITE_QUEUE_FULL` o `WRITE_QUEUE_TIMEOUT`. |
| 500 | Error inesperado: mensaje genérico; el registro solo contiene el nombre y el código del error. |

Los mensajes 4xx son públicos y fijos; nunca incluyen datos internos de Neo4j.

## Transacciones

- **Escrituras** (crear, editar, transiciones, asignar, desasignar, eliminar): `runWrite` → cola global → una sesión → **una** transacción `executeWrite` con `timeout` de 30 s. Dentro: lectura del estado, decisión, escritura protegida y lectura del resultado. Cualquier error revierte la transacción. La sesión se cierra siempre.
- **Lecturas** (consulta, listados): `withSession` + `executeRead`, fuera de la cola.
- La validación local se hace antes de encolar: una petición inválida no ocupa la cola ni abre sesión.

## Concurrencia

Garantías **dentro de una única instancia** del backend (cola global, 6.9):

| Caso | Resultado |
|---|---|
| Dos transiciones simultáneas del mismo incidente | Se serializan: la primera se aplica; la segunda lee el estado nuevo y recibe 409. |
| Dos asignaciones simultáneas al mismo incidente | Se serializan: queda exactamente un técnico (el de la última en entrar a la cola). |
| Edición simultánea con una eliminación | La que entra primero se aplica; la otra recibe 404 (si se eliminó) o la eliminación procede con los datos editados. |
| Escritura de un incidente simultánea con la desactivación o reactivación de su elemento | Se serializan. Crear incidentes sobre elementos inactivos está permitido (6.6) y la desactivación no modifica incidentes (6.13), así que ningún orden viola reglas; el recuento de incidentes pendientes de la advertencia de desactivación refleja las escrituras confirmadas antes. |

Las escrituras protegidas (`WHERE` sobre el estado) son una defensa adicional: si el estado cambió (por ejemplo, por una escritura externa), no se escribe nada y se responde 409.

Las dos primeras filas se comprobaron en AuraDB con peticiones HTTP simultáneas a una instancia:

- 6 `start` → 1×200 y 5×409;
- 6 asignaciones del mismo técnico → 1×200 y 5×409 `ALREADY_ASSIGNED`;
- 6 reasignaciones alternando dos técnicos → 4×200 y 2×409 `ALREADY_ASSIGNED`, con exactamente una `ASSIGNED_TO` al final.

  La cola las procesó en un orden distinto del de envío, y cada 409 llegó justo después de que ese mismo técnico quedara asignado: es el comportamiento correcto. La prueba esperaba 6×200 y se registró como **FAIL por una expectativa incorrecta del test**, no por un defecto del producto.

`writeQueue` no es coordinación distribuida ni un bloqueo de Neo4j. Fuera de la configuración soportada (varias instancias, o escrituras directas en la base) estas garantías no se mantienen (10.3), y las auditorías A6 y A9 detectan los incumplimientos a posteriori. **Comprobado en AuraDB con dos instancias** (dos procesos con la misma configuración y colas independientes):

| Caso (peticiones simultáneas, una a cada instancia) | Resultado observado |
|---|---|
| `start` del mismo incidente | **Ambas 200**: la transición se aplicó dos veces (estado final `in_progress`, `updatedAt` de la segunda). La escritura protegida (`WHERE i.status = 'open'`) no lo impide: cada transacción leyó `open` antes de que la otra confirmara. |
| Asignar técnicos distintos al mismo incidente | **Ambas 200 en 5 de 5 rondas, con dos `ASSIGNED_TO`**: se incumple la cardinalidad 0..1 (4.4). `DELETE …/technician` elimina todas las relaciones del incidente y lo deja coherente. |

Son **limitaciones de una ejecución con varias instancias**, no defectos de la configuración soportada. La decisión arquitectónica es ejecutar el backend como **una sola instancia** (`README.md` de esta carpeta, «Arquitectura operativa»). No se implementa coordinación distribuida. La unicidad de `email` de técnicos sí se mantiene con varias instancias, porque la impone la restricción `technician_email_unique` (ver `api-tecnicos.md`).

### Reintentos tras un resultado ambiguo

`executeWrite` puede repetir una transacción que en realidad se confirmó:

| Operación | Si el intento anterior se confirmó | Estado final | Respuesta |
|---|---|---|---|
| `POST /api/incidents` | El UUID se genera fuera de la función transaccional; el `MERGE` del nodo (sin `ON MATCH SET`) y el de `OCCURRED_ON` encuentran lo ya creado. | Idempotente: un incidente, una relación, mismas fechas | Idempotente: **201** con el mismo incidente. |
| `PATCH /api/incidents/:id` | Vuelve a aplicar los mismos valores. | Idempotente en los campos de negocio | **200**, con otro `updatedAt`. |
| `start`, `resolve`, `close` | La lectura encuentra el estado de destino. | Idempotente | **409** aunque la transición se aplicó. |
| `PUT …/technician` | El técnico ya está asignado. | Idempotente | **409** aunque la asignación se aplicó. |
| `DELETE …/technician` | Ya no hay técnico. | Idempotente | **404** aunque la desasignación se aplicó. |
| `DELETE /api/incidents/:id` | El incidente ya no existe. | Idempotente | **404** aunque la eliminación se aplicó. |

El cliente puede comprobar el estado real con `GET /api/incidents/:id`.

## Pruebas

| Archivo | Cobertura |
|---|---|
| `backend/test/validation/incident.validation.test.js` | Cuerpos, enumerados, campos prohibidos, UUID, parámetros del listado. |
| `backend/test/validation/list-query.test.js` | Helper común de parámetros y regresión exacta de `GET /api/elements`. |
| `backend/test/repositories/incident.repository.test.js` | Texto de las consultas (direcciones, guardas, sin `DETACH`, variantes de orden) y traducción de resultados. |
| `backend/test/services/incident.service.test.js` | Reglas, orden de comprobaciones, reintentos ambiguos, concurrencia con la cola real, cierre de sesiones y lanzamiento de los 404/409 dentro de la transacción (con un doble que restaura el grafo al fallar). |
| `backend/test/routes/incidents.routes.test.js` | Contrato HTTP completo con Express y el manejador de errores reales. |
| `backend/test/routes/technicians.routes.test.js` | API de técnicos y flujo completo de `ASSIGNED_TO` (registrar, asignar, reasignar, rechazar, desasignar) sobre un único grafo simulado. |

Dobles de Neo4j: `backend/test/helpers/fake-incident-graph.js` y `fake-technician-store.js` (grafo en memoria por texto exacto de consulta). No interpretan Cypher. En AuraDB se comprobó que las operaciones rechazadas (400, 404, 409) no dejan cambios: el nodo y sus relaciones eran idénticos antes y después.

## Validación en AuraDB

Campaña del 2026-12-06 contra `MapaTI-Development` (Neo4j 5.27-aura), común a incidentes y técnicos:

- **Ejecución:** dos instancias del backend; elementos, técnicos e incidentes temporales creados mediante la API; cada paso contrastado con consultas de solo lectura.
- **Resultado:** 250 casos PASS, 3 FAIL y 2 NOT VERIFIED.
  - Dos FAIL son los hallazgos con **dos instancias** descritos en «Concurrencia».
  - El tercero es una **expectativa incorrecta del test** de reasignaciones simultáneas (también en «Concurrencia»), no un defecto del producto.
- **Pruebas automatizadas:** 651/651 antes y después.
- **Limpieza:** solo los UUID registrados, sin `DETACH DELETE`. La base quedó como estaba: 0 nodos y 0 relaciones.

Verificado:

- `EXPLAIN` de las 23 sentencias de `INCIDENT_QUERIES` (13 consultas más las 10 variantes del listado): aceptadas, runtime PIPELINED. Las búsquedas por `id` usan `NodeUniqueIndexSeek` (`incident_id_unique`, `element_id_unique`, `technician_id_unique`); el listado y el conteo recorren la etiqueta (`NodeByLabelScan`). `PROFILE` de las lecturas representativas: sin escrituras; los tiempos medidos no son una medida de rendimiento.
- Creación sobre elemento activo e inactivo (6.6): `status open`, `reportedAt = updatedAt` (ZONED DATETIME), sin `resolvedAt`, `Location`. Elemento inexistente: 404, sin nodo huérfano. Entradas inválidas: 400 sin escritura.
- **Cada incidente creado tiene exactamente una `(Incident)-[:OCCURRED_ON]->(Element)`**, hacia el elemento indicado, ninguna entrante ni de otro tipo. Ninguna operación posterior (edición, transiciones, asignación) la cambió.
- Consulta, listado (filtros, `search`, los cinco órdenes, paginación, página fuera de rango, 400) y `/api/elements/:id/incidents` (orden, filtros, elemento sin incidentes, 404).
- `PATCH`: campos editables, `description: null` elimina la propiedad, `updatedAt` avanza y `reportedAt` no cambia. Campos no editables: 400 sin cambios.
- Ciclo de vida completo; saltos, retrocesos, repeticiones y reapertura: 409 sin cambiar estado ni fechas. `resolvedAt = updatedAt` al resolver; se conserva al cerrar.
- Eliminación de un incidente `open` con `OCCURRED_ON` y `ASSIGNED_TO`: 204; el elemento y el técnico siguen intactos, cada uno con una relación menos. Incidentes `in_progress`, `resolved` y `closed`: 409.
- Flujo completo de `ASSIGNED_TO`, con la dirección comprobada en cada paso. También: concurrencia de una instancia, sesiones cerradas en los errores y reintento de `CREATE_INCIDENT` con el mismo `id` (un nodo, una relación).

No verificado (NOT VERIFIED, no se cuentan como PASS):

- Un resultado ambiguo real (confirmación seguida de un fallo de red). Solo se repitió la función transaccional con el mismo `id`.
- La traducción de errores transitorios o de tiempo de espera de Neo4j: no se pueden provocar de forma segura.

## Limitaciones

- Sin edición de técnicos (`api-tecnicos.md`).
- Ciclo de vida rígido (10.9): sin reapertura ni retrocesos; un incidente que salió de `open` no se puede corregir ni eliminar.
- `PATCH` sin control optimista de concurrencia (última escritura gana).
- `GET /api/elements/:id/incidents` no está paginado.
- `search` no ignora acentos; no se limita la longitud de `title` ni de `description` más allá del límite del cuerpo (100 kB), porque el modelo no la define.
- Garantías de concurrencia limitadas a una instancia, la única configuración soportada (6.9, 10.3). Si se ejecutaran varias instancias, se comprobó en AuraDB que una transición puede aplicarse dos veces y que un incidente puede quedar con dos `ASSIGNED_TO` (ver «Concurrencia»).

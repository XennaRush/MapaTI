# API de elementos

Endpoints implementados: registrar, consultar y listar elementos (etapas 1 y 2); editar, desactivar y reactivar elementos (etapa 3). Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.1, 3.4, 4.3, 6.3, 6.6, 6.8, 6.9, 6.12, 6.13 y 6.14).

No existe eliminación física de elementos (6.14): la baja es lógica, mediante la desactivación.

Otras rutas bajo `/api/elements/:id`, documentadas aparte: relaciones (`api-relaciones.md`), incidentes del elemento (`api-incidentes.md`) y **análisis de impacto**, `GET /api/elements/:id/impact` (`api-impacto.md`).

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/elements.routes.js` | Traducir HTTP ↔ servicio. Sin lógica. |
| Middleware | `backend/src/middleware/empty-body.js` | Rechazar cuerpos no JSON con contenido en `deactivate` y `reactivate`. |
| Servicio | `backend/src/services/element.service.js` | Validar, usar la cola global para escribir (`runWrite`), abrir y cerrar sesiones (`withSession`), decidir las transiciones de estado, construir las advertencias y calcular la paginación. |
| Validación | `backend/src/validation/element.validation.js` | Reglas locales de la petición (funciones puras). |
| Parámetros de listados | `backend/src/validation/list-query.js` | Reglas comunes de `page`, `limit`, enumerados, `search` y parámetros repetidos; compartido con `GET /api/incidents` y `GET /api/technicians`. |
| Repositorio | `backend/src/repositories/element.repository.js` | Cypher parametrizado y conversión del nodo a JSON. |
| Errores | `backend/src/errors/http-errors.js` | `ValidationError` (400), `NotFoundError` (404) y `ConflictError` (409), atendidos por el middleware centralizado. |

El servicio recibe sus dependencias (`openSession`, `writeQueue`), que `app.js` conecta con el driver compartido y la cola global. Así las pruebas no necesitan Neo4j.

## Formato de respuesta

- Éxito: `{ "status": "ok", "data": { ...elemento } }`; en el listado, `data` es un array y se añade `pagination`; al desactivar o reactivar se añade `warnings`.
- Error: `{ "status": "error", "message": "..." }` (formato del middleware existente; los errores de la cola añaden `code`; los 409 no lo añaden).

Elemento devuelto:

```json
{
  "id": "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b",
  "name": "SRV-WEB-01",
  "kind": "server",
  "status": "active",
  "description": "Servidor web",
  "location": "Rack 3",
  "createdAt": "2026-12-05T10:30:00.123000000Z",
  "updatedAt": "2026-12-05T10:30:00.123000000Z"
}
```

Las fechas son `DateTime` nativos en Neo4j y se envían como cadena ISO 8601 (`DateTime.toString()`), con nueve posiciones decimales en los segundos. Ese es el **formato de representación**, no la precisión del valor: en las pruebas realizadas contra Neo4j AuraDB 5.27, `datetime()` mostró una precisión efectiva de **milisegundos** (las seis últimas cifras decimales fueron siempre `0`, por ejemplo `2026-12-06T00:22:16.562000000Z`). `description` y `location` se **omiten** si el elemento no las tiene.

## `POST /api/elements`

Cuerpo: `name` (obligatorio), `kind` (obligatorio), `description` y `location` (opcionales).

| Regla | Detalle |
|---|---|
| `name` | Texto no vacío. Se eliminan los espacios iniciales y finales. No es único. |
| `kind` | Exactamente uno de `server`, `router`, `switch`, `computer`, `database`, `application`, `service`, `firewall`, `access_point`, `storage`, `other`. |
| Opcionales | Texto. Ausentes, `null`, vacíos o en blanco no se almacenan. Se recortan los espacios. |
| `id`, `status`, `createdAt`, `updatedAt` | Si el cliente los envía, **400** (6.8). |
| Otros campos | **400** (campos no reconocidos). |

Flujo:

1. Validación local (fuera de la cola). Error → **400**.
2. Generación del `id` (UUID v4, minúsculas) con `crypto.randomUUID()`.
3. Turno en la cola global de escritura. Cola llena o espera agotada → **503** (`WRITE_QUEUE_FULL` / `WRITE_QUEUE_TIMEOUT`).
4. `executeWrite` con `timeout` de 30 s: `MERGE (e:Element {id: $id}) ON CREATE SET …` con `status: 'active'` y `createdAt = updatedAt = datetime()`.
5. Cierre de la sesión (`withSession`) y liberación de la cola.

**Idempotencia ante reintentos.** El `id` se genera una sola vez, antes de la función transaccional. Si `executeWrite` repite la transacción porque el resultado del primer intento fue ambiguo (se confirmó, pero la confirmación no llegó), el `MERGE` encuentra el nodo ya creado y lo devuelve sin modificarlo: no hay `ON MATCH SET`. Así no se crea un duplicado ni se produce un error de unicidad. La restricción `element_id_unique` se mantiene como respaldo. El cliente nunca puede enviar el `id`.

Respuesta: **201**, cabecera `Location: /api/elements/<id>` y el elemento creado.

## `GET /api/elements/:id`

1. Validación del UUID (formato 8-4-4-4-12 hexadecimal; se normaliza a minúsculas). Inválido → **400**.
2. `executeRead` con `MATCH (e:Element {id: $id})`. **No** pasa por la cola.
3. Cierre de la sesión (`withSession`).

Respuesta: **200** con el elemento, o **404** `Elemento no encontrado.`

Se devuelve el elemento aunque esté `inactive` (la consulta individual no filtra por estado).

## `GET /api/elements`

Listado paginado con filtros y orden. Es una lectura: **no** pasa por la cola de escritura.

### Parámetros de consulta

| Parámetro | Valores | Predeterminado |
|---|---|---|
| `page` | Entero positivo | `1` |
| `limit` | Entero positivo, máximo `100` | `20` |
| `kind` | Un valor exacto del catálogo de `kind` (3.1) | Sin filtro |
| `status` | `active` o `inactive` | Sin filtro: activos **e** inactivos |
| `search` | Texto, máximo 100 caracteres tras recortar espacios | Sin filtro |
| `sortBy` | `name`, `kind`, `status`, `createdAt`, `updatedAt` | `createdAt` |
| `sortOrder` | `asc` o `desc` | `asc` para `name`, `kind` y `status`; `desc` para `createdAt` y `updatedAt` |

Reglas de validación (cualquier incumplimiento → **400**, con todos los problemas en un solo mensaje):

- Los parámetros desconocidos se rechazan, aunque estén vacíos.
- Un parámetro repetido (`?kind=a&kind=b`) se rechaza.
- Un valor vacío o en blanco (`?kind=`) equivale a no enviarlo: se aplica el predeterminado.
- `page` y `limit` admiten solo dígitos, sin signo ni ceros iniciales (`0`, `-1`, `1.5`, `1e2`, `+2` y `01` se rechazan). El desplazamiento `(page - 1) × limit` debe ser un entero seguro.
- `kind`, `status`, `sortBy` y `sortOrder` deben coincidir exactamente: en minúsculas (salvo `createdAt` y `updatedAt`, tal como se escriben) y sin espacios.
- Un `sortOrder` explícito prevalece sobre el predeterminado. Si solo se envía `sortOrder`, `sortBy` sigue siendo `createdAt`.
- `search` cuenta caracteres Unicode (puntos de código), no bytes ni unidades UTF-16.

### Búsqueda

`toLower(e.name) CONTAINS toLower($search)`: coincidencia parcial sobre `name`, **sin** distinguir mayúsculas y **distinguiendo acentos** (`integracion` no encuentra `integración`). Es una comparación literal: `%`, `_`, `.`, `*`, `(`, `'` y similares no tienen significado especial; nunca se usan expresiones regulares.

### Orden determinista

| `sortBy` | `ORDER BY` |
|---|---|
| `name` | `toLower(e.name) <dir>, e.name <dir>, e.id ASC` |
| `kind`, `status`, `createdAt`, `updatedAt` | `e.<campo> <dir>, e.id ASC` |

El `id` (único) es siempre el último criterio y siempre ascendente. Las diez combinaciones son consultas estáticas, generadas al cargar el módulo a partir de constantes; el valor validado solo elige cuál ejecutar. Ningún valor del usuario entra en el texto Cypher.

### Ejecución

En una sola sesión y una sola transacción de lectura (`executeRead`):

1. `COUNT`: total de elementos que cumplen los filtros.
2. `LIST`: la página pedida, con `SKIP $skip LIMIT $limit`. Solo se ejecuta si `skip < total`.

`skip` y `limit` se envían como enteros de Neo4j (`neo4j.int`): el driver enviaría un `number` de JavaScript como decimal, y `SKIP`/`LIMIT` exigen enteros.

### Respuesta

**200**:

```json
{
  "status": "ok",
  "data": [ { "id": "…", "name": "…", "kind": "server", "status": "active", "createdAt": "…", "updatedAt": "…" } ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

- Cada elemento tiene el mismo formato que en `GET /api/elements/:id`: fechas ISO 8601 y opcionales ausentes omitidos.
- `totalPages = ceil(total / limit)` (0 si no hay resultados); `hasNextPage = page < totalPages`; `hasPreviousPage = page > 1`.
- Una página fuera de rango **no** es un error: **200** con `data: []` y el `total` real.

### Limitaciones

- **Conteo y página no son una instantánea.** Con el aislamiento *read committed* de Neo4j, una escritura confirmada entre `COUNT` y `LIST` puede hacer que `total` y la página difieran momentáneamente (por ejemplo, en un elemento).
- **Paginación por desplazamiento.** Si se crean o modifican elementos entre la petición de una página y la siguiente, las filas pueden desplazarse: un elemento puede repetirse o no aparecer al recorrer las páginas. El orden dentro de cada respuesta sigue siendo determinista.
- **Rendimiento.** Sin índices sobre `kind` y `status` ni índice de texto sobre `name`, el filtro recorre todos los nodos `Element`. Es irrelevante para el volumen previsto; añadir índices sería un cambio de esquema aparte.
- **Orden de texto.** `kind`, `status` y el segundo criterio de `name` comparan por punto de código Unicode.

## Escrituras: infraestructura común

Todas las escrituras (`POST`, `PATCH`, `deactivate` y `reactivate`) usan el mismo camino, `runWrite`, creado con `createRunWrite` (`backend/src/infrastructure/run-write.js`) y compartido con las escrituras de relaciones (`docs/arquitectura/api-relaciones.md`):

1. Validación local (UUID, cuerpo), **fuera** de la cola. Error → **400** sin ocupar la cola ni abrir sesión.
2. Turno en la cola global de escritura. Cola llena o espera agotada → **503** (`WRITE_QUEUE_FULL` / `WRITE_QUEUE_TIMEOUT`).
3. Sesión del driver compartido (`withSession`) y **una sola** transacción `executeWrite` con `timeout` de 30 s (`NEO4J_WRITE_TRANSACTION_TIMEOUT_MS`).
4. Dentro de la transacción: lecturas de comprobación, decisión y escritura protegida.
5. Cierre de la sesión y liberación de la cola, con éxito o con error.

Un `NotFoundError` o `ConflictError` lanzado dentro de la transacción la **revierte**, y el driver lo propaga sin reintentar: solo reintenta errores transitorios de Neo4j.

## `PATCH /api/elements/:id`

Edita las propiedades de un elemento **activo o inactivo** (6.12).

| Campo del cuerpo | Ausente | Texto con contenido | `null`, `""` o en blanco | Otro tipo |
|---|---|---|---|---|
| `name` | Sin cambios | Se guarda recortado | **400** | **400** |
| `kind` | Sin cambios | Valor exacto del catálogo (3.1), como al crear; si no, **400** | **400** | **400** |
| `description`, `location` | Sin cambios | Se guarda recortado | Se **elimina** la propiedad | **400** |

Reglas adicionales (cualquier incumplimiento → **400**, con todos los problemas en un solo mensaje):

- Debe incluir al menos uno de `name`, `kind`, `description`, `location`. `{}` → **400**.
- `id`, `status`, `createdAt` o `updatedAt` → **400** (6.8, 6.12). `status` solo cambia con desactivar o reactivar.
- Campos no reconocidos → **400**.
- El cuerpo debe ser un objeto JSON; sin cuerpo → **400**.

Consulta (estática; solo `$id` y `$changes` son parámetros):

```cypher
MATCH (e:Element {id: $id})
SET e += $changes, e.updatedAt = datetime()
RETURN e
```

- `$changes` contiene **solo** las propiedades enviadas y validadas. Un opcional vacío llega como `null`, y en `SET e += map` una clave con valor `null` **elimina** la propiedad: nunca se almacena `null` (3).
- `status` no forma parte de `$changes` ni de la consulta: editar un elemento inactivo **no** lo reactiva.
- `createdAt` no se modifica. `updatedAt` se genera con `datetime()` en **cada** `PATCH` válido, aunque los valores enviados coincidan con los guardados.
- No se leen ni modifican relaciones; editar `kind` no altera las relaciones del elemento (6.12).

Respuesta: **200** `{ "status": "ok", "data": <elemento> }`, o **404** `Elemento no encontrado.` si no existe (no se escribe nada).

## Desactivación y reactivación

`POST /api/elements/:id/deactivate` y `POST /api/elements/:id/reactivate` (6.13).

Cuerpo: ninguno o `{}`.

| Petición | Resultado |
|---|---|
| Sin cuerpo: sin `Content-Length` ni `Transfer-Encoding`, o `Content-Length: 0`, con cualquier `Content-Type` o sin él | Aceptada |
| JSON `{}` | Aceptada |
| JSON `null`, de tipo string o de tipo número | **400** `El cuerpo JSON no es válido.` (`express.json` solo admite objetos y arrays) |
| JSON `[]` o un objeto con datos | **400** `Esta operación no admite datos en el cuerpo de la solicitud.` |
| Cualquier cuerpo no JSON con contenido (`text/plain`, `application/x-www-form-urlencoded`, `application/xml`, binario, sin `Content-Type`…) | **400** `Esta operación no admite datos en el cuerpo de la solicitud.` |

`express.json` solo procesa los cuerpos `application/json`: los demás llegarían con `req.body` sin definir, como una petición sin cuerpo. Por eso estas dos rutas usan el middleware `rejectNonJsonBody`, que decide **solo por las cabeceras**, sin leer el stream:

- Hay contenido si existe `Transfer-Encoding` (longitud desconocida, p. ej. `chunked`) o si `Content-Length` es mayor que 0. Muchos clientes envían `Content-Length: 0` en un `POST` sin cuerpo: no se rechaza.
- Si hay contenido y no es `application/json` (el mismo criterio de `express.json`), responde **400** antes de la validación del servicio y sin ocupar la cola.
- Un cuerpo `chunked` no JSON se rechaza aunque resulte estar vacío, porque su longitud no se conoce sin leerlo.

El cuerpo JSON ya procesado lo valida el servicio: solo se admite un objeto sin propiedades. `POST`, `PATCH` y `GET` no usan este middleware.

| Operación | Transición | Comprobaciones en la transacción | Advertencia |
|---|---|---|---|
| Desactivar | `active → inactive` | Existe y está `active`. Cuenta los incidentes `open` o `in_progress` asociados mediante `OCCURRED_ON`. | `PENDING_INCIDENTS` si hay alguno |
| Reactivar | `inactive → active` | Existe y está `inactive`. **No** forma parte de un ciclo de `DEPENDS_ON`. Cuenta las relaciones conservadas. | `RETAINED_RELATIONSHIPS` si hay alguna |

Ambas operaciones conservan **todas** las relaciones, no eliminan nodos, no modifican `createdAt` y actualizan `updatedAt` con `datetime()`. La desactivación **no** se impide por tener incidentes pendientes, y no modifica esos incidentes, su estado, sus asignaciones ni su `OCCURRED_ON`.

### Ejecución

Dos consultas en la **misma** transacción de escritura:

1. **Lectura del estado** (solo lectura):

   ```cypher
   // Desactivación (consulta del modelo, 6.13)
   MATCH (e:Element {id: $id})
   RETURN e.status AS status,
          COUNT {
            (i:Incident)-[:OCCURRED_ON]->(e)
            WHERE i.status IN ['open', 'in_progress']
          } AS pendingIncidents

   // Reactivación
   MATCH (e:Element {id: $id})
   RETURN e.status AS status,
          EXISTS { MATCH (e)-[:DEPENDS_ON*1..]->(e) } AS inCycle,
          COUNT { (e)-[:DEPENDS_ON]->() } AS dependsOnOutgoing,
          COUNT { ()-[:DEPENDS_ON]->(e) } AS dependsOnIncoming,
          COUNT { (e)-[:CONNECTED_TO]-() } AS connectedTo
   ```

   La detección de ciclos no limita la longitud ni filtra por estado (6.3). `CONNECTED_TO` se cuenta sin dirección.

2. **Decisión** en el servicio: sin filas → **404**; estado de destino ya alcanzado, estado almacenado no válido o ciclo → **409**. En la reactivación, solo se continúa si `inCycle` es exactamente `false`: un valor ausente o no booleano también se rechaza con **409**, porque no se pudo verificar la integridad (no se afirma que haya un ciclo). En todos esos casos no se ejecuta ninguna escritura.

3. **Transición protegida**:

   ```cypher
   MATCH (e:Element {id: $id})
   WHERE e.status = 'active'          // 'inactive' al reactivar
   SET e.status = 'inactive', e.updatedAt = datetime()   // 'active' al reactivar
   RETURN e
   ```

   Si no devuelve filas (el estado ya no es el de origen cuando se evalúa la condición), se responde **409** y no se escribe nada. La condición es una **defensa adicional**, no una garantía de coordinación con escrituras externas (ver «Concurrencia y reintentos»).

### Respuesta

**200**. `warnings` está **siempre** presente; es `[]` si no hay nada que advertir, y nunca contiene una advertencia con conteo cero.

```json
{
  "status": "ok",
  "data": { "id": "…", "name": "…", "kind": "server", "status": "inactive", "createdAt": "…", "updatedAt": "…" },
  "warnings": [
    {
      "code": "PENDING_INCIDENTS",
      "count": 2,
      "message": "El elemento tiene 2 incidentes abiertos o en progreso asociados. La desactivación no los modifica."
    }
  ]
}
```

```json
{
  "status": "ok",
  "data": { "id": "…", "status": "active", "…": "…" },
  "warnings": [
    {
      "code": "RETAINED_RELATIONSHIPS",
      "counts": { "dependsOnOutgoing": 1, "dependsOnIncoming": 0, "connectedTo": 2 },
      "message": "El elemento conserva 3 relaciones (DEPENDS_ON y CONNECTED_TO). Vuelven a participar en las consultas, como el análisis de impacto, cuando los demás elementos implicados también están activos."
    }
  ]
}
```

### Errores

| Código | Caso | Mensaje |
|---|---|---|
| 400 | UUID no válido o datos en el cuerpo | Mensaje de validación |
| 404 | El elemento no existe | `Elemento no encontrado.` |
| 409 | Desactivar un elemento inactivo | `El elemento ya está inactivo.` |
| 409 | Reactivar un elemento activo | `El elemento ya está activo.` |
| 409 | Reactivar un elemento que forma parte de un ciclo de `DEPENDS_ON` | `No se puede reactivar el elemento: forma parte de un ciclo de dependencias (DEPENDS_ON). …` |
| 409 | Reactivar sin un resultado verificable de la comprobación de ciclos (`inCycle` ausente o no booleano) | `No fue posible verificar la integridad de las dependencias del elemento. No se ha reactivado.` |
| 409 | El estado almacenado no es `active` ni `inactive` | `El estado actual del elemento no permite desactivarlo.` / `…reactivarlo.` |
| 409 | La transición protegida no encontró el estado esperado | `El estado del elemento cambió durante la operación. Vuelve a intentarlo.` |
| 503 | Cola llena o espera agotada | Errores existentes de la cola, con `code` |
| 500 | Fallo de Neo4j | `Error interno del servidor.` |

El ciclo solo debería detectarse si hubo escrituras externas al backend (6.13): la creación de dependencias, cuando exista, impedirá crearlos. Debe revisarse con las auditorías del modelo (sección 9).

## Concurrencia y reintentos

- **Serialización.** La cola global (concurrencia 1) serializa las escrituras que pasan por **una misma instancia** del backend. Dos desactivaciones simultáneas del mismo elemento enviadas a esa instancia se ejecutan una tras otra: la primera responde **200** y la segunda **409**.
- **La condición de estado es una defensa adicional.** El `WHERE e.status = 'active'` (o `'inactive'`) de la transición protegida rechaza la transición si el estado ya no es el de origen cuando se evalúa. **No** garantiza coordinación con escrituras externas al backend (por ejemplo, desde la consola de Neo4j) ni con otras instancias del backend, cada una con su propia cola (modelo 6.9 y limitación 3 de la sección 10):
  - En los planes observados en AuraDB 5.27 (`EXPLAIN`), las consultas de escritura localizan el nodo con `NodeUniqueIndexSeek(Locking)`. **No** se verificó experimentalmente qué bloqueo concreto se adquiere ni el orden exacto entre la evaluación de la condición y la adquisición del bloqueo de escritura del nodo. Por eso no se asume que la condición se vuelva a evaluar con el bloqueo tomado: una escritura externa confirmada entre la evaluación y la escritura podría no detectarse.
  - Las comprobaciones sobre otros nodos (incidentes, relaciones, ciclos) no se protegen con el bloqueo del elemento.
  - Esta etapa no añade bloqueos explícitos en Neo4j.
- **`PATCH`: última escritura gana.** No hay control optimista de concurrencia (`If-Match`): si dos ediciones del mismo elemento llegan seguidas, la segunda sobrescribe los campos que envía.
- **Reintento ambiguo de `PATCH`.** Si `executeWrite` repite la transacción porque la confirmación del primer intento no llegó, la consulta se ejecuta de nuevo con los mismos parámetros: las propiedades editables quedan igual, pero `updatedAt` se **vuelve a generar**. `PATCH` no es completamente idempotente.
- **Reintento ambiguo de desactivar o reactivar.** Si el primer intento llegó a confirmarse y el reintento encuentra el elemento ya en el estado de destino, la operación responde **409** aunque la transición se haya aplicado. El cliente puede comprobar el estado real con `GET /api/elements/:id`.
- **Advertencias.** Los conteos se leen dentro de la misma transacción que la transición; con el aislamiento *read committed* de Neo4j, una escritura externa confirmada entre la lectura y la transición podría no reflejarse en ellos.

## Cierre de sesiones

`backend/src/infrastructure/neo4j-session.js` (`withSession`) abre la sesión, ejecuta la operación y la cierra siempre. Un fallo al cerrar es secundario: si la operación falló, se propaga **su** error; si terminó bien (por ejemplo, una escritura ya confirmada), se devuelve su resultado. En ambos casos el fallo del cierre se registra con `console.error` como `[elements] Error al cerrar la sesión de Neo4j (<código>).`, sin el mensaje del driver.

## Errores internos

Cualquier otro fallo (por ejemplo, de Neo4j) llega al middleware como **500** con el mensaje genérico, sin detalles del driver.

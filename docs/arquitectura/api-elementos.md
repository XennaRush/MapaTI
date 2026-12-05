# API de elementos

Endpoints implementados: registrar, consultar y listar elementos (etapas 1 y 2). Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.1, 3.4, 6.8, 6.9 y 6.12).

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/elements.routes.js` | Traducir HTTP ↔ servicio. Sin lógica. |
| Servicio | `backend/src/services/element.service.js` | Validar, usar la cola global para escribir, abrir y cerrar sesiones (`withSession`) y calcular la paginación. |
| Validación | `backend/src/validation/element.validation.js` | Reglas locales de la petición (funciones puras). |
| Repositorio | `backend/src/repositories/element.repository.js` | Cypher parametrizado y conversión del nodo a JSON. |
| Errores | `backend/src/errors/http-errors.js` | `ValidationError` (400) y `NotFoundError` (404), atendidos por el middleware centralizado. |

El servicio recibe sus dependencias (`openSession`, `writeQueue`), que `app.js` conecta con el driver compartido y la cola global. Así las pruebas no necesitan Neo4j.

## Formato de respuesta

- Éxito: `{ "status": "ok", "data": { ...elemento } }`; en el listado, `data` es un array y se añade `pagination`.
- Error: `{ "status": "error", "message": "..." }` (formato del middleware existente; los errores de la cola añaden `code`).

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

Las fechas son `DateTime` nativos en Neo4j y se envían como cadena ISO 8601 (`DateTime.toString()`, precisión de nanosegundos). `description` y `location` se **omiten** si el elemento no las tiene.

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

## Cierre de sesiones

`backend/src/infrastructure/neo4j-session.js` (`withSession`) abre la sesión, ejecuta la operación y la cierra siempre. Un fallo al cerrar es secundario: si la operación falló, se propaga **su** error; si terminó bien (por ejemplo, una escritura ya confirmada), se devuelve su resultado. En ambos casos el fallo del cierre se registra con `console.error` como `[elements] Error al cerrar la sesión de Neo4j (<código>).`, sin el mensaje del driver.

Respuesta: **200** con el elemento, o **404** `Elemento no encontrado.`

Se devuelve el elemento aunque esté `inactive` (la consulta individual no filtra por estado).

## Errores internos

Cualquier otro fallo (por ejemplo, de Neo4j) llega al middleware como **500** con el mensaje genérico, sin detalles del driver.

# API de elementos (etapa 1)

Endpoints implementados: registrar y consultar un `Element`. Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.1, 3.4, 6.8, 6.9 y 6.12).

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/elements.routes.js` | Traducir HTTP ↔ servicio. Sin lógica. |
| Servicio | `backend/src/services/element.service.js` | Validar, usar la cola global para escribir, abrir y cerrar sesiones (`withSession`). |
| Validación | `backend/src/validation/element.validation.js` | Reglas locales de la petición (funciones puras). |
| Repositorio | `backend/src/repositories/element.repository.js` | Cypher parametrizado y conversión del nodo a JSON. |
| Errores | `backend/src/errors/http-errors.js` | `ValidationError` (400) y `NotFoundError` (404), atendidos por el middleware centralizado. |

El servicio recibe sus dependencias (`openSession`, `writeQueue`), que `app.js` conecta con el driver compartido y la cola global. Así las pruebas no necesitan Neo4j.

## Formato de respuesta

- Éxito: `{ "status": "ok", "data": { ...elemento } }`.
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

## Cierre de sesiones

`backend/src/infrastructure/neo4j-session.js` (`withSession`) abre la sesión, ejecuta la operación y la cierra siempre. Un fallo al cerrar es secundario: si la operación falló, se propaga **su** error; si terminó bien (por ejemplo, una escritura ya confirmada), se devuelve su resultado. En ambos casos el fallo del cierre se registra con `console.error` como `[elements] Error al cerrar la sesión de Neo4j (<código>).`, sin el mensaje del driver.

Respuesta: **200** con el elemento, o **404** `Elemento no encontrado.`

Se devuelve el elemento aunque esté `inactive` (la consulta individual no filtra por estado).

## Errores internos

Cualquier otro fallo (por ejemplo, de Neo4j) llega al middleware como **500** con el mensaje genérico, sin detalles del driver.

# Cola global de escritura

Implementación: `backend/src/infrastructure/write-queue.js`.
Pruebas: `backend/test/infrastructure/write-queue.test.js` (`npm test`).
Decisión de diseño: `docs/modelo-datos/modelo-grafo-v0.3.md`, sección 6.9.

## Propósito

Serializar **todas** las operaciones que modifican el grafo, para que las comprobaciones de integridad (ciclos, duplicados, estados, cardinalidades, unicidad de `email`) y la escritura correspondiente no se intercalen con otras escrituras. Las lecturas **no** pasan por la cola.

## Parámetros

| Parámetro | Valor | Quién lo aplica |
|---|---|---|
| Concurrencia máxima | 1 | La cola (fijo). |
| Solicitudes en espera máximas | 50 (sin contar la que se está ejecutando) | La cola. |
| Tiempo máximo de espera en cola | 15 s, desde que se encola hasta que comienza | La cola. |
| Tiempo máximo de transacción Neo4j | 30 s (`NEO4J_WRITE_TRANSACTION_TIMEOUT_MS`) | El driver, mediante la opción `timeout` de `executeWrite`. |

## Tiempos: qué limita cada uno

Hay cuatro magnitudes distintas. Solo las dos primeras son parámetros de MapaTI.

| Magnitud | Valor | Origen | Qué limita |
|---|---|---|---|
| **Espera para entrar en la cola** | 15 s | `WRITE_QUEUE_TIMEOUT_MS` (cola) | El tiempo desde que se encola hasta que la operación **comienza**. Si se agota, la operación se rechaza (`WRITE_QUEUE_TIMEOUT`) y nunca se ejecuta. Deja de contar en cuanto comienza. |
| **Límite de cada transacción** | 30 s | `NEO4J_WRITE_TRANSACTION_TIMEOUT_MS`, pasado como `timeout` a `executeWrite` | La duración de **cada intento** de transacción. Lo aplica el **servidor** Neo4j, que la aborta al superarlo. No limita la operación completa si hay reintentos. |
| **Ventana de reintentos del driver** | 30 s (predeterminado) | `maxTransactionRetryTime` del driver; el proyecto **no** lo configura (`config/neo4j.js` solo fija `disableLosslessIntegers`) | Durante cuánto tiempo, contado desde el **primer fallo**, el driver sigue programando nuevos intentos ante errores reintentables (`ServiceUnavailable`, `SessionExpired`, errores transitorios). Entre intentos espera 1 s, 2 s, 4 s, 8 s… (±20 %). |
| **Ocupación de la cola por una operación** | Sin límite garantizado | Resultado de las anteriores | Todo el tiempo que la operación tarda en resolverse, **incluidos los reintentos y sus esperas**. La cola nunca interrumpe una operación iniciada. |

Valores predeterminados comprobados en el driver instalado (`neo4j-driver` 6.3.2, `neo4j-driver-core/lib/internal/transaction-executor.js` y `constants.js`): reintentos 30 s, retardo inicial 1 s, multiplicador 2, *jitter* 0,2; tiempo de conexión 30 s; espera para obtener conexión del *pool* 60 s.

### Ocupación de la cola: estimación, no garantía

- **Caso habitual:** una escritura sencilla dura milisegundos y libera la cola enseguida.
- **Con reintentos:** el driver solo decide si reintenta comparando el tiempo transcurrido **desde el primer fallo** con la ventana de 30 s; un intento que empieza dentro de la ventana puede terminar fuera de ella. Por tanto, la ocupación puede superar ampliamente 30 s. Una cota orientativa en el peor caso es la suma del primer intento (hasta 30 s), la ventana de reintentos (30 s), la última espera entre intentos (hasta unos 19 s) y el último intento (hasta 30 s): **del orden de 1,5 a 2 minutos**.
- **Fuera de esa cota:** fallos de red en los que el servidor no llega a aplicar su *timeout* dependen además de los tiempos de conexión y del *pool* del driver. Por eso la ocupación máxima **no está garantizada** por la configuración actual.
- **Efecto sobre las demás solicitudes:** mientras una operación ocupa la cola, las que esperan agotan sus 15 s y reciben `503 WRITE_QUEUE_TIMEOUT`. Es el comportamiento previsto ante una base de datos degradada, no un error de la cola.

Esta tarea solo documenta los valores actuales; ajustar `maxTransactionRetryTime` u otros límites sería una decisión aparte.

## Comportamiento

- Orden FIFO y una sola operación a la vez.
- Cada solicitante recibe el resultado o el error de **su** operación.
- Un error en una operación no bloquea la cola: se libera siempre y continúa con la siguiente.
- Instancia única por proceso: `import { writeQueue } from '../infrastructure/write-queue.js'`. No se crean colas nuevas en controladores ni servicios.
- `writeQueue.getStats()` devuelve `active`, `pending`, los límites configurados y contadores (`completed`, `failed`, `rejectedFull`, `rejectedTimeout`).

## Errores

| Clase | `code` | `status` | Cuándo |
|---|---|---|---|
| `WriteQueueFullError` | `WRITE_QUEUE_FULL` | 503 | Ya hay 50 solicitudes en espera. |
| `WriteQueueTimeoutError` | `WRITE_QUEUE_TIMEOUT` | 503 | La operación no comenzó en 15 s. |

Ambas heredan de `WriteQueueError`, así que un controlador puede distinguirlas con `instanceof` o por `code`. Sus mensajes son genéricos y no contienen datos de la operación.

## Uso desde un servicio

Los servicios no repiten este patrón: usan el helper común `createRunWrite({ openSession, writeQueue, tag })` de `backend/src/infrastructure/run-write.js`, que devuelve `runWrite(work)` y aplica los pasos 2 a 5 (cola → `withSession` → una transacción `executeWrite` con `timeout` → cierre y liberación). Lo usan `element.service.js`, `relationship.service.js`, `incident.service.js` y `technician.service.js`, con la cola global y el driver compartido que les pasa `app.js`. Si el cierre de la sesión falla, se conservan el resultado o el error de la operación y solo se registra el código del fallo.

Patrón equivalente, desarrollado (referencia):

```js
import { getDatabaseName, getDriver } from '../config/neo4j.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, writeQueue } from '../infrastructure/write-queue.js';

export async function createDependency(input) {
  // 1. Validación local de la petición (campos, tipos, valores), FUERA de la cola.
  const data = validateDependencyInput(input);

  // 2. Esperar turno en la cola global.
  return writeQueue.enqueue(async () => {
    const session = getDriver().session({ database: getDatabaseName() });
    try {
      // 3 y 4. Comprobaciones sobre el estado REAL del grafo y escritura, en UNA transacción.
      return await session.executeWrite(async (tx) => {
        // existencia y estado de los nodos, ciclos, duplicados...
        // MERGE / CREATE de la relación...
      }, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS });
    } finally {
      await session.close();
    }
  }); // 5. La cola se libera sola al terminar, con éxito o con error.
}
```

Reglas:

- Las validaciones **puramente locales** se hacen antes de encolar, para no ocupar la cola con peticiones inválidas.
- Toda comprobación que dependa del estado del grafo se hace (o se **repite**) **dentro** de la transacción, aunque se haya consultado antes fuera de la cola.
- Las escrituras de varios pasos (por ejemplo, reasignar un técnico) van en una única transacción.
- `executeWrite` puede reintentar ante errores transitorios; la cola permanece ocupada durante los reintentos (ver «Tiempos»).
- Un reintento puede repetir una transacción que en realidad ya se confirmó (la confirmación se perdió). Cada escritura debe definir qué ocurre en ese caso (ver «Reintentos tras un resultado ambiguo»).

### Reintentos tras un resultado ambiguo

Conviene distinguir dos niveles de idempotencia:

- **De las propiedades de negocio:** repetir la operación deja los datos que eligió el usuario (nombre, tipo, estado…) igual que tras la primera ejecución.
- **Del estado completo y de la respuesta:** repetir la operación deja el nodo exactamente igual, incluidas las propiedades que genera el servidor (como `updatedAt`), y devuelve la misma respuesta.

Comportamiento de las escrituras actuales de `Element` (`backend/src/services/element.service.js` y `backend/src/repositories/element.repository.js`):

| Operación | Mecanismo | Si el intento anterior se confirmó | Propiedades de negocio | Estado completo y respuesta |
|---|---|---|---|---|
| `POST /api/elements` (`createElement`) | El UUID se genera una vez, **fuera** de la función transaccional; todos los reintentos internos usan el mismo. `MERGE (e:Element {id: $id}) ON CREATE SET …`, sin `ON MATCH SET`. | El `MERGE` encuentra el nodo y lo devuelve sin modificarlo. | Idempotente | Idempotente: no duplica el nodo ni cambia sus fechas; responde **201** con el mismo elemento. |
| `PATCH /api/elements/:id` | `SET e += $changes, e.updatedAt = datetime()` con los mismos parámetros. | Vuelve a aplicar los mismos valores y genera **otro** `updatedAt`. | Idempotente | **No** idempotente: `updatedAt` cambia de nuevo; responde **200** con el valor nuevo. |
| `POST …/deactivate`, `POST …/reactivate` | Lectura del estado y transición protegida por el estado de origen. | La lectura encuentra el elemento ya en el estado de destino y la transición no se aplica otra vez. | Idempotente: el estado final es el pedido | **No** idempotente en la respuesta: responde **409** aunque la transición se aplicó. El cliente puede comprobar el estado real con `GET /api/elements/:id`. |

Escrituras de relaciones (`backend/src/services/relationship.service.js`; detalle en `api-relaciones.md`):

| Operación | Mecanismo | Si el intento anterior se confirmó | Estado final | Respuesta |
|---|---|---|---|---|
| `POST …/dependencies`, `POST …/connections` | Comprobación de duplicado y `MERGE` solo de la relación. | El reintento encuentra la relación. | Idempotente: una sola relación | **No** idempotente: responde **409** (duplicado) aunque la creación se aplicó. |
| `DELETE …/dependencies/:requiredId`, `DELETE …/connections/:otherId` | `MATCH … DELETE r` y conteo de eliminadas. | El reintento no encuentra la relación. | Idempotente: relación eliminada | **No** idempotente: responde **404** aunque la eliminación se aplicó. |

Escrituras de incidentes (`backend/src/services/incident.service.js`; detalle en `api-incidentes.md`):

| Operación | Mecanismo | Si el intento anterior se confirmó | Estado final | Respuesta |
|---|---|---|---|---|
| `POST /api/incidents` | UUID generado **fuera** de la función transaccional; `MERGE (i:Incident {id: $id}) ON CREATE SET …` y `MERGE` de `OCCURRED_ON`, sin `ON MATCH SET`. | Encuentra el incidente y su relación. | Idempotente | Idempotente: **201** con el mismo incidente. |
| `PATCH /api/incidents/:id` | `SET i += $changes, i.updatedAt = datetime()` protegido por estado. | Vuelve a aplicar los mismos valores. | Idempotente en los campos de negocio | **200** con otro `updatedAt`. |
| `POST …/start`, `…/resolve`, `…/close` | Lectura del estado y transición protegida por el estado de origen. | La lectura encuentra el estado de destino. | Idempotente | **409** aunque la transición se aplicó. |
| `PUT …/technician` | Lectura del técnico asignado y sustitución protegida. | El técnico ya está asignado. | Idempotente | **409** aunque la asignación se aplicó. |
| `DELETE …/technician` | Lectura y `DELETE r` protegido por estado. | Ya no hay técnico. | Idempotente | **404** aunque la desasignación se aplicó. |
| `DELETE /api/incidents/:id` | Lectura del estado y borrado explícito de sus relaciones y del nodo. | El incidente ya no existe. | Idempotente | **404** aunque la eliminación se aplicó. |

Escrituras de técnicos (`backend/src/services/technician.service.js`; detalle en `api-tecnicos.md`):

| Operación | Mecanismo | Si el intento anterior se confirmó | Estado final | Respuesta |
|---|---|---|---|---|
| `POST /api/technicians` | UUID generado **fuera** de la función transaccional; `MERGE (t:Technician {id: $id}) ON CREATE SET …`; la comprobación de email excluye el propio `id`. | Encuentra el técnico. | Idempotente | Idempotente: **201** con el mismo técnico. |
| `POST …/deactivate`, `POST …/reactivate` | Lectura de `active` y escritura protegida por el valor de origen. | La lectura encuentra el valor de destino. | Idempotente | **409** aunque la operación se aplicó. |

Las escrituras futuras deben documentar su comportamiento de la misma forma. Cuando un duplicado o una repetición sí causarían daño (por ejemplo, crear dos veces una entidad), deben ser idempotentes con un identificador generado fuera de la función transaccional y `MERGE … ON CREATE SET`.

## Limitaciones

- La cola es **local al proceso**: garantiza la serialización solo dentro de **una instancia** del backend. No es un mecanismo de coordinación distribuida ni un bloqueo global de Neo4j. Por eso la arquitectura operativa soportada es **una sola instancia** (ver `README.md` de esta carpeta, «Arquitectura operativa»). Con dos instancias se comprobó en AuraDB que una transición de incidente puede aplicarse dos veces y que un incidente puede quedar con dos `ASSIGNED_TO` (`api-incidentes.md`, «Concurrencia»). Soportar varias instancias exigiría coordinación distribuida, fuera del alcance de esta versión.
- No protege frente a escrituras hechas directamente en la base de datos, fuera del backend. Para eso están las auditorías (modelo v0.3, sección 9).
- El estado de la cola está en memoria: si el proceso se reinicia, las solicitudes en espera se pierden (sus clientes reciben un error de conexión).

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

Son dos tiempos distintos. El de espera solo cuenta **antes** de comenzar: una operación que lo agota se rechaza y **nunca** se ejecuta. Una operación que ya ha comenzado **no** se cancela por la cola; su duración la limita únicamente el *timeout* de la transacción.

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

## Uso desde un servicio (previsto, aún no conectado)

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
- `executeWrite` puede reintentar ante errores transitorios; la cola permanece ocupada durante los reintentos.

## Limitaciones

- La cola es **local al proceso**: garantiza la serialización solo dentro de **una instancia** del backend. Con varias instancias haría falta coordinación distribuida (fuera del alcance de la primera versión).
- No protege frente a escrituras hechas directamente en la base de datos, fuera del backend. Para eso están las auditorías (modelo v0.3, sección 9).
- El estado de la cola está en memoria: si el proceso se reinicia, las solicitudes en espera se pierden (sus clientes reciben un error de conexión).

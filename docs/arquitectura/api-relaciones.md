# API de relaciones entre elementos

## Objetivo

Administrar las dos relaciones entre elementos del modelo: `DEPENDS_ON` (dependencia funcional) y `CONNECTED_TO` (conectividad). Permite crear, eliminar y listar cada una. Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (4, 4.1, 4.2, 6.2 a 6.7, 6.9, 6.15, 7.4, 9.3 y 10).

Las relaciones **no tienen propiedades** (4). Ninguna operación crea, modifica ni elimina nodos ni propiedades de nodos.

**Estado de verificación:** la implementación se probó con dobles de Neo4j (pruebas unitarias y HTTP dentro del proceso) y, después, en una campaña de integración contra Neo4j AuraDB 5.27 con una sola instancia del backend, datos temporales y limpieza final. Ver «Verificación de integración en AuraDB» y «Limitaciones».

## Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/relationships.routes.js` | Traducir HTTP ↔ servicio. Montadas en `/api/elements` junto a las de elementos. |
| Servicio | `backend/src/services/relationship.service.js` | Validar, ordenar las comprobaciones, decidir 404/409, escribir mediante `runWrite`, leer mediante `withSession`. |
| Validación | `backend/src/validation/relationship.validation.js` | UUID, forma del cuerpo y autorrelaciones (funciones puras). |
| Repositorio | `backend/src/repositories/relationship.repository.js` | Cypher fijo y parametrizado (`RELATIONSHIP_QUERIES`) y lectura de resultados. |
| Escritura común | `backend/src/infrastructure/run-write.js` | Cola global → sesión → una transacción `executeWrite` (compartido con elementos). |

`app.js` construye el servicio con el driver compartido y la **misma** cola global que usa el servicio de elementos: todas las escrituras del backend se serializan juntas.

## Endpoints

| Método y ruta | Cuerpo | Éxito |
|---|---|---|
| `POST /api/elements/:id/dependencies` | `{ "requiredId": "<uuid>" }` | **201** `{ status, data: { dependentId, requiredId } }` |
| `DELETE /api/elements/:id/dependencies/:requiredId` | ninguno | **204** sin cuerpo |
| `GET /api/elements/:id/dependencies` | — | **200** `{ status, data: { elementId, dependsOn, dependents } }` |
| `POST /api/elements/:id/connections` | `{ "elementId": "<uuid>" }` | **201** `{ status, data: { elementId, connectedElementId } }` |
| `DELETE /api/elements/:id/connections/:otherId` | ninguno | **204** sin cuerpo |
| `GET /api/elements/:id/connections` | — | **200** `{ status, data: { elementId, connections } }` |

Los listados no se paginan. Los errores usan el formato común `{ "status": "error", "message": "..." }` (los de la cola añaden `code`).

## Direcciones y semántica

### `DEPENDS_ON`

`(dependiente)-[:DEPENDS_ON]->(requerido)` (4.1). En la ruta, `:id` es siempre el **dependiente**:

- `POST /api/elements/A/dependencies` con `{ "requiredId": "B" }` registra «A depende de B»: `(A)-[:DEPENDS_ON]->(B)`.
- `dependsOn` lista lo que el elemento **necesita** (relaciones salientes).
- `dependents` lista lo que **lo necesita** (relaciones entrantes): son los afectados si el elemento falla. El análisis de impacto recorre la relación en sentido inverso (CLAUDE.md, regla 2).

`A -> B` y `B -> A` son relaciones distintas: la segunda no es un duplicado de la primera, sino un ciclo (409).

### `CONNECTED_TO`

Conectividad, **no** dependencia funcional: no interviene en el análisis de impacto ni en la detección de ciclos (4.2, reglas 3 y 4).

- Conceptualmente no tiene dirección: «A conectado con B» equivale a «B conectado con A».
- Neo4j exige una dirección física. Se almacena **siempre del UUID menor al mayor** (comparando las cadenas en minúsculas): `(low)-[:CONNECTED_TO]->(high)`. El servicio calcula ese orden (`canonicalConnectionPair`) antes de escribir.
- Las lecturas, la comprobación de duplicados y la eliminación usan el patrón **sin dirección** `-[:CONNECTED_TO]-`, así que también encuentran una conexión que se hubiera almacenado en la dirección opuesta (por ejemplo, creada fuera del backend).
- La respuesta de creación usa la perspectiva de la petición (`elementId` = `:id`, `connectedElementId` = el del cuerpo), no la dirección almacenada.

## Validaciones locales (400)

Se hacen **antes** de la cola: una petición inválida no ocupa la cola ni abre sesión.

- `:id`, `:requiredId`, `:otherId`, `requiredId` y `elementId` deben ser UUID (8-4-4-4-12, hexadecimal). Se aceptan mayúsculas y se **normalizan a minúsculas** antes de consultar.
- El cuerpo de `POST` debe ser un objeto JSON con **exactamente** el campo indicado. Un campo ausente, vacío, `null`, no UUID o desconocido → 400, con todos los problemas en un mensaje: `Datos de la dependencia no válidos: campos no reconocidos: extra; requiredId es obligatorio.`
- **Autorrelación** (los dos UUID son iguales tras normalizarlos) → 400 (6.5): `Un elemento no puede depender de sí mismo.` / `Un elemento no puede conectarse consigo mismo.`
- `DELETE` no admite datos en el cuerpo: se acepta sin cuerpo o `{}`; un objeto con campos o un cuerpo no JSON con contenido → 400 (mismo contrato que `deactivate` y `reactivate`).
- JSON mal formado → 400; cuerpo mayor de 100 kB → 413 (middleware existente).

## Reglas de integridad y orden de las comprobaciones

### Crear `DEPENDS_ON`

En **una** transacción `executeWrite`, en este orden; el primer rechazo revierte la transacción y responde:

1. **Existencia** de ambos elementos (6.2) → **404** `Elemento no encontrado.` (dependiente) o `El elemento requerido no existe.`
2. **Estado activo** de ambos (6.6) → **409** `El elemento dependiente está inactivo…` / `El elemento requerido está inactivo…`. Un estado almacenado distinto de `active` e `inactive` también → 409.
3. **Duplicado** `A -> B` → **409** `La dependencia ya existe.`
4. **Ciclo** (6.3) → **409** `No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON).`
5. **Escritura**: `MATCH` de los dos nodos, `WHERE` ambos `active`, `MERGE` **solo de la relación**. Sin filas (el estado cambió entre la lectura y la escritura) → **409** `El estado de los elementos cambió durante la operación. Vuelve a intentarlo.`

### Crear `CONNECTED_TO`

1. Existencia → **404** (`Elemento no encontrado.` / `El elemento a conectar no existe.`).
2. Estado activo de ambos → **409**.
3. Duplicado **en cualquier dirección** → **409** `Los elementos ya están conectados.`
4. `MERGE (low)-[:CONNECTED_TO]->(high)` con la misma defensa de estado → sin filas, **409**.

No se comprueban ciclos: la conectividad puede formar anillos legítimamente.

### Eliminar (6.15)

- Ambos elementos deben existir → **404** como al crear.
- La relación debe existir → **404** `La dependencia no existe.` / `La conexión no existe.` Para `DEPENDS_ON` se busca la dirección exacta (`A -> B`; la inversa no cuenta). Para `CONNECTED_TO`, cualquier dirección: `DELETE …/A/connections/B` y `DELETE …/B/connections/A` son equivalentes.
- **Se permite con elementos inactivos**: la desactivación conserva las relaciones (6.6) y el usuario debe poder limpiarlas.
- Solo se elimina la relación (`DELETE r`), nunca un nodo.

## Prevención de ciclos

Consulta del modelo (6.3), sin modificaciones:

```cypher
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
RETURN EXISTS {
  MATCH (b)-[:DEPENDS_ON*1..]->(a)
} AS wouldCreateCycle
```

- La nueva relación `a -> b` cerraría un ciclo si ya existe una ruta `b -> … -> a` de cualquier longitud.
- **Sin límite de profundidad** y **sin filtro de estado**: una ruta que pase por elementos inactivos sigue contando, porque reaparecería al reactivarlos.
- La autorrelación (ciclo de longitud 1) se rechaza antes, en la validación local.
- Solo un resultado **exactamente** `false` permite escribir. `true` → 409 por ciclo; cualquier otro valor (`null`, ausencia de filas, otro tipo) → **409** `No fue posible verificar que la dependencia no genere un ciclo. No se ha creado.`
- La comprobación y la escritura van en la misma transacción y, a través de la cola, **no se solapan con otra escritura del mismo backend** (ver «Concurrencia»).

## Unicidad

- Neo4j no ofrece restricciones de unicidad sobre «un par de nodos con una relación de un tipo»: las restricciones de relación solo se aplican a propiedades, y estas relaciones no tienen.
- La unicidad se obtiene combinando: la comprobación explícita de duplicados (para responder 409), el `MERGE` de la relación (que no crea una segunda si la ve) y la cola global (que impide que dos creaciones del mismo backend se intercalen; 6.4).
- En `CONNECTED_TO`, la dirección canónica hace que `A con B` y `B con A` escriban exactamente el mismo patrón, y el duplicado se busca sin dirección.

## Consultas

Todas en `RELATIONSHIP_QUERIES` (repositorio): textos fijos, etiquetas (`:Element`) y tipos de relación explícitos, valores del usuario solo como parámetros. Las pruebas del repositorio comparan su texto.

| Consulta | Uso | Escribe |
|---|---|---|
| `GET_PAIR_STATE` | Existencia y estado de dos elementos (dos `OPTIONAL MATCH`; siempre una fila). | No |
| `DEPENDENCY_EXISTS` | `EXISTS { (a)-[:DEPENDS_ON]->(b) }` | No |
| `WOULD_CREATE_CYCLE` | Consulta del modelo (6.3). | No |
| `CREATE_DEPENDENCY` | `MATCH` + `WHERE` activos + `MERGE (a)-[:DEPENDS_ON]->(b)` | Sí |
| `DELETE_DEPENDENCY` | `MATCH (a)-[r:DEPENDS_ON]->(b) DELETE r RETURN count(r)` | Sí |
| `LIST_DEPENDENCIES` | Salientes y entrantes, `collect` de proyecciones ordenadas. | No |
| `CONNECTION_EXISTS` | `EXISTS { (a)-[:CONNECTED_TO]-(b) }` | No |
| `CREATE_CONNECTION` | `MATCH` + `WHERE` activos + `MERGE (low)-[:CONNECTED_TO]->(high)` | Sí |
| `DELETE_CONNECTION` | `MATCH (a)-[r:CONNECTED_TO]-(b) DELETE r RETURN count(r)` | Sí |
| `LIST_CONNECTIONS` | Vecinos sin dirección, ordenados. | No |

Los listados incluyen vecinos **inactivos** (con su `status`) y se ordenan por `toLower(name)` y después por `id`, para que el orden sea estable entre nombres iguales salvo mayúsculas. Un elemento sin relaciones devuelve listas vacías; uno inexistente, **404**. Los listados son lecturas (`executeRead`) y **no** pasan por la cola.

## Ejemplos

Crear una dependencia (el portal depende de la base de datos):

```http
POST /api/elements/11111111-1111-4111-8111-111111111111/dependencies
Content-Type: application/json

{ "requiredId": "22222222-2222-4222-8222-222222222222" }
```

```json
HTTP/1.1 201 Created
{
  "status": "ok",
  "data": {
    "dependentId": "11111111-1111-4111-8111-111111111111",
    "requiredId": "22222222-2222-4222-8222-222222222222"
  }
}
```

Intentar la dependencia inversa:

```json
HTTP/1.1 409 Conflict
{ "status": "error", "message": "No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON)." }
```

Listar las dependencias de la base de datos:

```http
GET /api/elements/22222222-2222-4222-8222-222222222222/dependencies
```

```json
{
  "status": "ok",
  "data": {
    "elementId": "22222222-2222-4222-8222-222222222222",
    "dependsOn": [
      { "name": "nas-01", "id": "33333333-3333-4333-8333-333333333333", "kind": "storage", "status": "active" }
    ],
    "dependents": [
      { "name": "Portal Web", "id": "11111111-1111-4111-8111-111111111111", "kind": "application", "status": "active" },
      { "name": "Switch principal", "id": "44444444-4444-4444-8444-444444444444", "kind": "switch", "status": "inactive" }
    ]
  }
}
```

Cada vecino tiene exactamente `name`, `id`, `kind` y `status`. Los ejemplos muestran las claves en el orden observado en AuraDB (`name`, `id`, `kind`, `status`), que es el que devuelve Neo4j para la proyección de mapa; en JSON el orden de las claves no tiene significado y los clientes no deben depender de él.

Conectar dos elementos (cualquier orden) y listar:

```http
POST /api/elements/44444444-4444-4444-8444-444444444444/connections
Content-Type: application/json

{ "elementId": "33333333-3333-4333-8333-333333333333" }
```

```json
HTTP/1.1 201 Created
{
  "status": "ok",
  "data": {
    "elementId": "44444444-4444-4444-8444-444444444444",
    "connectedElementId": "33333333-3333-4333-8333-333333333333"
  }
}
```

Se almacena `(3333…)-[:CONNECTED_TO]->(4444…)`. Repetir la petición con los UUID intercambiados → **409** `Los elementos ya están conectados.`

```http
GET /api/elements/33333333-3333-4333-8333-333333333333/connections
```

```json
{
  "status": "ok",
  "data": {
    "elementId": "33333333-3333-4333-8333-333333333333",
    "connections": [
      { "name": "Switch principal", "id": "44444444-4444-4444-8444-444444444444", "kind": "switch", "status": "active" }
    ]
  }
}
```

Eliminar:

```http
DELETE /api/elements/33333333-3333-4333-8333-333333333333/connections/44444444-4444-4444-8444-444444444444
```

```http
HTTP/1.1 204 No Content
```

(Los UUID de los ejemplos son ilustrativos.)

## Códigos HTTP

| Código | Cuándo |
|---|---|
| 200 | Listado. |
| 201 | Relación creada. |
| 204 | Relación eliminada (sin cuerpo). |
| 400 | UUID no válido, cuerpo incorrecto, campo desconocido o ausente, autorrelación, JSON mal formado, datos en el cuerpo de `DELETE`. |
| 404 | Elemento inexistente; relación inexistente al eliminar; método o ruta no definidos. |
| 409 | Elemento inactivo al crear, duplicado, ciclo, ciclo no verificable, estado cambiado durante la operación. |
| 413 | Cuerpo mayor de 100 kB. |
| 503 | Cola de escritura llena (`WRITE_QUEUE_FULL`) o espera agotada (`WRITE_QUEUE_TIMEOUT`). |
| 500 | Cualquier otro fallo (por ejemplo, de Neo4j): mensaje genérico `Error interno del servidor.`, sin detalles del driver. El registro solo incluye el nombre y el código del error. |

## Concurrencia

- Todas las escrituras de relaciones usan `runWrite` (`backend/src/infrastructure/run-write.js`): turno en la cola global (concurrencia 1) → sesión → una transacción `executeWrite` con `timeout` de 30 s → cierre de sesión y liberación de la cola, con éxito o con error.
- La cola es la misma que usan las escrituras de elementos. Dentro de **una instancia** del backend, dos operaciones nunca se intercalan. Así se evitan los casos del modelo (6.9):
  - `A -> B` y `B -> A` en paralelo: la segunda ve la primera y responde 409 por ciclo.
  - `A con B` y `B con A` en paralelo: la segunda ve la conexión y responde 409.
  - Una desactivación de A en paralelo con «crear A -> B»: o la dependencia se crea antes (y la desactivación la conserva) o se rechaza por elemento inactivo.

  Las pruebas unitarias verifican los dos primeros casos (y una cadena de tres dependencias que cerraría un ciclo) con dobles de la cola y del grafo (`backend/test/services/relationship.service.test.js`). Una prueba de control muestra que, **sin** la cola, las comprobaciones previas no bastan y se forma el ciclo. Los dos primeros casos se comprobaron también con peticiones HTTP simultáneas contra AuraDB y una sola instancia del backend (ver «Verificación de integración en AuraDB»). El tercer caso se deduce de que ambas escrituras comparten la cola; no tiene prueba propia.
- La condición `WHERE … status = 'active'` de la escritura es solo una defensa adicional; no sustituye a la cola.
- **La cola no coordina** varios procesos, varias instancias del backend ni escrituras hechas directamente en la base (consola de Neo4j, scripts). En esos casos podrían crearse ciclos o conexiones duplicadas; para detectarlos están las auditorías del modelo (9.3, A1 a A5). No se añaden bloqueos artificiales (por ejemplo, escribir propiedades en los nodos para forzar bloqueos): primera versión, **una sola instancia** (10).

### Reintentos tras un resultado ambiguo

`executeWrite` puede repetir una transacción cuya confirmación se perdió:

| Operación | Si el intento anterior se confirmó | Estado final | Respuesta |
|---|---|---|---|
| Crear `DEPENDS_ON` / `CONNECTED_TO` | El reintento encuentra la relación ya creada. | Correcto: una sola relación. | **409** (duplicado) aunque la creación se aplicó. |
| Eliminar `DEPENDS_ON` / `CONNECTED_TO` | El reintento no encuentra la relación. | Correcto: eliminada. | **404** aunque la eliminación se aplicó. |

En ambos casos el grafo queda como el usuario pidió. El cliente puede comprobar el estado real con el `GET` correspondiente. Estas respuestas se simulan en las pruebas (`replayWrite`); no se observaron contra Neo4j, porque no se puede provocar de forma controlada la pérdida de una confirmación.

## Verificación de integración en AuraDB

Campaña ejecutada contra Neo4j AuraDB 5.27 (instancia de desarrollo) con **una sola instancia** del backend, mediante la API HTTP, con cinco elementos temporales y comprobación directa del grafo después de cada escritura. Las pruebas de 500, 503 y reintentos ambiguos no se forzaron en la integración; están cubiertas por las pruebas unitarias.

### `DEPENDS_ON`

- Creación (201), eliminación (204 sin cuerpo; una segunda eliminación, 404) y listados (`dependsOn` y `dependents`), con la dirección física dependiente → requerido comprobada en Neo4j.
- Rechazos: duplicado (409), autorrelación (400), elemento inexistente como dependiente o como requerido (404).
- Ciclos: directo (`B -> A` con `A -> B` existente) e indirecto a través de un grafo en diamante (`A -> B -> D`, `A -> C -> D`; se pide `D -> A`), ambos 409. La consulta de ciclos coincidió con la alcanzabilidad calculada de forma independiente en los 20 pares ordenados del grafo de prueba.
- Ciclo a través de un elemento **inactivo**: con `C` desactivado y `A -> C -> D` como único camino, `D -> A` respondió 409. Con `C` inactivo, crear `C -> E` respondió 409 y `C` siguió apareciendo en los listados con `status: inactive`.
- Eliminación con elemento inactivo: 204; el elemento conservó su estado.
- Concurrencia real: cinco rondas de `A -> E` y `E -> A` enviadas simultáneamente; cada ronda produjo exactamente un **201** y un **409** (ciclo), una sola relación física y ningún ciclo. El ganador no dependió del orden de envío.

### `CONNECTED_TO`

- Creación (201) y eliminación (204), incluida la eliminación con la ruta inversa (`DELETE …/E/connections/A` para una conexión creada desde `A`); la repetición respondió 404.
- Dirección física canónica: todas las conexiones quedaron almacenadas del UUID menor al mayor, también cuando la petición llegó en el orden contrario, y sin propiedades.
- Duplicado en orden inverso: 409, sin segunda relación física.
- Listados bidireccionales: cada extremo lista al otro, sea cual sea la dirección almacenada.
- Ordenamiento confirmado en AuraDB: los listados de ambos tipos coincidieron con un orden `toLower(name)`, `id` calculado de forma independiente, incluido el desempate por `id` entre elementos cuyos nombres solo difieren en mayúsculas. `collect()` conservó el orden de `ORDER BY`.
- Con un elemento inactivo: crear una conexión nueva respondió 409; la conexión existente siguió listándose y se pudo eliminar (204).
- Concurrencia real: cinco rondas de `B con C` y `C con B` enviadas simultáneamente; cada ronda produjo exactamente un **201** y un **409** (duplicado) y una sola relación física canónica.

### Consultas y rendimiento

- Las diez consultas de `RELATIONSHIP_QUERIES` fueron aceptadas por AuraDB 5.27 (`EXPLAIN`), sin advertencias del planificador. Todas localizan los nodos con el índice único de `Element(id)`.
- `PROFILE` de la consulta de ciclos y de dos alternativas experimentales con la misma semántica, sobre el grafo de prueba en diamante:

| Consulta | Sin ciclo | Con ciclo |
|---|---:|---:|
| `EXISTS` del modelo v0.3 | 13 DB hits | 8 DB hits |
| `shortestPath` experimental | 8 DB hits | 9 DB hits |
| `SHORTEST 1` experimental | 8 DB hits | 9 DB hits |

Las tres consultas dieron el mismo resultado en los 20 pares ordenados del grafo de prueba. El tiempo en el servidor fue de 1 a 2 ms en todos los casos. Las diferencias no justifican sustituir la consulta aprobada en el modelo v0.3, que sigue siendo la implementación oficial. Es una medición sobre un **grafo pequeño de prueba** (cinco elementos), no un *benchmark* de producción.

### Limpieza

Al terminar se eliminaron, en una transacción verificada, exactamente los cinco elementos temporales y sus relaciones. La base regresó a su línea base: 0 `Element`, 0 `Incident`, 0 `Technician`, 0 nodos y 0 relaciones.

## Limitaciones

- **Alcance de la verificación real.** La integración con AuraDB se hizo con una sola instancia del backend y un grafo pequeño. No se probó concurrencia entre varias instancias ni el comportamiento con volúmenes de producción.
- **Coste de la detección de ciclos.** `*1..` sin límite puede crecer de forma combinatoria en grafos con muchos caminos alternativos («diamantes»; modelo 7.4). Se ejecuta con la cola ocupada; si superara el `timeout` de 30 s, la transacción fallaría (**500**) y no se crearía la relación. Los `PROFILE` de la integración (8 a 13 DB hits) se midieron sobre un grafo de cinco elementos y no permiten extrapolar el coste a grafos grandes.
- **Estimaciones del planificador.** En el grafo de prueba, las estimaciones de filas del planificador fueron inferiores a las reales: la búsqueda por índice se estimó en 0,04 filas y devolvió 1, tanto en el caso sin ciclo como en el caso con ciclo, y la expansión de longitud variable se estimó en 0 filas y devolvió 1 en el caso con ciclo. Con tan pocos datos, las estadísticas del planificador no son representativas.
- **Orden de `collect`.** Los listados se apoyan en que `collect()` conserve el orden de las filas tras `ORDER BY`. Se confirmó en AuraDB 5.27 durante la integración; un cambio de versión de Neo4j debería volver a comprobarlo.
- **Orden de texto.** `toLower(name)` y `id` comparan por punto de código Unicode, no con reglas de idioma.
- **Una sola instancia.** Ver «Concurrencia».
- **Sin paginación** en los listados: adecuado para el número de vecinos previsto por elemento.
- **Conexiones en dirección no canónica** creadas fuera del backend se leen, se detectan como duplicadas y se pueden eliminar, pero el backend no las corrige.
- **Relaciones duplicadas creadas fuera del backend** (dos `DEPENDS_ON` iguales, o `CONNECTED_TO` en ambas direcciones entre el mismo par): los listados mostrarían el vecino repetido y `DELETE` las eliminaría todas a la vez (responde 204). El backend nunca las crea; las auditorías A2 y A3 del modelo (9.3) las detectan, y A4, las conexiones en dirección no canónica.

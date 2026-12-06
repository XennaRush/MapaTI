# API de análisis de impacto

## Objetivo

Responder a la pregunta: **si falla un elemento de la infraestructura, ¿qué otros elementos activos podrían verse afectados, directa o indirectamente?**

Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (4.1, 6.3, 6.6, 7, 8, 9.3 A1/A8 y 10). El modelo es la autoridad del diseño; esta API implementa sus consultas sin cambiarlo.

**Estado de verificación:** probado con dobles de Neo4j y **validado contra AuraDB** (`MapaTI-Development`, Neo4j 5.27-aura) el 2026-12-06, con una sola instancia del backend y datos temporales eliminados al terminar. Los 13 casos del algoritmo y las tres variantes de truncamiento dieron el resultado del modelo. Ver «Validación en AuraDB» y «Rendimiento y planes».

## Alcance

Incluido:

- `GET /api/elements/:id/impact`: análisis a partir del UUID de un `Element` (el elemento que falla, **F**).
- Recorrido de `DEPENDS_ON` hasta 10 niveles, solo por elementos activos (7.3, 7.4).
- Clasificación `direct` / `indirect` y distancia mínima por elemento (7.2).
- Detección exacta de truncamiento (7.5).

Fuera de alcance:

- Frontend.
- Auditorías del grafo (9): el análisis no comprueba ciclos ni datos fuera del modelo.
- Análisis a partir de un `Incident`: el endpoint trabaja con el `id` del `Element`. Para un incidente, se usa el `elementId` que devuelve la API de incidentes (`OCCURRED_ON`).
- Paginación, filtros, profundidad configurable, dependencias críticas o degradables (10.8).

## Endpoint

| Método y ruta | Cuerpo | Parámetros de consulta | Éxito |
|---|---|---|---|
| `GET /api/elements/:id/impact` | ninguno | ninguno | **200** `{ status, data, warnings }` |

Es una **lectura**: no usa la cola global de escritura ni modifica nodos o relaciones.

## Contrato de respuesta

`warnings` está **siempre** presente en las respuestas 200 (`[]` si no hay advertencias).

| Campo de `data` | Tipo | Significado |
|---|---|---|
| `elementId` | string | UUID de F, en minúsculas. |
| `analyzed` | boolean | `true` si el análisis se ejecutó; `false` si F está inactivo. |
| `affected` | array | Elementos afectados (vacío si no se ejecutó). |
| `depthLimit` | number | Siempre `10` (7.4). |
| `truncated` | boolean o `null` | `false`: resultado completo. `true`: resultado **parcial**. `null`: no se evaluó (F inactivo). |

Cada afectado expone **solo** `id`, `name`, `kind`, `depth` (entero de 1 a 10) e `impactType` (`direct` si `depth = 1`; `indirect` si 2 a 10). Ningún dato personal: el análisis no lee técnicos ni incidentes.

**Orden determinista:** `depth` ascendente, después `name` y, como desempate, `id` (orden de cadenas de Cypher, por código de carácter). `name` no es único (6.1): el cliente debe identificar los elementos por `id`.

### A. Resultado completo (200)

```json
{
  "status": "ok",
  "data": {
    "elementId": "<uuid de NAS-01>",
    "analyzed": true,
    "affected": [
      { "id": "<uuid>", "name": "BD Clientes", "kind": "database", "depth": 1, "impactType": "direct" },
      { "id": "<uuid>", "name": "Portal Web", "kind": "application", "depth": 2, "impactType": "indirect" }
    ],
    "depthLimit": 10,
    "truncated": false
  },
  "warnings": []
}
```

Un elemento activo **sin dependientes** devuelve `affected: []` y `truncated: false`: es un resultado válido, no un error.

### B. Resultado truncado (200)

Misma estructura, con `truncated: true` y la advertencia:

```json
{ "code": "IMPACT_TRUNCATED", "message": "El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado." }
```

El resultado nunca se presenta como completo cuando `truncated` es `true`.

### C. Elemento inactivo (200)

```json
{
  "status": "ok",
  "data": { "elementId": "<uuid>", "analyzed": false, "affected": [], "depthLimit": 10, "truncated": null },
  "warnings": [
    { "code": "ELEMENT_INACTIVE", "message": "No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente." }
  ]
}
```

No es un 404 (el recurso existe) ni un resultado vacío válido (no se analizó). Solo se ejecuta la comprobación previa.

## Casos de error y advertencias

| Código | Cuándo | Cuerpo |
|---|---|---|
| 200 + `ELEMENT_INACTIVE` | F tiene `status = 'inactive'`. | Caso C. |
| 200 + `IMPACT_TRUNCATED` | Existe un dependiente activo con distancia mínima mayor que 10. | Caso B. |
| 400 | UUID no válido (`El identificador del elemento no es un UUID válido.`); cualquier parámetro de consulta; cuerpo JSON distinto de `{}` o cuerpo no JSON. Se rechaza **sin abrir sesión**. | `{ status: 'error', message }` |
| 404 | F no existe: `Elemento no encontrado.` | `{ status: 'error', message }` |
| 404 | Otro método (`POST`, `PUT`, `PATCH`, `DELETE`) sobre `/impact`: `Recurso no encontrado.` | `{ status: 'error', message }` |
| 500 | Error de Neo4j o resultado con forma inesperada: `Error interno del servidor.` | Sin detalles del driver. Solo se registra el nombre y el código del error. |

Resultados con forma inesperada que se tratan como error interno (`ImpactResultError`), nunca como datos válidos:

- `status` de F distinto de `active` e `inactive` (dato fuera del modelo, auditoría A8).
- `depth` que no es un entero seguro entre 1 y 10, o un Integer de Neo4j fuera del rango seguro.
- `impactType` incoherente con `depth`, o fila sin `id`.
- Un mismo `id` repetido en los afectados.
- Detección de truncamiento sin fila o con un valor no booleano: un truncamiento desconocido **no** se convierte en `false`.

## Dirección del recorrido

`DEPENDS_ON` se almacena del dependiente al requerido (4.1):

```
(Portal Web) -[:DEPENDS_ON]-> (BD Clientes) -[:DEPENDS_ON]-> (NAS-01)  ← falla
     ▲ indirecto (2)               ▲ directo (1)
```

Los afectados por F son los nodos desde los que existe una ruta de `DEPENDS_ON` que **llega** a F. Las consultas expresan las rutas hacia F (`(dependent)-[:DEPENDS_ON*1..10]->(failed)`); desde F, equivale a recorrer las dependencias en sentido inverso (7.1, CLAUDE.md regla 2). La dirección almacenada no se cambia.

## Algoritmo

En una única transacción de lectura:

1. **Comprobación previa** (7.6): estado de F. Sin fila → 404. `inactive` → caso C, sin más consultas.
2. **Consulta principal** (8.1): rutas activas de 1 a 10 saltos hasta F; por dependiente, la distancia mínima.
3. **Detección de truncamiento** (7.5).

### Profundidad y clasificación

| `depth` | `impactType` |
|---|---|
| 1 | `direct` |
| 2 a 10 | `indirect` |
| mayor que 10 | no se enumera; activa `truncated` |

Si un elemento alcanza F por varias rutas activas, aparece **una sola vez** con la distancia **mínima** (`min(length(path))`).

### Elementos activos e inactivos

- **Todos** los nodos de cada ruta, F y el dependiente incluidos, deben tener `status = 'active'` (7.3).
- Un elemento inactivo **corta** la ruta: `A → X → F` con X inactivo no cuenta. A solo aparece si alcanza F por otra ruta íntegramente activa, con la longitud de esa ruta.
- Si F está inactivo, el análisis no se ejecuta (caso C).

### Qué no participa (7.7)

- `CONNECTED_TO`, `OCCURRED_ON` y `ASSIGNED_TO` no se recorren.
- Los elementos **requeridos** por F no son afectados.
- Ni el estado, la severidad o el técnico de ningún incidente modifican el cálculo.

El resultado es un **impacto potencial** según las dependencias registradas (7.8): no afirma que los elementos estén fallando, y una dependencia no registrada no aparece.

## Detección de truncamiento

Definiciones (7.5): una **ruta activa** tiene todos sus nodos activos; `d(X)` es la longitud de la ruta activa más corta de X a F. La consulta principal devuelve exactamente los X con `1 ≤ d(X) ≤ 10`.

**Criterio:** el análisis está truncado **si y solo si existe un elemento X con `d(X) = 11` exactamente**:

1. existe una ruta de X a F de exactamente 11 relaciones;
2. todos sus nodos están activos;
3. no existe ninguna ruta activa de 1 a 10 relaciones de X a F.

**No basta cualquier ruta de 11 saltos.** Ejemplo (falso positivo evitado):

```
X ─► A10 ─► ... ─► A1 ─► F    (11 saltos)
X ─► B ─► F                   (2 saltos)
```

`d(X) = 2`: X aparece con `depth: 2` y, si no hay otros dependientes omitidos, `truncated` es `false`.

**Distancias de 12 o más.** Si algún Y tiene `d(Y) > 11`, en una de sus rutas activas más cortas el nodo situado a 11 saltos de F tiene distancia mínima exactamente 11 (todo tramo final de una ruta más corta es también una ruta más corta, y sus nodos son activos). Por eso `existe d(Y) > 10 ⇔ existe d(X) = 11`, y buscar `d = 11` basta.

Se usa la consulta propuesta en el modelo, sin la variante `$withinLimitIds` (ver «Rendimiento y planes»).

## Ejemplos

Grafo:

```
Portal Web ─► BD Clientes ─► NAS-01 ◄─ Switch viejo (inactivo)
API Pedidos ─► Portal Web
```

| F | Resultado |
|---|---|
| NAS-01 | BD Clientes (1, direct), Portal Web (2, indirect), API Pedidos (3, indirect). Switch viejo no aparece (inactivo). `truncated: false`. |
| API Pedidos | `affected: []`, `truncated: false` (nadie depende de ella). |
| BD Clientes | Portal Web (1), API Pedidos (2). NAS-01 **no** aparece: lo requiere BD Clientes. |
| Switch viejo | Caso C (`analyzed: false`, `ELEMENT_INACTIVE`). |

Una cadena de 11 elementos `C11 → … → C1 → F` da 10 afectados (C1 a C10) y `truncated: true` con `IMPACT_TRUNCATED`.

## Consultas Cypher

Textos fijos en `backend/src/repositories/impact.repository.js` (`IMPACT_QUERIES`); el único parámetro es `$elementId`. Ninguna escribe.

**Comprobación previa (7.6):**

```cypher
MATCH (e:Element {id: $elementId})
RETURN e.status AS status
```

**Consulta principal (8.1).** Igual que el modelo, con `id` añadido como desempate final del orden:

```cypher
MATCH path =
  (dependent:Element)-[:DEPENDS_ON*1..10]->
  (failed:Element {id: $elementId})
WHERE all(n IN nodes(path) WHERE n.status = 'active')
WITH dependent, min(length(path)) AS depth
RETURN
  dependent.id AS id,
  dependent.name AS name,
  dependent.kind AS kind,
  depth AS depth,
  CASE WHEN depth = 1 THEN 'direct' ELSE 'indirect' END AS impactType
ORDER BY depth, name, id
```

**Detección de truncamiento (7.5),** sin cambios respecto al modelo:

```cypher
MATCH (failed:Element {id: $elementId})
RETURN EXISTS {
  MATCH path = (candidate:Element)-[:DEPENDS_ON*11]->(failed)
  WHERE all(n IN nodes(path) WHERE n.status = 'active')
    AND NOT EXISTS {
      MATCH shorter = (candidate)-[:DEPENDS_ON*1..10]->(failed)
      WHERE all(m IN nodes(shorter) WHERE m.status = 'active')
    }
} AS truncated
```

## Consistencia de lectura

Las tres consultas se ejecutan en la **misma sesión** y en **una sola** transacción `executeRead` (8), y la sesión se cierra siempre (`withSession`). No pasan por la cola global, ni por `runWrite`, ni usan `executeWrite`; no introducen bloqueos.

Alcance de esa garantía: Neo4j ejecuta las transacciones con aislamiento **read committed**. Una sola transacción de lectura **no** es una instantánea: si una escritura se confirma entre dos consultas, la siguiente puede verla. En la práctica, un cambio de estado o de dependencias confirmado durante el análisis puede hacer que la consulta principal y la de truncamiento reflejen estados ligeramente distintos. Con la cola global y una sola instancia, el riesgo es una escritura concurrente de la propia aplicación; volver a ejecutar el análisis da el resultado actualizado. En la campaña de AuraDB cada análisis se ejecutó con el grafo estable, sin escrituras concurrentes; los resultados de las tres consultas fueron coherentes en esas condiciones, lo que no demuestra nada sobre lecturas concurrentes con escrituras. Por esta razón tampoco se adopta todavía la variante `$withinLimitIds` de 7.5, cuya equivalencia el modelo condiciona a que ambas consultas vean el mismo estado del grafo.

## Arquitectura de capas

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Rutas | `backend/src/routes/impact.routes.js` | `GET /:id/impact`, montada bajo `/api/elements` en `app.js`. Solo traduce HTTP ↔ servicio. Aplica `rejectNonJsonBody`. |
| Servicio | `backend/src/services/impact.service.js` | Validar antes de abrir sesión, ejecutar las tres consultas en una transacción de lectura, interpretar el resultado, construir `data` y `warnings`, 404. Sin Cypher. Recibe solo `openSession`: no tiene acceso a la cola de escritura. |
| Validación | `backend/src/validation/impact.validation.js` | UUID (reutiliza `validateElementId`, normaliza a minúsculas), sin parámetros de consulta, cuerpo vacío (`validateEmptyBody`). |
| Repositorio | `backend/src/repositories/impact.repository.js` | Las tres consultas, conversión de Integer de Neo4j y comprobación de la forma de cada fila (`ImpactResultError`). |

Los módulos de Elements, Relationships e Incidents no cambian; `app.js` solo crea el servicio y monta el router.

## Pruebas

Automatizadas (node:test, sin Neo4j): 103 pruebas de Impact Analysis; la suite completa del backend pasa **754/754**.

| Archivo | Qué cubre |
|---|---|
| `test/validation/impact.validation.test.js` | UUID válido, mayúsculas, inválidos y ausente; parámetros de consulta; cuerpo; orden de validación. |
| `test/repositories/impact.repository.test.js` | Texto exacto de las tres consultas frente al modelo; solo `$elementId`; sin interpolación; solo lectura; solo `DEPENDS_ON` y hacia F; límites `*1..10` y `*11`; conversión de Integer; profundidades no válidas; truncamiento no booleano. |
| `test/services/impact.service.test.js` | Casos de 7.6; casos 1 a 13 (ver abajo) y variantes; orden; advertencias; errores; una sesión y una transacción `executeRead`; sesión cerrada; sin cola. |
| `test/routes/impact.routes.test.js` | 200 completo, vacío, inactivo y truncado con el contrato exacto; 400; 404; 500 sin detalles; otros métodos; convivencia con las rutas de Element. |

**Límite de los dobles.** El doble de Neo4j **no interpreta Cypher**. Las pruebas de servicio y de rutas usan `test/helpers/fake-impact-graph.js`, una implementación de referencia en JavaScript de la semántica del modelo (búsqueda en anchura desde F por las aristas invertidas, solo por elementos activos). Estas pruebas demuestran cómo el servicio interpreta y presenta los resultados, y fijan de antemano el resultado esperado de cada caso. **No** demuestran que las consultas Cypher calculen lo mismo en Neo4j. El doble no reproduce el comportamiento de Cypher con ciclos.

### Validación en AuraDB

Campaña del 2026-12-06 contra `MapaTI-Development` (Neo4j 5.27-aura), con **una sola instancia** del backend. Todos los datos se crearon por la API con nombres de campaña (121 elementos, 3 incidentes, 1 técnico, 114 relaciones) y se eliminaron al terminar, sin `DETACH DELETE` y solo a partir del manifiesto: la base volvió a 0 nodos y 0 relaciones. No se ejecutó DDL.

Resultado: **123 PASS, 1 FAIL**, con los 13 casos del algoritmo y las tres variantes de truncamiento verificados. El FAIL es un **fallo de instrumentación** del script de la campaña, no del producto: la expresión regular que comprobaba el índice en la salida de `EXPLAIN` había perdido las barras invertidas. Se corrigió verificando de nuevo **la misma salida de `EXPLAIN` guardada** (sin volver a consultar la base), y la comprobación pasa. El FAIL original se conserva en el registro de la campaña. Suite automatizada antes y después de la campaña: **754/754**.

Cada análisis se comprobó de tres formas:

- contra el resultado esperado del caso (ids, `depth`, `impactType`, `truncated`, `warnings` y contrato exacto);
- contra la semántica de referencia (`fake-impact-graph.js`) aplicada a los elementos y `DEPENDS_ON` **leídos de Neo4j** (28 de 28 coinciden en ids, orden y `truncated`);
- con la huella completa del grafo (nodos, propiedades y relaciones) antes y después: **igual en los 29 análisis**, es decir, ninguna escritura.

| # | Caso | Resultado en AuraDB |
|---|---|---|
| 1 | `A → F` | A `depth 1` `direct`; `truncated: false`. |
| 2 | `B → A → F` | A 1, B 2 `indirect`. |
| 3 | X por 2 y por 3 saltos | X una sola vez con `depth 2`. Neo4j confirma rutas activas de 2 y 3. |
| 4 | `X → I → F`, I desactivado | Antes: I 1, X 2. Después: `affected: []`. |
| 5 | Además `X → A → F` | Tras desactivar I: A 1, X 2. |
| 6 | Cadena de 10 | 10 afectados, el último con `depth 10`; `truncated: false`. |
| 7 | Cadena de 11 | 10 afectados; el de 11 no aparece; `truncated: true` e `IMPACT_TRUNCATED`. |
| 8 | Cadena de 12 | 10 afectados; `truncated: true`. Neo4j confirma d = 11 y d = 12 para los omitidos. |
| 9 | X con rutas activas de 11 y 2 (comprobadas en Neo4j) | X `depth 2`; `truncated: false`. **Sin falso positivo.** |
| A | La ruta de 2 pasa por un inactivo | Única ruta activa de X: 11. X omitido; `truncated: true`. |
| B | Cadena de 11, nodo a 11 desactivado | Antes `true`; después `false`. |
| C | Cadena de 12 y atajos añadidos | Sin atajos: `true`. Atajo para el nodo a 12 (d = 4): sigue `true` (d = 11 del otro). Atajo también para el nodo a 11 (d = 3): `false`, pese a que siguen existiendo rutas de 11 y 12. |
| 10 | F desactivado | 200, `analyzed: false`, `truncated: null`, `ELEMENT_INACTIVE`. |
| 11 | Dos `CONNECTED_TO` en F, sin `DEPENDS_ON` | `affected: []`. |
| 12 | `F → R` y `P → F` | Solo P. Desde R aparecen F (1) y P (2). |
| 13 | Incidentes en F y sus dependientes, técnico asignado, luego start, resolve, close y cambio de severidad | `data` idéntica antes de crear incidentes, con ellos y tras los cambios. |

Contrato HTTP en AuraDB: activo sin afectados (200, `[]`), UUID en mayúsculas (normalizado), inexistente (404 `Elemento no encontrado.`), UUID inválido, parámetro de consulta y cuerpo (400, sin escribir), otros métodos (404). Orden: con nombres repetidos y mayúsculas/minúsculas, por `depth`, `name` por código de carácter e `id`. `depth` llega como número entero en JSON.

**Error inesperado (500).** No se puede provocar un error de Neo4j en el servidor de la campaña sin cambiar código. Se comprobó en proceso con el router, el servicio y el middleware reales y el driver real apuntando a una base inexistente: 500 `Error interno del servidor.`, sin URI, códigos de Neo4j ni trazas en la respuesta; el registro solo contiene el nombre y el código del error.

**Sesiones (en proceso, driver real con contadores).** Elemento activo: 1 sesión, 1 `executeRead`, 0 `executeWrite`, las tres consultas en orden y sesión cerrada. Elemento inactivo: solo la comprobación de estado. Inexistente y error de Neo4j: sesión cerrada.

No verificado: un fallo de red o un error transitorio **en mitad** del análisis (`executeRead` reintenta los errores transitorios; no se provocó).

## Rendimiento y planes

`EXPLAIN` y `PROFILE` ejecutados en AuraDB el 2026-12-06 sobre los datos de la campaña. Las tres consultas son aceptadas (runtime PIPELINED) y localizan F con `NodeUniqueIndexSeek` sobre `:Element(id)`, el índice de `element_id_unique`.

**Consulta principal.** El planificador la ejecuta con `VarLengthExpand(Pruning,BFS,All)` desde F: `(failed)<-[:DEPENDS_ON*..10]-(dependent)`, con el filtro `all(n IN nodes(p) WHERE n.status = 'active')` **dentro** de la expansión. Neo4j reconoce el patrón `min(length(path))` por dependiente y hace una búsqueda en anchura con poda en lugar de enumerar todas las rutas. Esto reduce el riesgo combinatorio de 10.2 para esta consulta, pero solo se ha observado en este grafo pequeño.

**Truncamiento.** `VarLengthExpand(All)` de exactamente 11 saltos desde F con el filtro de activos, `Limit 1` (se detiene en el primer candidato válido) y, por candidato, `Anti` + `VarLengthExpand(Into)` de 1 a 10 saltos con su propio filtro. Es la estructura de 7.5. Esta consulta sí enumera rutas de 11 saltos: es la más sensible a grafos densos.

| Ejecución (`PROFILE`) | DB hits | Filas | Tiempo |
|---|---|---|---|
| Comprobación de estado | 3 | 1 | 18 ms |
| Principal: varias rutas (caso 3) | 50 | 4 | 21 ms |
| Principal: cadena de 10 | 114 | 10 | 2 ms |
| Principal: rutas de 2 y 11 (caso 9) | 136 | 12 | 2 ms |
| Principal: cadena de 12 con atajos | 137 | 12 | 3 ms |
| Truncamiento: cadena de 11 (`true`) | 92 | 1 | 30 ms |
| Truncamiento: cadena de 12 (`true`) | 92 | 1 | 1 ms |
| Truncamiento: cadena de 10, sin candidatos (`false`) | 45 | 1 | 2 ms |
| Truncamiento: candidato con ruta corta (caso 9, `false`) | 107 | 1 | 2 ms |
| Truncamiento: cadena de 12 con atajos (`false`) | 76 | 1 | 1 ms |
| Truncamiento: ruta corta inactiva (variante A, `true`) | 98 | 1 | 2 ms |

`PROFILE` de **11 ejecuciones**, entre **3 y 137 DB hits**, sin escrituras ni expansiones excesivas. Son mediciones puntuales sobre un grafo de unos 120 elementos con cadenas y pocas rutas alternativas: **no** son una garantía de rendimiento. Pendiente: medir con grafos densos (muchos «diamantes»), donde la consulta de truncamiento puede crecer de forma combinatoria.

**Optimización `$withinLimitIds` (7.5):** no implementada. Antes de introducirla hay que demostrar su equivalencia con aislamiento read committed (ver «Consistencia de lectura») y medir la mejora.

## Limitaciones

- **10 niveles:** los dependientes más lejanos no se enumeran; su existencia se informa con `truncated` (10.1).
- **Coste combinatorio** en grafos densos (10.2): medido solo en un grafo pequeño; la consulta de truncamiento es la más expuesta.
- **Ciclos:** el modelo los prohíbe (6.3) y el backend los impide al crear dependencias, pero el análisis no los comprueba. Con un ciclo introducido fuera del backend, F podría aparecer como su propio dependiente; la auditoría A1 lo detecta.
- **Lectura read committed:** sin instantánea entre las tres consultas (ver «Consistencia de lectura»).
- **Impacto de sí o no:** no distingue dependencias críticas de degradables (10.8).
- **Orden de `name`** por código de carácter (orden de Cypher), no alfabético según idioma: las mayúsculas van antes que las minúsculas.

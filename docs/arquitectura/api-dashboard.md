# API del panel operativo (`GET /api/dashboard/summary`)

## Objetivo

Ofrecer en una sola petición las métricas del panel operativo (Operational Dashboard V1): estado del inventario de elementos, de los incidentes y de los técnicos, los incidentes más recientes y la carga de los técnicos. Es **solo lectura**: no escribe en Neo4j, no usa la cola global de escritura ni `runWrite`.

No cambia el modelo de datos (v0.3): usa los nodos `Element`, `Incident` y `Technician` y las relaciones `OCCURRED_ON` y `ASSIGNED_TO`. No usa `DEPENDS_ON` ni `CONNECTED_TO`.

## Endpoint

```
GET /api/dashboard/summary
```

- Sin parámetros de consulta: cualquier parámetro → `400` («Parámetros de consulta no válidos: parámetros no reconocidos: …»), sin consultar Neo4j.
- Sin cuerpo: un cuerpo no JSON o un JSON con propiedades → `400`; `{}` equivale a sin cuerpo (como el resto de la API).
- Solo `GET`: otros métodos y otras rutas bajo `/api/dashboard` → `404` («Recurso no encontrado.»).
- No cambia CORS. Desde Authentication Foundation V1 exige sesión, como el resto de `/api` (`api-autenticacion.md`).

## Contrato de respuesta (200)

```json
{
  "status": "ok",
  "data": {
    "generatedAt": "2026-12-07T10:00:00.000Z",
    "elements": {
      "total": 20, "active": 18, "inactive": 2,
      "byKind": [{ "kind": "server", "total": 6 }, { "kind": "router", "total": 0 }, "… (los 11 tipos)"]
    },
    "incidents": {
      "total": 14, "active": 9, "unassignedActive": 3,
      "byStatus": { "open": 6, "in_progress": 3, "resolved": 3, "closed": 2 },
      "bySeverity": { "low": 3, "medium": 4, "high": 4, "critical": 3 },
      "recent": [
        {
          "id": "…", "title": "Caída del almacenamiento principal",
          "status": "in_progress", "severity": "critical",
          "reportedAt": "2026-12-07T09:45:00.000000000Z",
          "element": { "id": "…", "name": "NAS-01" },
          "technician": { "id": "…", "name": "Ana Pérez" }
        }
      ]
    },
    "technicians": {
      "total": 5, "active": 4, "inactive": 1, "withActiveIncidents": 3,
      "workload": [{ "id": "…", "name": "Ana Pérez", "active": true, "activeIncidents": 3 }]
    }
  }
}
```

Grafo vacío: todas las cifras a `0`, `byKind`/`byStatus`/`bySeverity` con todas sus claves a `0`, `recent` y `workload` vacíos. No es un error.

## Definición de las métricas

| Métrica | Definición |
|---|---|
| `generatedAt` | Instante en que el backend construyó el resumen (ISO 8601, UTC, reloj del proceso Node.js). |
| `elements.total` | Nodos `Element`. |
| `elements.active` / `inactive` | `Element` con `status` `active` / `inactive`. |
| `elements.byKind` | Array con **todos** los tipos de `ELEMENT_KINDS`, en el orden del catálogo, con su total (incluidos los inactivos). |
| `incidents.total` | Nodos `Incident`, en cualquier estado. |
| `incidents.byStatus` | Objeto con las cuatro claves de `INCIDENT_STATUSES`. |
| `incidents.bySeverity` | Objeto con las cuatro claves de `INCIDENT_SEVERITIES` (todos los estados). |
| `incidents.active` | Incidentes `open` + `in_progress` (`ACTIVE_STATUSES` de `incident.service.js`, los mismos que admiten edición y asignación). |
| `incidents.unassignedActive` | Incidentes activos sin ninguna relación `(Incident)-[:ASSIGNED_TO]->(Technician)`. |
| `incidents.recent` | Los 5 incidentes con `reportedAt` más reciente; a igual fecha, `id` ascendente. Solo `id`, `title`, `status`, `severity`, `reportedAt`, `element {id, name}` y `technician {id, name}` (`null` si no hay). |
| `technicians.total` / `active` / `inactive` | Nodos `Technician`; `active` es `true` / `false`. |
| `technicians.withActiveIncidents` | Técnicos (activos **o inactivos**) con al menos un incidente activo asignado. Desactivar un técnico no elimina sus asignaciones (`api-tecnicos.md`), así que también cuentan. |
| `technicians.workload` | Hasta 5 técnicos con incidentes activos asignados, ordenados por `activeIncidents` descendente, después nombre sin distinguir mayúsculas, nombre original e `id`. Incluye inactivos (`active: false`). Solo `id`, `name`, `active` y `activeIncidents`. |

Valores fuera de los catálogos (solo posibles por escrituras externas a la API): cuentan en el `total` correspondiente, pero en ninguna clave de `byKind`, `byStatus`, `bySeverity`, ni en `active`/`inactive`. Por eso la suma de las claves puede ser menor que el total.

## Datos personales

La respuesta **no** contiene `email` ni `specialty` de los técnicos, ni `description`, `updatedAt` o `resolvedAt` de los incidentes. Las consultas no leen esas propiedades (lo comprueba una prueba del repositorio) y las proyecciones de elemento y técnico son `{ .id, .name }`. El frontend vuelve a filtrar la respuesta y descarta cualquier propiedad fuera del contrato.

## Consultas Cypher (`backend/src/repositories/dashboard.repository.js`)

Cinco consultas, todas de lectura y cada una con un único `MATCH` principal (sin productos cartesianos):

| Consulta | Recorrido |
|---|---|
| `ELEMENT_COUNTS` | `MATCH (e:Element)` agrupado por `kind` y `status`. |
| `INCIDENT_COUNTS` | `MATCH (i:Incident)` agrupado por `status` y `severity`, con `count(CASE WHEN NOT EXISTS { (i)-[:ASSIGNED_TO]->(:Technician) } THEN 1 END)`. |
| `RECENT_INCIDENTS` | `MATCH (i:Incident)`, `ORDER BY i.reportedAt DESC, i.id ASC`, `LIMIT 5` **antes** de leer `OCCURRED_ON` y `ASSIGNED_TO` mediante comprensiones de patrón. |
| `TECHNICIAN_COUNTS` | `MATCH (t:Technician)` agrupado por `active`, con `EXISTS { MATCH (i:Incident)-[:ASSIGNED_TO]->(t) WHERE i.status IN $activeStatuses }`. |
| `TECHNICIAN_WORKLOAD` | `MATCH (i:Incident)-[:ASSIGNED_TO]->(t:Technician) WHERE i.status IN $activeStatuses`, `count(DISTINCT i)`, orden determinista y `LIMIT 5`. |

- Las relaciones se cuentan con `EXISTS` (sí/no por nodo) o `count(DISTINCT i)`: una relación repetida (fuera del modelo) no duplica cifras.
- Los estados activos llegan como parámetro (`$activeStatuses`); el límite (5) es una constante del código, no una entrada del usuario.
- Sin N+1: el número de consultas es fijo (5) sea cual sea el tamaño del grafo.
- No se añaden índices: las consultas recorren todas las etiquetas (agregados globales); con los volúmenes del proyecto no se justifica un índice nuevo (ver «Rendimiento»).

## Consistencia de lectura

Las cinco consultas se ejecutan en la **misma sesión** y en **una sola** transacción `executeRead`; la sesión se cierra siempre (`withSession`). Igual que en el análisis de impacto (`api-impacto.md`, «Consistencia de lectura»), Neo4j usa aislamiento **read committed**: la transacción **no es una fotografía atómica**. Si una escritura se confirma entre dos consultas, la siguiente puede verla; por ejemplo, `incidents.active` y `technicians.workload` pueden reflejar estados ligeramente distintos durante una asignación concurrente. El resumen se corrige en la siguiente lectura (botón «Actualizar» o invalidación tras una escritura).

## Arquitectura de capas

- `routes/dashboard.routes.js`: `GET /summary` con `rejectNonJsonBody`; responde `{ status: 'ok', data }`.
- `services/dashboard.service.js`: valida (sin parámetros, sin cuerpo), abre la sesión, ejecuta las cinco consultas y construye el resumen con los catálogos (`buildSummary`). Recibe `openSession`, el repositorio y un reloj (`now`) inyectables.
- `repositories/dashboard.repository.js`: texto de las consultas y conversión de filas (`Integer` → número, `DateTime` → ISO).
- Montado en `app.js` como `app.use('/api/dashboard', …)`, sin cola de escritura.

## Errores

| Caso | Respuesta |
|---|---|
| Parámetros de consulta o cuerpo | `400 { status: 'error', message }` |
| Método o ruta distintos | `404 { status: 'error', message: 'Recurso no encontrado.' }` |
| Fallo de Neo4j u otro error interno | `500 { status: 'error', message: 'Error interno del servidor.' }`, sin detalles internos (el detalle solo va al log del servidor) |

## Pruebas

- `test/repositories/dashboard.repository.test.js`: consultas de solo lectura, un `MATCH` principal, sin `email`/`specialty`/`description`, orden y `LIMIT 5`, `count(DISTINCT)`, `EXISTS`, parámetros; conversión de filas.
- `test/services/dashboard.service.test.js`: grafo vacío, conteos, catálogos completos, activos sin técnico, recientes (límite, orden, desempate, campos), técnicos (inactivo con asignación), carga (orden, límite, desempate por nombre e id, relación repetida contada una vez), sin datos personales, valores fuera del catálogo, una sola `executeRead` y ninguna escritura, validación sin abrir sesión, error propagado con sesión cerrada.
- `test/routes/dashboard.routes.test.js`: contrato 200, grafo vacío, sin emails, 400 por parámetros y cuerpo, 404 de otros métodos y rutas, 500 genérico.
- Grafo en memoria `test/helpers/fake-dashboard-graph.js`: responde con la semántica documentada; **no** interpreta Cypher.

### Validación en AuraDB (2026-12-07, solo lectura)

Campaña sin ninguna escritura (sesiones `READ`, `executeRead`), sobre la instancia MapaTI-Development (host comprobado contra el identificador de instancia confirmado), Neo4j `5.27-aura`:

- Estado del grafo: 0 nodos y 0 relaciones (el estado que dejó la limpieza de la campaña de técnicos). No se creó ningún dato.
- `EXPLAIN` de las cinco consultas: aceptadas por Neo4j 5.27, tipo de consulta `r` (lectura), **sin** `CartesianProduct`. Operadores: `NodeByLabelScan` + `EagerAggregation` (conteos), `Top` (recientes y carga), `DirectedRelationshipTypeScan` (carga).
- Endpoint real (`GET /api/dashboard/summary` con el backend apuntando a AuraDB): `200`, estructura completa, todas las cifras a `0`, `byKind` con 11 tipos, `recent` y `workload` vacíos, sin `@` en la respuesta. Con `?limit=1`: `400`.
- Comparación con consultas independientes (`COUNT { … }`) de lectura: totales, activos, inactivos, activos sin técnico y técnicos con incidentes activos **coinciden** (todos 0).

**No verificado contra AuraDB** (no hay datos y la campaña prohibía escribir): las cifras distintas de cero, el orden y el límite de `recent` y `workload`, el desempate, la exclusión de relaciones repetidas y la proyección `{ .id, .name }` sobre nodos reales. Esos comportamientos están cubiertos solo por las pruebas con el grafo en memoria y por la revisión de las consultas.

## Rendimiento

Cada petición recorre todos los nodos de las tres etiquetas (agregados globales) y, para la carga, todas las relaciones `ASSIGNED_TO`. Coste lineal en el tamaño del grafo, con un número fijo de consultas. Para el volumen previsto del proyecto no se justifica caché en el backend ni índices nuevos. El frontend no hace sondeo periódico del resumen (ver `frontend.md`).

## Limitaciones

- No es una fotografía atómica (ver «Consistencia de lectura»).
- Sin filtros, rangos de fechas ni históricos: siempre el estado actual completo.
- `reportedAt` y `generatedAt` vienen de relojes distintos (Neo4j y Node.js).
- Los técnicos no tienen fechas en el modelo v0.3: no hay métricas temporales de técnicos.
- Validación en AuraDB limitada a un grafo vacío (ver arriba).

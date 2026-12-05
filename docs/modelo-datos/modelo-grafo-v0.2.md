# Modelo de grafo de MapaTI, versión 0.2

| Campo | Valor |
|---|---|
| Documento | Modelo de grafo de MapaTI |
| Archivo | `docs/modelo-datos/modelo-grafo-v0.2.md` |
| Versión | 0.2 (cierra la revisión de la v0.1) |
| Versión anterior | 0.1 (`modelo-grafo-v0.1.md`, reemplazado por este archivo) |
| Base de datos | Neo4j AuraDB Free (Neo4j 5.x) |
| Lenguaje de consulta | Cypher |
| Estado | Diseño. Todavía no se ha implementado nada en la base de datos. |

---

## Registro de cambios

### v0.2 (respecto a v0.1)

| # | Área | Cambio | Sección |
|---|---|---|---|
| 1 | Fechas | `createdAt`, `updatedAt`, `reportedAt` y `resolvedAt` pasan de String ISO 8601 al tipo nativo `DateTime`. | 3.4 |
| 2 | Campos obligatorios | Se definen los campos obligatorios y opcionales de cada nodo. `Technician.email` es opcional, se valida y no puede repetirse. | 3.1–3.3 |
| 3 | `Element.status` | Se define como estado **administrativo**, no operativo. Los problemas operativos se representan con incidentes. | 3.1 |
| 4 | Incidentes | Transiciones de estado fijas sin retrocesos. `reportedAt` lo genera el servidor; `resolvedAt` se fija al pasar a `resolved`. | 3.2, 6.10 |
| 5 | `CONNECTED_TO` | Se almacena del UUID menor al mayor (orden lexicográfico) y se lee sin dirección. | 4.2 |
| 6 | Cardinalidad | `OCCURRED_ON`: exactamente 1 e inmutable. `ASSIGNED_TO`: 0 o 1, reasignable solo a técnicos activos. | 4.3–4.5 |
| 7 | Elementos inactivos | No se crean nuevas `DEPENDS_ON` ni `CONNECTED_TO` con elementos inactivos. Sí se permiten incidentes históricos sobre ellos. Las relaciones existentes se conservan. | 6.6 |
| 8 | Técnicos inactivos | No admiten asignaciones nuevas. Las existentes se conservan. | 6.11 |
| 9 | Concurrencia | Cola de escritura serializada para `DEPENDS_ON`, válida dentro de una sola instancia del backend. | 6.9 |
| 10 | Restricciones | Se separa lo que garantiza Neo4j de lo que valida el backend. | 6.0 |
| 11 | Análisis de impacto | Límite de 10 niveles, solo rutas íntegramente activas, **detección explícita de truncamiento** y tratamiento diferenciado de elementos inexistentes, inactivos o sin dependientes. | 7, 8 |
| 12 | Archivo | `modelo-grafo-v0.1.md` se renombra a `modelo-grafo-v0.2.md`. | — |

### v0.1

Versión inicial: nodos, relaciones, reglas de integridad y consulta de impacto sin límite de profundidad.

---

## 1. Introducción

MapaTI representa una infraestructura tecnológica como un grafo. En él se registran los componentes (servidores, equipos de red, aplicaciones, servicios, etc.), las dependencias funcionales y las conexiones entre ellos, los incidentes que les afectan y los técnicos asignados a esos incidentes.

Este documento define el modelo de datos: los nodos, las relaciones, las reglas de integridad y la estrategia de análisis de impacto. Su propósito es acordar el modelo **antes** de implementar operaciones de escritura o lectura sobre Neo4j.

Alcance:

- 3 tipos de nodo: `Element`, `Incident` y `Technician`.
- 4 tipos de relación: `DEPENDS_ON`, `CONNECTED_TO`, `OCCURRED_ON` y `ASSIGNED_TO`.
- Ningún otro nodo ni relación forma parte del modelo.

---

## 2. Justificación del modelo de grafos

La pregunta central del sistema es: *"si falla este componente, ¿qué otros elementos pueden verse afectados?"*. Es una pregunta sobre **rutas de longitud variable** en una red de dependencias.

| Aspecto | Modelo relacional | Modelo de grafos (Neo4j) |
|---|---|---|
| Representación de dependencias | Tabla intermedia con claves foráneas | Relación directa entre nodos (`DEPENDS_ON`) |
| Dependencias indirectas (N niveles) | Consultas recursivas (`WITH RECURSIVE`) o varios `JOIN` | Patrón de longitud variable (`-[:DEPENDS_ON*1..10]->`) |
| Coste de recorrer una relación | Búsqueda en un índice por cada salto | Se sigue directamente el enlace del nodo a sus relaciones vecinas |
| Evolución del esquema | Requiere migraciones de tablas | Se añaden propiedades o relaciones sin rediseñar tablas |
| Legibilidad del modelo | Tablas y claves | Coincide con el diagrama conceptual de la infraestructura |

Por eso el modelo de grafos es adecuado para MapaTI: las relaciones son el dato principal, no un complemento de las entidades.

---

## 3. Definición de nodos

### Convenciones generales

- **Identificador:** todos los nodos tienen la propiedad `id`, de tipo String con formato UUID **en minúsculas**, generada por el backend. El `id` interno de Neo4j (`elementId()`) **no** se usa como identificador de negocio, porque Neo4j puede reutilizarlo cuando se elimina un nodo. Las minúsculas importan porque la comparación de cadenas en Cypher distingue mayúsculas, lo que afecta a la ordenación de `CONNECTED_TO` (4.2).
- **Fechas:** se almacenan con el tipo temporal nativo `DateTime` de Neo4j, en UTC (3.4).
- **Valores enumerados:** se almacenan en minúsculas y en inglés, exactamente como se listan en este documento (por ejemplo, `in_progress`). Cuando el texto los menciona en mayúsculas (`OPEN → IN_PROGRESS`), se refiere a los mismos valores. La validación la realiza el backend.
- **Campos opcionales:** un campo opcional sin valor **no se almacena**; ni `null` ni cadena vacía. El backend descarta las cadenas vacías o compuestas solo de espacios en los campos opcionales.
- **Campos obligatorios:** el backend rechaza cualquier escritura que omita un campo obligatorio o lo envíe vacío.

### 3.1 `Element`

Representa cualquier componente de la infraestructura tecnológica.

| Propiedad | Tipo | Obligatorio | Descripción |
|---|---|:-:|---|
| `id` | String (UUID) | ✔ | Identificador único del elemento. |
| `name` | String | ✔ | Nombre descriptivo (por ejemplo, `SRV-WEB-01`). |
| `kind` | String (enumerado) | ✔ | Tipo de componente. |
| `status` | String (enumerado) | ✔ | Estado **administrativo** del elemento. |
| `description` | String | — | Descripción libre. |
| `location` | String | — | Ubicación física o lógica (sala, rack, nube, etc.). |
| `createdAt` | DateTime | ✔ | Fecha y hora de creación (UTC), generada por el servidor. |
| `updatedAt` | DateTime | ✔ | Fecha y hora de la última modificación (UTC), generada por el servidor. Al crear el elemento coincide con `createdAt`. |

**Valores permitidos para `kind`:**

| Valor | Significado |
|---|---|
| `server` | Servidor físico o virtual |
| `router` | Enrutador |
| `switch` | Conmutador de red |
| `computer` | Equipo de usuario |
| `database` | Base de datos |
| `application` | Aplicación |
| `service` | Servicio (por ejemplo, DNS, DHCP o autenticación) |
| `firewall` | Cortafuegos |
| `access_point` | Punto de acceso inalámbrico |
| `storage` | Almacenamiento (NAS, SAN, etc.) |
| `other` | Cualquier otro componente |

**Valores de `status` (estado administrativo):**

| Valor | Significado |
|---|---|
| `active` | El elemento forma parte de la infraestructura vigente. |
| `inactive` | El elemento fue dado de baja administrativamente: retirado, sustituido o fuera de inventario (ver 6.6). |

> **`status` no indica disponibilidad operativa.** Un elemento `active` puede estar fallando. Los problemas operativos se representan con nodos `Incident` vinculados mediante `OCCURRED_ON`. Un incidente nunca cambia el `status` de un elemento.

### 3.2 `Incident`

Representa un **problema operativo** (falla, degradación o interrupción) ocurrido en un elemento.

| Propiedad | Tipo | Obligatorio | Descripción |
|---|---|:-:|---|
| `id` | String (UUID) | ✔ | Identificador único del incidente. |
| `title` | String | ✔ | Título breve. |
| `description` | String | — | Descripción detallada. |
| `severity` | String (enumerado) | ✔ | Gravedad del incidente. |
| `status` | String (enumerado) | ✔ | Estado del ciclo de vida. Al crear el incidente es siempre `open`. |
| `reportedAt` | DateTime | ✔ | Fecha y hora del reporte (UTC). **La genera el servidor** al crear el incidente; el cliente no la envía. |
| `resolvedAt` | DateTime | Condicional | Fecha y hora de resolución (UTC). No existe en `open` ni en `in_progress`. La fija el servidor al pasar a `resolved` y **se conserva** al pasar a `closed`. |

**Valores de `severity`:** `low`, `medium`, `high`, `critical`.

**Valores de `status`:**

| Valor | Significado |
|---|---|
| `open` | Reportado, sin atención iniciada. |
| `in_progress` | En atención. |
| `resolved` | Solucionado, pendiente de cierre. |
| `closed` | Cerrado definitivamente. |

Las transiciones permitidas se definen en 6.10.

### 3.3 `Technician`

Representa a la persona responsable de atender incidentes.

| Propiedad | Tipo | Obligatorio | Descripción |
|---|---|:-:|---|
| `id` | String (UUID) | ✔ | Identificador único del técnico. |
| `name` | String | ✔ | Nombre completo. |
| `specialty` | String | — | Área de especialidad (por ejemplo, redes o bases de datos). |
| `email` | String | — | Correo electrónico de contacto. Si se informa, debe tener un formato válido y **no puede repetirse** entre técnicos (6.1). |
| `active` | Boolean | ✔ | Indica si el técnico puede recibir nuevas asignaciones (6.11). |

**Normalización de `email`:** antes de validar y almacenar, el backend elimina los espacios iniciales y finales y convierte el correo a **minúsculas**. Así la regla de no repetición no depende de las mayúsculas, ya que las restricciones de unicidad de Neo4j distinguen mayúsculas.

### 3.4 Uso de tipos temporales nativos

Las cuatro propiedades de fecha usan el tipo `DateTime` de Neo4j (fecha, hora y zona horaria) en lugar de cadenas de texto.

**Ventajas frente a String:**

| Ventaja | Detalle |
|---|---|
| Comparación y ordenación correctas | Se comparan instantes reales, no texto. Dos valores con distinta zona horaria se ordenan correctamente, algo que la comparación de cadenas no garantiza. |
| Validación implícita | Neo4j rechaza fechas inválidas (por ejemplo, `2026-02-30`), mientras que una cadena admite cualquier texto. |
| Cálculos de duración | `duration.between(i.reportedAt, i.resolvedAt)` obtiene directamente el tiempo de resolución de un incidente. |
| Funciones temporales | Se pueden truncar fechas (`datetime.truncate('day', ...)`), extraer componentes (`.year`, `.month`) y sumar duraciones, útiles para informes. |
| Filtros por rango indexables | Las consultas del tipo `WHERE i.reportedAt >= $desde` pueden usar índices de rango sobre propiedades temporales. |

**Convenciones de uso:**

- **Generación en el servidor:** todas las fechas de este modelo (`createdAt`, `updatedAt`, `reportedAt` y `resolvedAt`) se asignan en la propia consulta con `datetime()`. Esa función devuelve el instante actual en la zona horaria por defecto de la base de datos, que en AuraDB es UTC salvo que se configure otra. El cliente nunca envía estas fechas.
- **Fechas recibidas como filtro** (por ejemplo, en búsquedas por rango): el backend las valida y las envía como parámetro, ya sea de tipo `neo4j.types.DateTime` o como cadena ISO 8601 convertida con `datetime($valor)`. Nunca se concatenan en el texto de la consulta.
- **Serialización hacia el frontend:** el driver de JavaScript devuelve las fechas como objetos `neo4j.types.DateTime`, no como `Date` de JavaScript. El backend debe convertirlas a cadena ISO 8601 (`.toString()`) antes de enviarlas en JSON.

---

## 4. Definición de relaciones

En esta versión ninguna relación tiene propiedades propias.

| Relación | Origen | Destino | Dirección | Cardinalidad | Significado |
|---|---|---|---|---|---|
| `DEPENDS_ON` | `Element` | `Element` | Dirigida | N:M | Dependencia funcional |
| `CONNECTED_TO` | `Element` | `Element` | Conceptualmente no dirigida | N:M (una por pareja) | Conectividad física o lógica |
| `OCCURRED_ON` | `Incident` | `Element` | Dirigida | Cada incidente: **exactamente 1** elemento, inmutable | El incidente ocurrió en ese elemento |
| `ASSIGNED_TO` | `Incident` | `Technician` | Dirigida | Cada incidente: **0 o 1** técnico | El incidente está asignado a ese técnico |

### 4.1 `DEPENDS_ON`: `(:Element)-[:DEPENDS_ON]->(:Element)`

Representa una **dependencia funcional**: el elemento de origen necesita al elemento de destino para funcionar.

**Regla de dirección (obligatoria):** la relación siempre va **desde el elemento dependiente hacia el elemento requerido**.

```
(Aplicación Web)-[:DEPENDS_ON]->(Base de Datos)
```

Se lee: *"la Aplicación Web depende de la Base de Datos"*. Si falla la Base de Datos, la Aplicación Web puede verse afectada. A la inversa no: si falla la Aplicación Web, la Base de Datos no se ve afectada.

Las nuevas relaciones `DEPENDS_ON` solo se crean entre dos elementos **activos** (6.6), a través de la cola de escritura serializada (6.9).

### 4.2 `CONNECTED_TO`: `(:Element)-[:CONNECTED_TO]-(:Element)`

Representa **conectividad física o lógica** entre dos elementos: un cable, un enlace de red, una VPN, etc.

- **No** representa dependencia funcional.
- **No** se usa en el análisis de impacto.
- Conceptualmente **no es dirigida**: "A está conectado a B" equivale a "B está conectado a A".
- Cada pareja de elementos tiene **como máximo una** relación `CONNECTED_TO`.
- Las nuevas relaciones `CONNECTED_TO` solo se crean entre dos elementos **activos** (6.6).

**Dirección de almacenamiento.** Neo4j exige que toda relación almacenada tenga dirección. Para que cada pareja tenga una única representación posible:

1. Se ordenan los dos UUID **lexicográficamente**.
2. La relación se crea **desde el UUID menor hacia el UUID mayor**.

```cypher
// Escritura: el backend ordena los identificadores antes de enviar los parámetros
// ($lowId < $highId), o la consulta los ordena por sí misma:
WITH CASE WHEN $idA < $idB THEN [$idA, $idB] ELSE [$idB, $idA] END AS pair
MATCH (low:Element {id: pair[0]})
MATCH (high:Element {id: pair[1]})
WHERE low.status = 'active' AND high.status = 'active'
MERGE (low)-[:CONNECTED_TO]->(high)
```

Con una dirección fija, `MERGE` sobre la relación dirigida basta para evitar duplicados, siempre que todas las escrituras pasen por el backend.

**Lectura.** Las consultas usan siempre el patrón **sin dirección**:

```cypher
MATCH (a:Element {id: $elementId})-[:CONNECTED_TO]-(neighbor:Element)
RETURN neighbor
```

> La dirección de almacenamiento es solo un detalle técnico para tener una representación única. **No** indica sentido del tráfico, jerarquía ni dirección física de la conexión, y ninguna funcionalidad debe interpretarla.

### 4.3 `OCCURRED_ON`: `(:Incident)-[:OCCURRED_ON]->(:Element)`

Indica en qué elemento ocurrió el incidente. El elemento vinculado es el **punto de partida** del análisis de impacto.

- **Cardinalidad:** cada `Incident` tiene **exactamente una** relación `OCCURRED_ON`. Un elemento puede tener cualquier número de incidentes.
- **Inmutabilidad:** una vez creado el incidente, su `OCCURRED_ON` **no puede modificarse ni eliminarse**. Si se registró sobre el elemento equivocado, se gestiona como un error administrativo (ver decisiones pendientes).
- **Elementos inactivos:** se permite registrar incidentes sobre elementos `inactive`, para registro histórico (6.6).

### 4.4 `ASSIGNED_TO`: `(:Incident)-[:ASSIGNED_TO]->(:Technician)`

Indica qué técnico es responsable de atender el incidente.

- **Cardinalidad:** cada `Incident` tiene **cero o una** relación `ASSIGNED_TO`. Puede existir sin técnico asignado. Un técnico puede tener cualquier número de incidentes.
- **Reasignación:** un incidente puede reasignarse a otro técnico **activo**. La asignación anterior se sustituye; nunca coexisten dos.
- **Técnicos inactivos:** no reciben asignaciones nuevas, pero conservan las existentes (6.11).

### 4.5 Validación de cardinalidades

Neo4j **no ofrece restricciones nativas de cardinalidad** sobre relaciones. Las reglas anteriores las valida el **backend**:

| Regla | Cómo la aplica el backend |
|---|---|
| `OCCURRED_ON` = 1 | El incidente y su `OCCURRED_ON` se crean en **una sola transacción**, tras comprobar que el elemento existe. Si el elemento no existe, no se crea el incidente. No existe ninguna operación que modifique o elimine esa relación. |
| `ASSIGNED_TO` ≤ 1 | Asignar o reasignar elimina la `ASSIGNED_TO` existente y crea la nueva **en la misma transacción**, tras comprobar que el nuevo técnico existe y está activo. Desasignar solo elimina la relación. |

```cypher
// Asignación o reasignación (ilustrativa; no se ejecuta en esta etapa)
MATCH (i:Incident {id: $incidentId})
MATCH (t:Technician {id: $technicianId})
WHERE t.active = true
OPTIONAL MATCH (i)-[old:ASSIGNED_TO]->(:Technician)
DELETE old
MERGE (i)-[:ASSIGNED_TO]->(t)
```

Como estas reglas dependen del backend, se recomienda una consulta de auditoría para detectar incumplimientos producidos fuera de la aplicación:

```cypher
// Incidentes con un número de elementos distinto de 1, o con más de un técnico
MATCH (i:Incident)
WITH i,
     COUNT { (i)-[:OCCURRED_ON]->(:Element) } AS elements,
     COUNT { (i)-[:ASSIGNED_TO]->(:Technician) } AS technicians
WHERE elements <> 1 OR technicians > 1
RETURN i.id AS id, elements, technicians
```

---

## 5. Representación visual del modelo

### 5.1 Esquema del modelo

```mermaid
graph LR
    I[Incident] -- "OCCURRED_ON (1, inmutable)" --> E[Element]
    I -- "ASSIGNED_TO (0..1)" --> T[Technician]
    E -- DEPENDS_ON --> E
    E -. "CONNECTED_TO (no dirigida)" .- E
```

Representación en texto:

```
                OCCURRED_ON (exactamente 1, inmutable)
   (Incident) ─────────────────────────────► (Element) ──┐
       │                                       ▲  │  ▲   │ DEPENDS_ON
       │ ASSIGNED_TO (0..1)                    │  │  └───┘ (dependiente → requerido)
       ▼                                       │  │
  (Technician)                                 └──┘
                                           CONNECTED_TO
                          (no dirigida; se almacena del UUID menor al mayor)
```

### 5.2 Ejemplo de instancia

```mermaid
graph BT
    APP[Portal Web<br/>application · active] -- DEPENDS_ON --> SRV[SRV-WEB-01<br/>server · active]
    APP -- DEPENDS_ON --> DB[BD Clientes<br/>database · active]
    DB -- DEPENDS_ON --> STO[NAS-01<br/>storage · active]
    OLD[Reportes Legacy<br/>application · inactive] -- DEPENDS_ON --> DB
    SRV -. CONNECTED_TO .- SW[SW-CORE<br/>switch · active]
    INC[Incident: Falla de disco<br/>critical · open] -- OCCURRED_ON --> STO
    INC -- ASSIGNED_TO --> TEC[Technician · active]
```

Si se registra una falla en `NAS-01`, el análisis de impacto obtiene:

- `BD Clientes`: impacto **directo** (profundidad 1).
- `Portal Web`: impacto **indirecto** (profundidad 2).
- **No aparecen:**
  - `Reportes Legacy`, porque está `inactive` y no forma parte de la infraestructura vigente.
  - `SRV-WEB-01`, porque no depende de `NAS-01`.
  - `SW-CORE`, porque solo está conectado (`CONNECTED_TO`), no es dependiente.
- Resultado **completo** (`truncated = false`), porque ninguna ruta activa supera los 10 niveles.

> Este ejemplo es solo ilustrativo y no debe cargarse en la base de datos.

---

## 6. Reglas de integridad

### 6.0 Responsabilidad de cada regla

Neo4j solo impone de forma nativa una parte de las reglas. Las demás las debe validar el backend antes de cada escritura.

| Regla | Garantizada por Neo4j | Validada por el backend | Notas |
|---|:-:|:-:|---|
| `id` único en `Element`, `Incident` y `Technician` | ✔ | ✔ (genera el UUID) | Restricción de unicidad de propiedad de nodo, disponible en todas las ediciones de Neo4j 5. |
| `Technician.email` no repetido (si existe) | ✔ | ✔ (normaliza y valida el formato) | Restricción de unicidad: los nodos sin `email` no la incumplen, lo que encaja con un campo opcional. |
| Formato válido de `email` | ✘ | ✔ | — |
| Existencia de los campos obligatorios | Por confirmar | ✔ | Las restricciones de existencia de propiedad son propias de Enterprise Edition. No se asume su disponibilidad en AuraDB Free. |
| Tipo de dato de cada propiedad | Por confirmar | ✔ | Las restricciones de tipo de propiedad (Neo4j 5.9+) también son de Enterprise Edition. No se asumen en AuraDB Free. |
| Valores enumerados (`kind`, `status`, `severity`) | ✘ | ✔ | Neo4j no tiene restricciones de dominio o enumeración. |
| Transiciones de `Incident.status` | ✘ | ✔ | 6.10. |
| Nodos existentes antes de relacionarlos | ✘ | ✔ | Se aplica con `MATCH` previo a la escritura (6.2). |
| Sin ciclos en `DEPENDS_ON` | ✘ | ✔ | Sin mecanismo nativo (6.3 y 6.9). |
| Sin relaciones duplicadas | ✘ | ✔ | Las restricciones de relación de Neo4j se aplican a propiedades de la relación, no a parejas de nodos (6.4). |
| Sin autorrelaciones | ✘ | ✔ | 6.5. |
| `CONNECTED_TO` única y del UUID menor al mayor | ✘ | ✔ | 4.2 y 6.7. |
| Nuevas `DEPENDS_ON` y `CONNECTED_TO` solo entre elementos activos | ✘ | ✔ | 6.6. |
| Cardinalidad e inmutabilidad de `OCCURRED_ON`; cardinalidad de `ASSIGNED_TO` | ✘ | ✔ | 4.5. |
| Asignaciones nuevas solo a técnicos activos | ✘ | ✔ | 6.11. |

> **"Por confirmar"** significa que la disponibilidad de la restricción en AuraDB Free no está verificada. El diseño **no depende** de ellas: el backend valida esas reglas en cualquier caso. Si se confirma que están disponibles, podrían añadirse como defensa adicional.

### 6.1 Identificadores y valores únicos

- Cada `Element`, `Incident` y `Technician` tiene un `id` UUID único dentro de su etiqueta.
- El backend genera el `id` en minúsculas; el cliente no lo proporciona.
- `Technician.email`, cuando existe, es único entre técnicos.
- Restricciones propuestas para cuando se autorice la implementación (**no se ejecutan en esta etapa**):

```cypher
CREATE CONSTRAINT element_id_unique IF NOT EXISTS
FOR (e:Element) REQUIRE e.id IS UNIQUE;

CREATE CONSTRAINT incident_id_unique IF NOT EXISTS
FOR (i:Incident) REQUIRE i.id IS UNIQUE;

CREATE CONSTRAINT technician_id_unique IF NOT EXISTS
FOR (t:Technician) REQUIRE t.id IS UNIQUE;

CREATE CONSTRAINT technician_email_unique IF NOT EXISTS
FOR (t:Technician) REQUIRE t.email IS UNIQUE;
```

Cada restricción de unicidad crea además un índice de rango sobre la propiedad, lo que acelera las búsquedas. Una restricción de unicidad **no** exige que la propiedad exista: un nodo sin esa propiedad no la incumple. Por eso el backend debe asignar siempre el `id`, y por eso la restricción sobre `email` es compatible con que sea opcional.

### 6.2 Existencia de nodos antes de crear relaciones

Una relación solo se crea si **ambos nodos existen**. Se localizan con `MATCH` (nunca con `MERGE` ni `CREATE` sobre los nodos), para no crear nodos vacíos por accidente:

```cypher
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
// ... crear la relación solo si ambos existen
```

Si alguno no existe, la consulta no devuelve filas y el backend responde con un error de recurso no encontrado.

### 6.3 Prohibición de dependencias circulares

El subgrafo formado por `DEPENDS_ON` debe ser un **grafo dirigido acíclico** (DAG). Un ciclo (A → B → C → A) no tiene sentido funcional y haría que el análisis de impacto marcara a cada elemento como dependiente de sí mismo.

**Comprobación previa:** antes de crear la dependencia `A -[:DEPENDS_ON]-> B` se verifica que **B no tenga ya una ruta de dependencias hacia A**. Si esa ruta existe, la nueva relación cerraría un ciclo y la operación se rechaza.

```cypher
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
RETURN EXISTS {
  MATCH (b)-[:DEPENDS_ON*1..]->(a)
} AS wouldCreateCycle
```

Importante:

- Esta comprobación **no** se limita a 10 niveles ni filtra por `status`. El límite de profundidad del análisis de impacto (7.4) no se aplica aquí: un ciclo de cualquier longitud, o uno que pase por elementos inactivos, sigue siendo un ciclo y reaparecería si esos elementos se reactivan.
- Esta comprobación por sí sola **no** elimina los problemas de concurrencia. Solo es fiable dentro de la cola de escritura serializada (6.9).

### 6.4 Prevención de relaciones duplicadas

Entre dos nodos dados no puede existir más de una relación del mismo tipo con la misma dirección. Para crear relaciones se usa `MERGE` sobre la relación, con los nodos ya localizados mediante `MATCH`:

```cypher
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
MERGE (a)-[:DEPENDS_ON]->(b)
```

`MERGE` no es atómico ante escrituras concurrentes sin una restricción que lo respalde: dos transacciones simultáneas podrían crear la misma relación. Para `DEPENDS_ON`, la cola serializada (6.9) cubre este caso.

### 6.5 Prohibición de autorrelaciones

No se permite que un elemento se relacione consigo mismo:

- `(a)-[:DEPENDS_ON]->(a)`: prohibido.
- `(a)-[:CONNECTED_TO]->(a)`: prohibido.

El backend rechaza la operación cuando `fromId = toId`, antes de consultar la base de datos.

### 6.6 Elementos inactivos

Por regla general, los elementos **no se eliminan físicamente**. Se desactivan con `status = 'inactive'` y se actualiza `updatedAt`.

| Operación | ¿Permitida sobre un elemento `inactive`? |
|---|---|
| Crear una nueva `DEPENDS_ON` en la que participe (como origen o destino) | **No** |
| Crear una nueva `CONNECTED_TO` en la que participe | **No** |
| Conservar sus `DEPENDS_ON`, `CONNECTED_TO` y `OCCURRED_ON` existentes al desactivarlo | **Sí**: la desactivación no elimina relaciones. |
| Aparecer en una ruta del análisis de impacto | **No**: toda ruta con un elemento inactivo se excluye (7.3). |
| Ser el origen de un análisis de impacto | **No**: no se ejecuta y se devuelve una advertencia explícita (7.6). |
| Registrar un incidente sobre él (`OCCURRED_ON`) | **Sí**, como registro histórico. |

### 6.7 `CONNECTED_TO`: una sola conexión por pareja

- Cada pareja de elementos tiene **una sola** relación `CONNECTED_TO`.
- Se almacena siempre **desde el UUID menor hacia el mayor** (orden lexicográfico).
- Solo se crea si **ambos elementos están activos**.
- Todas las lecturas usan el patrón sin dirección `-[:CONNECTED_TO]-`.
- Si algún día existiera una relación guardada en sentido contrario (por ejemplo, creada manualmente desde la consola de AuraDB), `MERGE` dirigido no la detectaría. Para detectar esos casos se propone esta consulta de auditoría:

```cypher
MATCH (a:Element)-[r:CONNECTED_TO]->(b:Element)
WHERE a.id >= b.id
RETURN a.id AS fromId, b.id AS toId
```

### 6.8 Validación de valores

El backend valida antes de escribir:

- Los campos obligatorios están presentes y no vacíos (sección 3).
- `kind`, `Element.status`, `severity` e `Incident.status` pertenecen a sus listas de valores permitidos.
- `Technician.email`, si se informa, se normaliza (3.3) y tiene un formato válido.
- Los tipos de datos son los esperados (por ejemplo, `Technician.active` es Boolean).
- El cliente no envía `id`, `createdAt`, `updatedAt`, `reportedAt` ni `resolvedAt`; si los envía, se ignoran o se rechazan.

### 6.9 Concurrencia: cola de escritura serializada para `DEPENDS_ON`

**El riesgo.** La comprobación de ciclos (6.3) es una **lectura seguida de una escritura**. Con el aislamiento por defecto de Neo4j (*read committed*), una transacción no ve las escrituras de otra hasta que se confirman. Ejemplo:

```
Estado inicial:   B → C        D → A

Solicitud 1: crear A → B. Comprueba si B llega a A: B → C... no. Crea A → B.
Solicitud 2: crear C → D. Comprueba si D llega a C: D → A... no (A → B aún no está confirmada). Crea C → D.

Resultado:        A → B → C → D → A   (ciclo)
```

Ambas comprobaciones fueron correctas en su momento, pero el resultado combinado forma un ciclo. Las dos transacciones modifican nodos **distintos** (A-B y C-D), así que ni una transacción ordinaria ni el bloqueo de los extremos de cada relación lo impiden. **Ninguna comprobación previa, por sí sola, elimina este problema.**

**Decisión.** El backend procesa todas las operaciones de creación de `DEPENDS_ON` mediante una **cola de escritura serializada** en memoria: en cada momento, como máximo una de esas operaciones está en curso.

Cada solicitud, al llegar su turno:

| Paso | Acción | Si falla |
|---|---|---|
| 1 | **Validar los elementos:** ambos `id` existen y son distintos (sin autorrelación). | Se rechaza (no encontrado o petición inválida). |
| 2 | **Comprobar que ambos están activos** (`status = 'active'`). | Se rechaza. |
| 3 | **Comprobar que no se genera un ciclo:** B no tiene ruta `DEPENDS_ON` hacia A, sin límite de profundidad (6.3). | Se rechaza. |
| 4 | **Crear la relación** con `MERGE`, dentro de **una transacción de escritura**. Los pasos 1 a 3 se ejecutan dentro de esa misma transacción. | Se revierte la transacción. |
| 5 | **Liberar la cola**, haya terminado bien o mal (por ejemplo, en un bloque `finally`), para que pase la siguiente solicitud. | — |

**Por qué funciona.** Como solo una creación de `DEPENDS_ON` se ejecuta a la vez y cada una confirma su transacción antes de liberar la cola, la comprobación de ciclos de cada solicitud ve todas las dependencias creadas por las anteriores. El paso 5 es imprescindible: si la cola no se libera ante un error, se bloquean todas las creaciones posteriores.

**Alcance y límites de la garantía:**

- La serialización está garantizada **únicamente dentro de una instancia del backend**. Dos procesos del backend tendrían colas independientes y podrían volver a producir la carrera del ejemplo.
- Una **futura arquitectura con múltiples instancias** necesitaría una **coordinación global de escrituras** (por ejemplo, un bloqueo distribuido o una única instancia dedicada a escribir dependencias). Queda fuera del alcance de la primera versión.
- No protege contra escrituras hechas directamente en la base de datos, fuera del backend.
- Como defensa adicional, se puede ejecutar periódicamente esta consulta de solo lectura, que detecta ciclos existentes:

```cypher
MATCH (e:Element)
WHERE EXISTS { MATCH (e)-[:DEPENDS_ON*1..]->(e) }
RETURN e.id AS id, e.name AS name
```

### 6.10 Ciclo de vida de los incidentes

**Transiciones permitidas** (las únicas válidas en la primera versión):

```
open ──► in_progress ──► resolved ──► closed
```

| Desde | Hacia | Efecto adicional |
|---|---|---|
| — (creación) | `open` | El servidor asigna `reportedAt = datetime()`. |
| `open` | `in_progress` | — |
| `in_progress` | `resolved` | El servidor asigna `resolvedAt = datetime()`. |
| `resolved` | `closed` | `resolvedAt` **se conserva** sin cambios. |

**No permitido en la primera versión:**

- Retrocesos (por ejemplo, `resolved → in_progress`).
- Reapertura (`closed` o `resolved → open`).
- Saltos de estado (por ejemplo, `open → resolved` u `open → closed`).
- Transiciones al mismo estado.
- Modificar o eliminar `resolvedAt` manualmente.
- Cambiar el elemento asociado mediante `OCCURRED_ON` (4.3).

El backend comprueba el estado actual y aplica el cambio **en la misma transacción**, condicionando la escritura al estado esperado:

```cypher
// Ilustrativa: transición in_progress → resolved
MATCH (i:Incident {id: $incidentId})
WHERE i.status = 'in_progress'
SET i.status = 'resolved', i.resolvedAt = datetime()
RETURN i.id AS id
```

Si la consulta no devuelve filas, el incidente no existe o no estaba en el estado de origen requerido, y el backend rechaza la transición.

### 6.11 Técnicos inactivos y asignaciones

| Operación | Regla |
|---|---|
| Asignar un incidente a un técnico `active = false` | **No permitido.** |
| Desactivar un técnico con incidentes asignados | Permitido. Sus `ASSIGNED_TO` existentes **se conservan**. |
| Reasignar un incidente | Permitido, solo hacia un técnico **activo**. La asignación anterior se elimina en la misma transacción (4.5). |
| Dos técnicos asignados a la vez al mismo incidente | **No permitido** (cardinalidad 0..1). |

---

## 7. Estrategia de análisis de impacto

### 7.1 Planteamiento

Cuando un elemento **F** presenta una falla (normalmente identificado por un `Incident` mediante `OCCURRED_ON`), se buscan todos los elementos **activos** que dependen de **F**, directa o indirectamente.

Como `DEPENDS_ON` apunta del dependiente al requerido, los afectados son los nodos desde los que **existe una ruta de `DEPENDS_ON` que llega a F**. En otras palabras, las dependencias se recorren **en sentido inverso** a partir del elemento que falla.

```
(Portal Web) -[:DEPENDS_ON]-> (BD Clientes) -[:DEPENDS_ON]-> (NAS-01)  ← falla
     ▲ indirecto (2)               ▲ directo (1)
```

### 7.2 Clasificación del impacto

| Profundidad | Tipo | Significado |
|---|---|---|
| 1 | `direct` | El elemento depende directamente de F. |
| 2 a 10 | `indirect` | El elemento depende de F a través de otros elementos. |

Si un elemento llega a F por varias rutas válidas de distinta longitud, se toma la **más corta** (`min(length(path))`).

### 7.3 Solo infraestructura vigente

En esta primera versión, el análisis considera **únicamente la infraestructura vigente**:

- **Todos** los nodos de cada ruta, incluidos el elemento que falla y el dependiente, deben tener `status = 'active'`.
- Un elemento `inactive` no aparece como afectado.
- Un elemento `inactive` **corta la propagación**: si A → X → F y X está inactivo, esa ruta no cuenta y A solo aparecerá si llega a F por otra ruta íntegramente activa.
- Si el propio F está inactivo, el análisis **no se ejecuta** (7.6).

### 7.4 Límite de profundidad: 10 niveles

El recorrido se limita a **10 relaciones `DEPENDS_ON`** (`*1..10`).

**Motivos:**

1. **Coste acotado.** `*1..` sin límite enumera todas las rutas posibles antes de calcular el mínimo. En grafos con muchas rutas alternativas (estructuras en "diamante"), el número de rutas crece de forma combinatoria con la profundidad. Un límite fijo acota el peor caso.
2. **Profundidad realista.** Las cadenas de dependencia de una infraestructura típica (aplicación → servicio → base de datos → servidor → almacenamiento → red) rara vez superan unos pocos niveles. Diez da un margen amplio.
3. **Protección ante errores de datos.** Si por un fallo de integridad llegara a existir un ciclo, el límite garantiza que la consulta termine con un coste acotado.
4. **Previsibilidad.** El tiempo de respuesta se mantiene estable, lo que importa en AuraDB Free, con recursos limitados.

### 7.5 Detección de truncamiento

El límite de 10 niveles implica que podrían existir dependientes más allá del alcance del análisis. Para no presentar como completo un resultado parcial, el backend comprueba **si existe alguna ruta activa de `DEPENDS_ON` de más de 10 niveles** que llegue a F.

**Fundamento.** Existe una ruta activa de longitud mayor que 10 que termina en F **si y solo si** existe una ruta activa de longitud **exactamente 11** que termina en F. Los últimos 11 saltos de cualquier ruta más larga forman una ruta de 11 saltos, y todos sus nodos son activos porque lo eran en la ruta original. Basta, por tanto, con buscar una ruta de 11 saltos, y `EXISTS` se detiene en cuanto encuentra la primera.

```cypher
MATCH (failed:Element {id: $elementId})
RETURN EXISTS {
  MATCH path = (:Element)-[:DEPENDS_ON*11]->(failed)
  WHERE all(n IN nodes(path) WHERE n.status = 'active')
} AS truncated
```

**Interpretación:**

| `truncated` | Significado | Presentación |
|---|---|---|
| `false` | Ninguna ruta activa supera los 10 niveles. El resultado incluye **todos** los dependientes activos registrados. | Resultado completo. |
| `true` | Existe al menos una ruta activa que continúa más allá del nivel 10. Puede haber dependientes no incluidos. | El resultado se informa como **parcial**, con una advertencia explícita. Nunca se presenta como completo. |

> `truncated = true` indica una **posible** continuación. El elemento en el nivel 11 de esa ruta podría estar ya en el resultado si alcanza F también por una ruta más corta. Aun así, el resultado no puede considerarse completo, porque el análisis no ha explorado lo que hay más allá del límite.

### 7.6 Casos de respuesta del análisis

Antes de ejecutar el análisis, el backend consulta la existencia y el estado del elemento:

```cypher
MATCH (e:Element {id: $elementId})
RETURN e.status AS status
```

| Caso | Condición | Comportamiento |
|---|---|---|
| **Elemento inexistente** | La consulta previa no devuelve filas. | No se ejecuta el análisis. Se responde con un error de recurso no encontrado, **distinto** de un resultado vacío. |
| **Elemento inactivo** | `status = 'inactive'`. | No se ejecuta el análisis. Se devuelve una **advertencia explícita** indicando que el elemento no forma parte de la infraestructura vigente. |
| **Elemento activo sin dependientes** | El análisis devuelve cero filas. | **Resultado válido** con cero elementos afectados (y `truncated = false`). |
| **Elemento activo con dependientes** | El análisis devuelve una o más filas. | Lista de afectados, con la indicación de `truncated` (7.5). |

Así, un resultado vacío solo puede significar una cosa: el elemento existe, está activo y ningún elemento activo depende de él.

### 7.7 Qué no se considera

- **`CONNECTED_TO` no se recorre.** Que dos elementos estén conectados no implica que uno necesite al otro para funcionar.
- **Los elementos requeridos por F no se consideran afectados.** Si F depende de X, la falla de F no afecta a X.
- **El estado de otros incidentes no modifica el cálculo.** El análisis parte de un único elemento.

### 7.8 Naturaleza de los resultados

Los resultados representan un **impacto potencial** calculado a partir de las **dependencias registradas** entre **elementos activos**, hasta un máximo de 10 niveles. No confirman que los elementos estén efectivamente fallando. Su exactitud depende de que el modelo esté completo y actualizado: una dependencia no registrada no aparecerá en el análisis.

---

## 8. Consultas Cypher del análisis

El análisis completo consta de tres consultas de **solo lectura**, que el backend ejecuta en este orden:

1. **Comprobación previa** de existencia y estado (7.6).
2. **Consulta principal** de impacto (8.1), solo si el elemento existe y está activo.
3. **Detección de truncamiento** (7.5), solo si el elemento existe y está activo.

Las consultas 2 y 3 pueden ejecutarse en la misma transacción de lectura para obtener una vista coherente del grafo.

### 8.1 Consulta principal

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

ORDER BY depth, name;
```

| Parte | Función |
|---|---|
| `(failed:Element {id: $elementId})` | Localiza el elemento que falla mediante un **parámetro**, nunca concatenando texto en la consulta. |
| `-[:DEPENDS_ON*1..10]->` | Ruta de 1 a 10 saltos **hacia** el elemento que falla. Desde F, equivale a recorrer las dependencias en sentido inverso. |
| `WHERE all(n IN nodes(path) ...)` | Descarta cualquier ruta que pase por un elemento inactivo. El planificador de Neo4j puede aplicar este predicado durante la expansión, en lugar de esperar a tener la ruta completa. |
| `WITH dependent, min(length(path)) AS depth` | Agrupa por elemento y conserva la menor distancia, de modo que cada elemento aparece una sola vez. |
| `CASE ... END AS impactType` | Clasifica el impacto como `direct` (1) o `indirect` (2–10). |
| `ORDER BY depth, name` | Ordena primero los más cercanos a la falla y después por nombre. |

### 8.2 Consulta de truncamiento

Ver 7.5.

### 8.3 Resultado que devuelve el backend

Cuando el análisis se ejecuta, el backend combina ambas consultas y su respuesta debe incluir como mínimo:

- El identificador del elemento analizado.
- La lista de elementos afectados (`id`, `name`, `kind`, `depth`, `impactType`).
- El límite de profundidad aplicado (10).
- La indicación de truncamiento (`truncated`) y, si es `true`, una advertencia de resultado parcial.

El formato exacto de la respuesta HTTP se definirá en la etapa de diseño de la API.

---

## 9. Consideraciones y limitaciones

1. **Resultados limitados a 10 niveles.** Las dependencias más profundas no se listan. Se detecta y se informa su posible existencia (7.5), pero no se enumeran.
2. **Coste residual del recorrido.** Incluso con el límite, en grafos muy densos el número de rutas hasta 10 saltos puede ser alto. La consulta de truncamiento se detiene en la primera ruta encontrada, pero si no existe ninguna debe explorar todas las candidatas de 11 saltos. Para el volumen académico previsto es aceptable.
3. **Concurrencia limitada a una instancia.** La cola serializada (6.9) solo cubre `DEPENDS_ON` dentro de un único proceso del backend. No cubre escrituras externas ni despliegues con varias instancias.
4. **Integridad aplicada por el backend.** Salvo la unicidad de `id` y de `email`, las reglas solo se cumplen si **todas** las escrituras pasan por el backend. Las consultas de auditoría (4.5, 6.7 y 6.9) permiten detectar incumplimientos, pero no impedirlos.
5. **Restricciones de Enterprise no confirmadas.** No se ha verificado qué restricciones de existencia o de tipo de propiedad admite AuraDB Free, y el diseño no depende de ellas.
6. **Serialización de fechas.** Los valores `DateTime` exigen conversión explícita a ISO 8601 en el backend antes de enviarlos por JSON.
7. **Impacto de sí o no.** El modelo no distingue entre dependencias críticas y degradables (por ejemplo, con redundancia). Todo dependiente activo se considera potencialmente afectado.
8. **Ciclo de vida rígido.** Sin reapertura ni retrocesos, un incidente cerrado por error no puede corregirse en la primera versión.
9. **AuraDB Free.** La instancia de desarrollo tiene límites de nodos y relaciones propios del plan gratuito. No deben ser un problema para el volumen académico previsto.

---

## 10. Decisiones pendientes

### 10.1 Resueltas en v0.2

| Cuestión | Decisión | Sección |
|---|---|---|
| Tipo de las fechas | `DateTime` nativo, generado por el servidor. | 3.4 |
| Campos obligatorios y opcionales | Definidos por nodo. `email` opcional, validado y único. | 3.1–3.3 |
| Elementos inactivos en el análisis | Se excluyen las rutas que los contienen; un elemento inactivo no se analiza. | 7.3, 7.6 |
| Relaciones sobre elementos inactivos | Sin nuevas `DEPENDS_ON` ni `CONNECTED_TO`; se conservan las existentes; se permiten incidentes históricos. | 6.6 |
| Cardinalidad de `OCCURRED_ON` | Exactamente 1, inmutable. | 4.3 |
| Cardinalidad de `ASSIGNED_TO` | 0 o 1; reasignación solo a técnicos activos. | 4.4, 6.11 |
| Asignación a técnicos inactivos | No se permiten asignaciones nuevas; se conservan las existentes. | 6.11 |
| Transiciones de `Incident.status` | Lineales, sin retrocesos ni reapertura. | 6.10 |
| `reportedAt` y `resolvedAt` | Los genera el servidor; `resolvedAt` se conserva al cerrar. | 3.2, 6.10 |
| Dirección canónica de `CONNECTED_TO` | Del UUID menor al mayor, en orden lexicográfico. | 4.2 |
| Concurrencia en la creación de `DEPENDS_ON` | Cola de escritura serializada en una única instancia. | 6.9 |
| Límite de profundidad | 10 niveles. | 7.4 |
| Aviso de truncamiento | Detección con una ruta activa de 11 saltos e indicación explícita de resultado parcial. | 7.5 |
| Elemento inexistente, inactivo o sin dependientes | Tres respuestas diferenciadas. | 7.6 |
| Nombre del archivo | `modelo-grafo-v0.2.md`. | — |

### 10.2 Abiertas

| # | Cuestión | Observación |
|---|---|---|
| 1 | ¿Deben pasar también por la cola serializada la creación de `CONNECTED_TO`, la desactivación de elementos y la asignación de técnicos? | Sin la cola, dos operaciones simultáneas podrían: (a) crear dos `CONNECTED_TO` iguales, ya que `MERGE` no es atómico sin restricción; (b) crear una `DEPENDS_ON` hacia un elemento que se está desactivando en ese momento, porque la comprobación de estado se lee sin bloqueo; (c) dejar dos `ASSIGNED_TO` en el mismo incidente. Incluirlas en la cola cerraría estos casos dentro de una instancia. |
| 2 | Unicidad de `Element.name`. | Hoy no se exige. |
| 3 | ¿Las relaciones deben llevar propiedades (por ejemplo, fecha de creación)? | En v0.2 ninguna relación tiene propiedades. |
| 4 | Eliminación física: ¿se permite en algún caso, por ejemplo para registros creados por error? | Relacionado con la inmutabilidad de `OCCURRED_ON` y la falta de reapertura: hoy no hay forma de corregir un incidente mal registrado. |
| 5 | ¿Se permite asignar o reasignar técnicos a incidentes `resolved` o `closed`? | No está definido. |
| 6 | ¿Qué campos de cada nodo pueden editarse después de crearlo (por ejemplo, `title`, `severity` o `kind`)? | No está definido; afecta a `updatedAt`. Nótese que `Incident` no tiene `updatedAt`. |
| 7 | ¿Se puede reactivar un elemento (`inactive → active`)? | Si se permite, sus `DEPENDS_ON` conservadas volverían a participar en el análisis. La comprobación de ciclos sin filtro de estado (6.3) garantiza que no reaparezcan ciclos. |
| 8 | Códigos HTTP y formato de las respuestas de 7.6 y 8.3. | Se definirán en la etapa de diseño de la API. |
| 9 | Coordinación global de escrituras para múltiples instancias. | Fuera del alcance actual; reconsiderar si cambia el despliegue. |
| 10 | Verificar qué restricciones de existencia y de tipo admite AuraDB Free. | Comprobarlo cuando se autorice ejecutar sentencias de esquema. |
| 11 | Ejecución de las consultas de auditoría. | Definir si se ejecutan manualmente, al arrancar o de forma periódica. |

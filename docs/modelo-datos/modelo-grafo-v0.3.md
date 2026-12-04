# Modelo de grafo de MapaTI, versión 0.3

| Campo | Valor |
|---|---|
| Documento | Modelo de grafo de MapaTI |
| Archivo | `docs/modelo-datos/modelo-grafo-v0.3.md` |
| Versión | 0.3 (revisión final, lista para implementación) |
| Versión anterior | 0.2 (`docs/modelo-datos/modelo-grafo-v0.2.md`, se conserva sin cambios) |
| Base de datos | Neo4j AuraDB Free (Neo4j 5.x) |
| Lenguaje de consulta | Cypher |
| Estado | Diseño. Todavía no se ha implementado nada en la base de datos. |

---

## Registro de cambios

### v0.3, revisión final (cierre de decisiones pendientes)

| # | Área | Cambio | Sección |
|---|---|---|---|
| R1 | Elementos inactivos | Se permite editar `name`, `kind`, `description` y `location` de un elemento inactivo, actualizando `updatedAt`. Sigue prohibido crear relaciones nuevas sobre él. | 6.6, 6.12 |
| R2 | Eliminación de relaciones | `DEPENDS_ON` y `CONNECTED_TO` se pueden eliminar aunque algún elemento esté inactivo, como operación de limpieza y sin reactivarlo. | 6.15 |
| R3 | Desactivación | Se permite desactivar un elemento con incidentes `open` o `in_progress`, con advertencia y sin modificar los incidentes. | 6.13 |
| R4 | `Incident.updatedAt` | Se actualiza también al asignar, reasignar y desasignar técnico. | 3.2, 6.11 |
| R5 | Propiedades de relaciones | Las cuatro relaciones no tienen propiedades en la versión inicial. Solo se reconsiderará si una funcionalidad concreta lo requiere. | 4 |
| R6 | Truncamiento | **Corrección:** la detección ya no busca cualquier ruta de 11 saltos, sino un elemento activo cuya **distancia mínima** a F sea exactamente 11. | 7.5 |
| R7 | Decisiones pendientes | Se cierran todas las decisiones de modelo. Solo quedan las de etapas posteriores y las verificaciones del inicio de la implementación. | 11 |

### v0.3 (respecto a v0.2)

| # | Área | Cambio | Sección |
|---|---|---|---|
| 1 | Concurrencia | La cola serializada pasa de cubrir solo `DEPENDS_ON` a ser una **cola global** para **todas** las escrituras del grafo. Las lecturas no pasan por ella. | 6.9 |
| 2 | Unicidad | Se confirma: `id` único en los tres nodos; `Technician.email` único si está informado, opcional y en minúsculas; `Element.name` **no** es único. | 6.1 |
| 3 | `Incident` | Nueva propiedad `updatedAt` (DateTime, gestionada por el servidor). | 3.2 |
| 4 | Propiedades editables | Se define qué propiedades de cada nodo son editables, inmutables o gestionadas por el servidor o por operaciones específicas. | 6.12 |
| 5 | Asignación de técnicos | Asignar, reasignar y desasignar solo con el incidente en `open` o `in_progress`. | 6.11 |
| 6 | Reactivación | Se permite reactivar elementos y técnicos. Los elementos reactivados se verifican antes y se devuelve una advertencia. | 6.13 |
| 7 | Eliminación | `Element` y `Technician`: solo baja lógica. `Incident`: eliminación física solo en estado `open`. | 6.14 |
| 8 | Relaciones entre elementos | Se documenta la eliminación de `DEPENDS_ON` y `CONNECTED_TO`. | 6.15 |
| 9 | Auditorías | Catálogo de comprobaciones de solo lectura para ejecutar manualmente mediante scripts (aún no creados), y cuándo ejecutarlas. | 9 |
| 10 | Restricciones de Neo4j | Se distinguen las restricciones de unicidad, existencia y tipo, y cómo verificar su disponibilidad en la instancia. | 6.0 |
| 11 | Decisiones pendientes | Se cierran las decisiones resueltas y se separan las que corresponden a etapas posteriores. | 11 |

Sin cambios respecto a v0.2: nodos, tipos de relación, dirección de `DEPENDS_ON`, almacenamiento de `CONNECTED_TO`, cardinalidades, ciclo de vida de los incidentes y análisis de impacto (límite de 10 niveles, detección de truncamiento y casos de respuesta).

### v0.2 (respecto a v0.1)

Fechas `DateTime`, campos obligatorios, estado administrativo de `Element`, transiciones de incidentes, almacenamiento canónico de `CONNECTED_TO`, cardinalidades, reglas sobre elementos y técnicos inactivos, cola serializada para `DEPENDS_ON`, límite de 10 niveles con detección de truncamiento y casos de respuesta del análisis.

### v0.1

Versión inicial: nodos, relaciones, reglas de integridad y consulta de impacto sin límite de profundidad.

---

## 1. Introducción

MapaTI representa una infraestructura tecnológica como un grafo. En él se registran los componentes (servidores, equipos de red, aplicaciones, servicios, etc.), las dependencias funcionales y las conexiones entre ellos, los incidentes que les afectan y los técnicos asignados a esos incidentes.

Este documento define el modelo de datos: los nodos, las relaciones, las reglas de integridad, la estrategia de análisis de impacto y las auditorías de integridad. Su propósito es acordar el modelo **antes** de implementar operaciones de escritura o lectura sobre Neo4j.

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
- **Fechas:** se almacenan con el tipo temporal nativo `DateTime` de Neo4j, en UTC (3.4). Todas las genera el servidor.
- **Valores enumerados:** se almacenan en minúsculas y en inglés, exactamente como se listan en este documento (por ejemplo, `in_progress`). Cuando el texto los menciona en mayúsculas (`OPEN → IN_PROGRESS`), se refiere a los mismos valores. La validación la realiza el backend.
- **Campos opcionales:** un campo opcional sin valor **no se almacena**; ni `null` ni cadena vacía. El backend descarta las cadenas vacías o compuestas solo de espacios. Al editar, enviar un campo opcional vacío lo **elimina** del nodo.
- **Campos obligatorios:** el backend rechaza cualquier escritura que omita un campo obligatorio o lo envíe vacío.
- **Editabilidad:** las reglas de modificación de cada propiedad se resumen en 6.12.

### 3.1 `Element`

Representa cualquier componente de la infraestructura tecnológica.

| Propiedad | Tipo | Obligatorio | Edición | Descripción |
|---|---|:-:|---|---|
| `id` | String (UUID) | ✔ | Inmutable | Identificador único del elemento. |
| `name` | String | ✔ | Editable | Nombre descriptivo (por ejemplo, `SRV-WEB-01`). **No es único.** |
| `kind` | String (enumerado) | ✔ | Editable | Tipo de componente. |
| `status` | String (enumerado) | ✔ | Operaciones específicas | Estado **administrativo**. Solo cambia mediante desactivar o reactivar (6.13). |
| `description` | String | — | Editable | Descripción libre. |
| `location` | String | — | Editable | Ubicación física o lógica (sala, rack, nube, etc.). |
| `createdAt` | DateTime | ✔ | Inmutable | Fecha y hora de creación (UTC). |
| `updatedAt` | DateTime | ✔ | Servidor | Última modificación (UTC). Al crear coincide con `createdAt`. |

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
| `inactive` | El elemento fue dado de baja administrativamente: retirado, sustituido o fuera de inventario (6.6). |

> **`status` no indica disponibilidad operativa.** Un elemento `active` puede estar fallando. Los problemas operativos se representan con nodos `Incident` vinculados mediante `OCCURRED_ON`. Un incidente nunca cambia el `status` de un elemento.

### 3.2 `Incident`

Representa un **problema operativo** (falla, degradación o interrupción) ocurrido en un elemento.

| Propiedad | Tipo | Obligatorio | Edición | Descripción |
|---|---|:-:|---|---|
| `id` | String (UUID) | ✔ | Inmutable | Identificador único del incidente. |
| `title` | String | ✔ | Editable solo en `open` o `in_progress` | Título breve. |
| `description` | String | — | Editable solo en `open` o `in_progress` | Descripción detallada. |
| `severity` | String (enumerado) | ✔ | Editable solo en `open` o `in_progress` | Gravedad del incidente. |
| `status` | String (enumerado) | ✔ | Operaciones específicas | Estado del ciclo de vida (6.10). Al crear es siempre `open`. |
| `reportedAt` | DateTime | ✔ | Inmutable | Fecha y hora del reporte (UTC), generada por el servidor al crear. |
| `resolvedAt` | DateTime | Condicional | Servidor | Fecha y hora de resolución (UTC). No existe en `open` ni en `in_progress`. La fija el servidor al pasar a `resolved` y **se conserva** al pasar a `closed`. |
| `updatedAt` | DateTime | ✔ | Servidor | **Nuevo en v0.3.** Última modificación significativa (UTC), generada por el servidor. Al crear coincide con `reportedAt` y se actualiza al editar sus campos descriptivos, al cambiar de estado y al asignar, reasignar o desasignar técnico. |

**Valores de `severity`:** `low`, `medium`, `high`, `critical`.

**Valores de `status`:**

| Valor | Significado |
|---|---|
| `open` | Reportado, sin atención iniciada. |
| `in_progress` | En atención. |
| `resolved` | Solucionado, pendiente de cierre. |
| `closed` | Cerrado definitivamente. |

En esta versión no se añaden estados nuevos.

### 3.3 `Technician`

Representa a la persona responsable de atender incidentes.

| Propiedad | Tipo | Obligatorio | Edición | Descripción |
|---|---|:-:|---|---|
| `id` | String (UUID) | ✔ | Inmutable | Identificador único del técnico. |
| `name` | String | ✔ | Editable | Nombre completo. |
| `specialty` | String | — | Editable | Área de especialidad (por ejemplo, redes o bases de datos). |
| `email` | String | — | Editable | Correo de contacto. Si se informa, se normaliza, debe tener formato válido y **no puede repetirse** (6.1). |
| `active` | Boolean | ✔ | Operaciones específicas | Disponibilidad para nuevas asignaciones. Solo cambia mediante desactivar o reactivar (6.13). |

**Normalización de `email`:** antes de validar y almacenar, el backend elimina los espacios iniciales y finales y convierte el correo a **minúsculas**. Así la regla de no repetición no depende de las mayúsculas, ya que las restricciones de unicidad de Neo4j distinguen mayúsculas.

### 3.4 Uso de tipos temporales nativos

Las propiedades de fecha (`Element.createdAt`, `Element.updatedAt`, `Incident.reportedAt`, `Incident.resolvedAt` e `Incident.updatedAt`) usan el tipo `DateTime` de Neo4j (fecha, hora y zona horaria). En el sistema de tipos de Cypher, este tipo se denomina `ZONED DATETIME`.

**Ventajas frente a String:**

| Ventaja | Detalle |
|---|---|
| Comparación y ordenación correctas | Se comparan instantes reales, no texto. Dos valores con distinta zona horaria se ordenan correctamente, algo que la comparación de cadenas no garantiza. |
| Validación implícita | Neo4j rechaza fechas inválidas (por ejemplo, `2026-02-30`), mientras que una cadena admite cualquier texto. |
| Cálculos de duración | `duration.between(i.reportedAt, i.resolvedAt)` obtiene directamente el tiempo de resolución de un incidente. |
| Funciones temporales | Se pueden truncar fechas (`datetime.truncate('day', ...)`), extraer componentes (`.year`, `.month`) y sumar duraciones, útiles para informes. |
| Filtros por rango indexables | Las consultas del tipo `WHERE i.reportedAt >= $desde` pueden usar índices de rango sobre propiedades temporales. |

**Convenciones de uso:**

- **Generación en el servidor:** todas las fechas del modelo se asignan en la propia consulta con `datetime()`, que devuelve el instante actual en la zona horaria por defecto de la base de datos (UTC en AuraDB, salvo que se configure otra). El cliente nunca envía estas fechas.
- **Fechas recibidas como filtro** (por ejemplo, en búsquedas por rango): el backend las valida y las envía como parámetro, ya sea de tipo `neo4j.types.DateTime` o como cadena ISO 8601 convertida con `datetime($valor)`. Nunca se concatenan en el texto de la consulta.
- **Serialización hacia el frontend:** el driver de JavaScript devuelve las fechas como objetos `neo4j.types.DateTime`, no como `Date` de JavaScript. El backend debe convertirlas a cadena ISO 8601 (`.toString()`) antes de enviarlas en JSON.

---

## 4. Definición de relaciones

**Propiedades de las relaciones.** En la versión inicial, ninguna de las cuatro relaciones (`DEPENDS_ON`, `CONNECTED_TO`, `OCCURRED_ON` y `ASSIGNED_TO`) tiene propiedades. La información de auditoría vive en los nodos (`updatedAt`). Añadir propiedades a una relación solo se reconsiderará si una funcionalidad concreta lo requiere.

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

Las nuevas relaciones `DEPENDS_ON` solo se crean entre dos elementos **activos** (6.6). Su creación y eliminación pasan por la cola global de escritura (6.9).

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
// Escritura (ilustrativa): ordena los identificadores y exige elementos activos
WITH CASE WHEN $idA < $idB THEN [$idA, $idB] ELSE [$idB, $idA] END AS pair
MATCH (low:Element {id: pair[0]})
MATCH (high:Element {id: pair[1]})
WHERE low.status = 'active' AND high.status = 'active'
MERGE (low)-[:CONNECTED_TO]->(high)
```

Con una dirección fija y la cola global de escritura (6.9), `MERGE` sobre la relación dirigida basta para evitar duplicados, siempre que todas las escrituras pasen por el backend.

**Lectura.** Las consultas usan siempre el patrón **sin dirección**:

```cypher
MATCH (a:Element {id: $elementId})-[:CONNECTED_TO]-(neighbor:Element)
RETURN neighbor
```

> La dirección de almacenamiento es solo un detalle técnico para tener una representación única. **No** indica sentido del tráfico, jerarquía ni dirección física de la conexión, y ninguna funcionalidad debe interpretarla.

### 4.3 `OCCURRED_ON`: `(:Incident)-[:OCCURRED_ON]->(:Element)`

Indica en qué elemento ocurrió el incidente. El elemento vinculado es el **punto de partida** del análisis de impacto.

- **Cardinalidad:** cada `Incident` tiene **exactamente una** relación `OCCURRED_ON`. Un elemento puede tener cualquier número de incidentes.
- **Inmutabilidad:** una vez creado el incidente, su `OCCURRED_ON` **no puede modificarse**. Solo desaparece si el incidente se elimina físicamente, lo que únicamente se permite en estado `open` (6.14).
- **Elementos inactivos:** se permite registrar incidentes sobre elementos `inactive`, para registro histórico (6.6).

### 4.4 `ASSIGNED_TO`: `(:Incident)-[:ASSIGNED_TO]->(:Technician)`

Indica qué técnico es responsable de atender el incidente.

- **Cardinalidad:** cada `Incident` tiene **cero o una** relación `ASSIGNED_TO`. Un técnico puede tener cualquier número de incidentes.
- **Estados que admiten cambios:** asignar, reasignar y desasignar solo es posible con el incidente en `open` o `in_progress` (6.11).
- **Técnicos inactivos:** no reciben asignaciones nuevas, pero conservan las existentes (6.11).

### 4.5 Validación de cardinalidades

Neo4j **no ofrece restricciones nativas de cardinalidad** sobre relaciones. Las reglas anteriores las valida el **backend**, y todas las operaciones implicadas pasan por la cola global de escritura (6.9):

| Regla | Cómo la aplica el backend |
|---|---|
| `OCCURRED_ON` = 1 | El incidente y su `OCCURRED_ON` se crean en **una sola transacción**, tras comprobar que el elemento existe. Si el elemento no existe, no se crea el incidente. No existe ninguna operación que modifique esa relación. |
| `ASSIGNED_TO` ≤ 1 | Asignar o reasignar elimina la `ASSIGNED_TO` existente y crea la nueva **en la misma transacción** (6.11). |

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
  - `Reportes Legacy`, porque está `inactive`. Si se reactivara, volvería a aparecer como impacto indirecto (6.13).
  - `SRV-WEB-01`, porque no depende de `NAS-01`.
  - `SW-CORE`, porque solo está conectado (`CONNECTED_TO`), no es dependiente.
- Resultado **completo** (`truncated = false`), porque ninguna ruta activa supera los 10 niveles.

> Este ejemplo es solo ilustrativo y no debe cargarse en la base de datos.

---

## 6. Reglas de integridad

### 6.0 Responsabilidad de cada regla y restricciones de Neo4j

#### Tipos de restricción de Neo4j 5

| Tipo de restricción | Qué garantiza | Edición de Neo4j | Uso en MapaTI |
|---|---|---|---|
| **Unicidad** de propiedad de nodo (`IS UNIQUE`) | Ningún par de nodos con la misma etiqueta comparte el valor. Los nodos sin la propiedad no la incumplen. | Todas las ediciones (Community y Enterprise). | **Se usará** para `id` en los tres nodos y para `Technician.email`. |
| **Existencia** de propiedad (`IS NOT NULL`) | Todo nodo con la etiqueta tiene la propiedad. | Enterprise Edition. | **No se asume.** Disponibilidad por verificar en la instancia. |
| **Tipo** de propiedad (`IS :: <TIPO>`) | Si la propiedad existe, es del tipo indicado. Disponible desde Neo4j 5.9. | Enterprise Edition. | **No se asume.** Disponibilidad por verificar en la instancia. |
| **Clave de nodo** (`IS NODE KEY`) | Existencia y unicidad combinadas. | Enterprise Edition. | No se planea usar. |

**Verificación en nuestra instancia.** El script `npm run db:check` informa de que el servidor se identifica como `Neo4j Kernel 5.27-aura (enterprise)`. Eso **no basta** para dar por hecho que AuraDB Free admite las restricciones de existencia y de tipo, porque los planes de Aura pueden limitar funciones de la edición. La disponibilidad solo se confirmará cuando se autorice ejecutar sentencias de esquema en la instancia (por ejemplo, intentar crear una restricción de prueba y consultar `SHOW CONSTRAINTS`). Hasta entonces, el diseño no depende de ellas.

**Independencia del backend.** Sean cuales sean las capacidades de la instancia, el backend **siempre** valida los campos obligatorios, sus tipos y sus valores. Las restricciones de Neo4j son una defensa adicional, no un sustituto.

#### Reparto de responsabilidades

| Regla | Garantizada por Neo4j | Validada por el backend | Notas |
|---|:-:|:-:|---|
| `id` único en `Element`, `Incident` y `Technician` | ✔ | ✔ (genera el UUID) | Restricción de unicidad. |
| `Technician.email` no repetido (si existe) | ✔ | ✔ (normaliza y valida) | Restricción de unicidad; compatible con un campo opcional. |
| Formato válido de `email` | ✘ | ✔ | — |
| Existencia de los campos obligatorios | Por verificar | ✔ | Restricción de existencia (Enterprise). |
| Tipo de dato de cada propiedad | Por verificar | ✔ | Restricción de tipo (Enterprise). |
| Valores enumerados (`kind`, `status`, `severity`) | ✘ | ✔ | Neo4j no tiene restricciones de dominio o enumeración. |
| Propiedades inmutables y gestionadas por el servidor | ✘ | ✔ | 6.12. |
| Transiciones de `Incident.status` y de `Element.status` | ✘ | ✔ | 6.10 y 6.13. |
| Nodos existentes antes de relacionarlos | ✘ | ✔ | 6.2. |
| Sin ciclos en `DEPENDS_ON` | ✘ | ✔ | 6.3 y 6.9. |
| Sin relaciones duplicadas | ✘ | ✔ | Las restricciones de relación de Neo4j se aplican a propiedades de la relación, no a parejas de nodos (6.4). |
| Sin autorrelaciones | ✘ | ✔ | 6.5. |
| `CONNECTED_TO` única y del UUID menor al mayor | ✘ | ✔ | 4.2 y 6.7. |
| Nuevas `DEPENDS_ON` y `CONNECTED_TO` solo entre elementos activos | ✘ | ✔ | 6.6. |
| Cardinalidad e inmutabilidad de `OCCURRED_ON`; cardinalidad de `ASSIGNED_TO` | ✘ | ✔ | 4.5. |
| Asignaciones solo a técnicos activos y en incidentes `open` o `in_progress` | ✘ | ✔ | 6.11. |
| Eliminación física solo de incidentes `open` | ✘ | ✔ | 6.14. |

Las reglas que no garantiza Neo4j se comprueban también a posteriori con las auditorías de la sección 9.

### 6.1 Identificadores y valores únicos

| Propiedad | ¿Única? | Observaciones |
|---|:-:|---|
| `Element.id` | ✔ | UUID generado por el backend. |
| `Incident.id` | ✔ | UUID generado por el backend. |
| `Technician.id` | ✔ | UUID generado por el backend. |
| `Technician.email` | ✔, cuando está informado | Opcional; normalizado a minúsculas antes de guardarlo. |
| `Element.name` | **✘** | Pueden existir varios elementos con el mismo nombre. Se distinguen por `id`. |

Restricciones propuestas para cuando se autorice la implementación (**no se ejecutan en esta etapa**):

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

Cada restricción de unicidad crea además un índice de rango sobre la propiedad, lo que acelera las búsquedas. Una restricción de unicidad **no** exige que la propiedad exista. Por eso el backend debe asignar siempre el `id`, y por eso la restricción sobre `email` es compatible con que sea opcional.

Al crear o editar un técnico con `email`, el backend comprueba antes que no esté en uso para devolver un error claro. Si aun así la restricción de Neo4j rechaza la escritura, el backend traduce ese error a un mensaje de conflicto.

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

- Esta comprobación **no** se limita a 10 niveles ni filtra por `status`. Un ciclo de cualquier longitud, o uno que pase por elementos inactivos, sigue siendo un ciclo y reaparecería al reactivar esos elementos.
- Esta comprobación por sí sola **no** elimina los problemas de concurrencia. Solo es fiable dentro de la cola global de escritura (6.9).

### 6.4 Prevención de relaciones duplicadas

Entre dos nodos dados no puede existir más de una relación del mismo tipo con la misma dirección. Para crear relaciones se usa `MERGE` sobre la relación, con los nodos ya localizados mediante `MATCH`:

```cypher
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
MERGE (a)-[:DEPENDS_ON]->(b)
```

`MERGE` no es atómico ante escrituras concurrentes sin una restricción que lo respalde. Dentro de una instancia del backend, la cola global de escritura (6.9) evita que dos creaciones se ejecuten a la vez.

### 6.5 Prohibición de autorrelaciones

No se permite que un elemento se relacione consigo mismo:

- `(a)-[:DEPENDS_ON]->(a)`: prohibido.
- `(a)-[:CONNECTED_TO]->(a)`: prohibido.

El backend rechaza la operación cuando `fromId = toId`, antes de consultar la base de datos.

### 6.6 Elementos inactivos

Los elementos no se eliminan físicamente desde la aplicación (6.14). Se desactivan con `status = 'inactive'` (6.13).

| Operación | ¿Permitida sobre un elemento `inactive`? |
|---|---|
| Crear una nueva `DEPENDS_ON` en la que participe (como origen o destino) | **No** |
| Crear una nueva `CONNECTED_TO` en la que participe | **No** |
| Conservar sus `DEPENDS_ON`, `CONNECTED_TO` y `OCCURRED_ON` existentes al desactivarlo | **Sí**: la desactivación no elimina relaciones. |
| Eliminar una `DEPENDS_ON` o `CONNECTED_TO` en la que participe | **Sí**, como operación de limpieza, sin necesidad de reactivarlo (6.15). |
| Editar `name`, `kind`, `description` y `location` | **Sí**; se actualiza `updatedAt` (6.12). |
| Aparecer en una ruta del análisis de impacto | **No**: toda ruta con un elemento inactivo se excluye (7.3). |
| Ser el origen de un análisis de impacto | **No**: no se ejecuta y se devuelve una advertencia explícita (7.6). |
| Registrar un incidente sobre él (`OCCURRED_ON`) | **Sí**, como registro histórico. |
| Reactivarlo | **Sí** (6.13). |

### 6.7 `CONNECTED_TO`: una sola conexión por pareja

- Cada pareja de elementos tiene **una sola** relación `CONNECTED_TO`.
- Se almacena siempre **desde el UUID menor hacia el mayor** (orden lexicográfico).
- Solo se crea si **ambos elementos están activos**.
- Todas las lecturas usan el patrón sin dirección `-[:CONNECTED_TO]-`.
- Las relaciones guardadas en sentido contrario o duplicadas (por ejemplo, creadas manualmente desde la consola de AuraDB) se detectan con las auditorías A3 y A4 (sección 9).

### 6.8 Validación de valores

El backend valida antes de escribir:

- Los campos obligatorios están presentes y no vacíos (sección 3).
- `kind`, `Element.status`, `severity` e `Incident.status` pertenecen a sus listas de valores permitidos.
- `Technician.email`, si se informa, se normaliza (3.3), tiene un formato válido y no está en uso por otro técnico.
- Los tipos de datos son los esperados (por ejemplo, `Technician.active` es Boolean).
- El cliente no envía propiedades inmutables ni gestionadas por el servidor (6.12); si las envía, se rechaza la petición.

### 6.9 Concurrencia: cola global de escritura

#### El riesgo

Muchas reglas de integridad son una **lectura seguida de una escritura**: comprobar ciclos, comprobar duplicados, comprobar que un elemento está activo, comprobar el estado de un incidente, etc. Con el aislamiento por defecto de Neo4j (*read committed*), una transacción no ve las escrituras de otra hasta que se confirman. Ejemplo con `DEPENDS_ON`:

```
Estado inicial:   B → C        D → A

Solicitud 1: crear A → B. Comprueba si B llega a A: B → C... no. Crea A → B.
Solicitud 2: crear C → D. Comprueba si D llega a C: D → A... no (A → B aún no está confirmada). Crea C → D.

Resultado:        A → B → C → D → A   (ciclo)
```

Ambas comprobaciones fueron correctas en su momento, pero el resultado combinado forma un ciclo. Las transacciones modifican nodos **distintos**, así que ni una transacción ordinaria ni el bloqueo de los extremos de cada relación lo impiden. Situaciones parecidas pueden darse entre operaciones distintas. Por ejemplo, crear una `DEPENDS_ON` hacia un elemento que se está desactivando en ese mismo momento, o asignar dos técnicos a la vez al mismo incidente. **Ninguna comprobación previa, por sí sola, elimina estos problemas.**

#### Decisión

En la primera versión, el backend usa **una única cola serializada de escritura**, local al proceso, para **todas** las operaciones que modifican el grafo. En cada momento hay como máximo **una** escritura en curso.

| Ámbito | Operaciones que pasan por la cola |
|---|---|
| `Element` | Crear, modificar, desactivar y reactivar. |
| `DEPENDS_ON` | Crear y eliminar. |
| `CONNECTED_TO` | Crear y eliminar. |
| `Incident` | Crear (con su `OCCURRED_ON`), modificar, cambiar de estado y eliminar (solo en `open`). |
| `ASSIGNED_TO` | Asignar, reasignar y desasignar. |
| `Technician` | Crear, modificar, desactivar y reactivar. |

Las **operaciones de lectura** (consultas, listados, análisis de impacto y auditorías) **no pasan por la cola** y se ejecutan de forma independiente. Solo ven datos ya confirmados, así que nunca observan una escritura a medias.

#### Ciclo de cada escritura

| Paso | Acción |
|---|---|
| 1 | La solicitud se valida sintácticamente (campos, tipos, valores permitidos) **antes** de entrar en la cola, para no ocuparla con peticiones inválidas. |
| 2 | La solicitud espera su turno en la cola. |
| 3 | Se abre **una transacción de escritura** de Neo4j (`executeWrite`) y, dentro de ella, se aplican las validaciones que dependen del estado del grafo: existencia de nodos, estados, ciclos, duplicados, cardinalidades, unicidad de `email`, etc. |
| 4 | Si todas las validaciones se cumplen, se aplica la escritura en esa misma transacción y se confirma. Si alguna falla, la transacción se revierte. |
| 5 | **Se libera la cola**, haya terminado bien o mal (por ejemplo, en un bloque `finally`). |

Ejemplo concreto, la creación de `DEPENDS_ON` A → B:

1. Validar los elementos: ambos existen y son distintos.
2. Comprobar que ambos están activos.
3. Comprobar que no se genera un ciclo (6.3).
4. Crear la relación con `MERGE` dentro de la transacción.
5. Liberar la cola.

Toda escritura que consta de varios pasos, como reasignar (eliminar y crear) o crear un incidente con su `OCCURRED_ON`, se ejecuta en **una única transacción** para que sea atómica.

#### Recomendaciones de implementación

- **Tiempo máximo por transacción:** se recomienda configurar un *timeout* en la transacción del driver, para que una escritura bloqueada no detenga la cola indefinidamente.
- **Reintentos:** `executeWrite` reintenta automáticamente ante errores transitorios. La cola se mantiene ocupada durante los reintentos.
- **Rendimiento:** serializar todas las escrituras limita su rendimiento, pero en el volumen académico previsto es irrelevante y simplifica mucho el razonamiento sobre la integridad.

#### Alcance y límites de la garantía

- La cola es **local al proceso**: garantiza la serialización **únicamente dentro de una instancia** del backend.
- Si en el futuro se despliegan **varias instancias**, cada una tendría su propia cola y las carreras descritas volverían a ser posibles. Sería necesaria una **coordinación distribuida de escrituras**, por ejemplo: un bloqueo distribuido compartido entre instancias, una cola externa con un único consumidor, o una única instancia dedicada a las escrituras. Esa decisión queda fuera del alcance de la primera versión.
- La cola no protege contra escrituras hechas directamente en la base de datos, fuera del backend. Para detectarlas se usan las auditorías (sección 9).

### 6.10 Ciclo de vida de los incidentes

**Transiciones permitidas** (las únicas válidas en la primera versión):

```
open ──► in_progress ──► resolved ──► closed
```

| Desde | Hacia | Efecto adicional |
|---|---|---|
| — (creación) | `open` | El servidor asigna `reportedAt` y `updatedAt` con `datetime()`. |
| `open` | `in_progress` | Se actualiza `updatedAt`. |
| `in_progress` | `resolved` | El servidor asigna `resolvedAt` y actualiza `updatedAt`. |
| `resolved` | `closed` | `resolvedAt` **se conserva** sin cambios; se actualiza `updatedAt`. |

**No permitido en la primera versión:**

- Retrocesos (por ejemplo, `resolved → in_progress`).
- Reapertura (`resolved` o `closed → open`).
- Saltos de estado (por ejemplo, `open → resolved`).
- Transiciones al mismo estado.
- Modificar `reportedAt` o `resolvedAt` manualmente.
- Cambiar el elemento asociado mediante `OCCURRED_ON` (4.3).
- Nuevos estados.

El backend comprueba el estado actual y aplica el cambio **en la misma transacción**, condicionando la escritura al estado esperado:

```cypher
// Ilustrativa: transición in_progress → resolved
MATCH (i:Incident {id: $incidentId})
WHERE i.status = 'in_progress'
SET i.status = 'resolved',
    i.resolvedAt = datetime(),
    i.updatedAt = datetime()
RETURN i.id AS id
```

Si la consulta no devuelve filas, el incidente no existe o no estaba en el estado de origen requerido, y el backend rechaza la transición. Para distinguir ambos casos, se consulta antes el estado dentro de la misma transacción.

**Resumen de operaciones por estado del incidente:**

| Operación | `open` | `in_progress` | `resolved` | `closed` |
|---|:-:|:-:|:-:|:-:|
| Editar `title`, `description`, `severity` | ✔ | ✔ | ✘ | ✘ |
| Asignar, reasignar o desasignar técnico | ✔ | ✔ | ✘ | ✘ |
| Avanzar al siguiente estado | ✔ | ✔ | ✔ | — |
| Eliminar físicamente | ✔ | ✘ | ✘ | ✘ |

### 6.11 Asignación de técnicos

| Operación | Regla |
|---|---|
| Asignar un incidente sin técnico | Permitido si el incidente está en `open` o `in_progress` y el técnico está **activo**. |
| Reasignar a otro técnico | Mismas condiciones. La `ASSIGNED_TO` anterior se elimina y la nueva se crea **en la misma transacción**. |
| Desasignar | Permitido si el incidente está en `open` o `in_progress`. |
| Cualquier cambio de asignación en `resolved` o `closed` | **No permitido.** |
| Asignar a un técnico `active = false` | **No permitido.** |
| Desactivar un técnico con incidentes asignados | Permitido. Sus `ASSIGNED_TO` existentes **se conservan**, también en incidentes `open` o `in_progress`. |
| Dos técnicos asignados a la vez al mismo incidente | **No permitido** (cardinalidad 0..1). |

Toda asignación, reasignación o desasignación actualiza `Incident.updatedAt` con `datetime()` en la misma transacción.

```cypher
// Asignación o reasignación (ilustrativa; no se ejecuta en esta etapa)
MATCH (i:Incident {id: $incidentId})
WHERE i.status IN ['open', 'in_progress']
MATCH (t:Technician {id: $technicianId})
WHERE t.active = true
OPTIONAL MATCH (i)-[old:ASSIGNED_TO]->(:Technician)
DELETE old
MERGE (i)-[:ASSIGNED_TO]->(t)
SET i.updatedAt = datetime()
```

```cypher
// Desasignación (ilustrativa; no se ejecuta en esta etapa)
MATCH (i:Incident {id: $incidentId})-[r:ASSIGNED_TO]->(:Technician)
WHERE i.status IN ['open', 'in_progress']
DELETE r
SET i.updatedAt = datetime()
```

Si la consulta no devuelve filas, alguna condición no se cumplió y no se modificó nada. Para devolver un error preciso (incidente inexistente, estado no válido, técnico inexistente o inactivo), el backend comprueba esas condiciones por separado dentro de la misma transacción.

### 6.12 Propiedades editables

| Nodo | Editables por el usuario | Inmutables | Gestionadas por el servidor | Mediante operaciones específicas |
|---|---|---|---|---|
| `Element` | `name`, `kind`, `description`, `location`, **tanto si está activo como inactivo** | `id`, `createdAt` | `updatedAt` | `status` (desactivar o reactivar, 6.13) |
| `Incident` | `title`, `description`, `severity`, **solo en `open` o `in_progress`** | `id`, `reportedAt`, `OCCURRED_ON` | `resolvedAt`, `updatedAt` | `status` (transiciones, 6.10) |
| `Technician` | `name`, `specialty`, `email` | `id` | — | `active` (desactivar o reactivar, 6.13) |

Reglas comunes:

- La operación de edición **no** acepta propiedades inmutables, gestionadas por el servidor o administradas por operaciones específicas. Si la petición las incluye, se rechaza.
- Toda edición de `Element`, activo o inactivo, actualiza `Element.updatedAt`. Editar un elemento inactivo no lo reactiva ni permite crear relaciones nuevas sobre él.
- `Incident.updatedAt` se actualiza en toda modificación significativa: edición de campos descriptivos, cambio de estado y asignación, reasignación o desasignación de técnico.
- Todas las fechas `updatedAt` las genera el servidor con `datetime()`.
- Editar `kind` no altera las relaciones del elemento.
- Editar `Technician.email` aplica la misma normalización, validación y comprobación de unicidad que al crearlo.

### 6.13 Desactivación y reactivación

`Element.status` y `Technician.active` solo cambian mediante estas operaciones, nunca mediante una edición general.

#### Elementos

| Operación | Transición | Condiciones y efectos |
|---|---|---|
| Desactivar | `active → inactive` | Conserva todas sus relaciones. Actualiza `updatedAt`. Se permite aunque tenga incidentes pendientes (ver a continuación). |
| Reactivar | `inactive → active` | Conserva todas sus relaciones. Actualiza `updatedAt`. Requiere la verificación descrita más abajo. |

Una operación sobre un elemento que ya está en el estado de destino se rechaza como transición no válida.

**Desactivación con incidentes pendientes.** Un elemento puede desactivarse aunque tenga incidentes en `open` o `in_progress` asociados mediante `OCCURRED_ON`. En ese caso:

- La respuesta de la operación incluye una **advertencia** con el número de incidentes pendientes asociados.
- Los incidentes, su estado, sus asignaciones y su `OCCURRED_ON` **no se modifican ni se eliminan** automáticamente. Siguen su ciclo de vida normal.

```cypher
// Recuento de incidentes pendientes, dentro de la transacción de desactivación
MATCH (e:Element {id: $elementId})
RETURN COUNT {
  (i:Incident)-[:OCCURRED_ON]->(e)
  WHERE i.status IN ['open', 'in_progress']
} AS pendingIncidents
```

**Verificación antes de reactivar.** Dentro de la transacción de escritura (en la cola global), el backend comprueba:

1. Que el elemento existe y está `inactive`.
2. Que el elemento **no forma parte de un ciclo** de `DEPENDS_ON`.

```cypher
MATCH (e:Element {id: $elementId})
RETURN e.status AS status,
       EXISTS { MATCH (e)-[:DEPENDS_ON*1..]->(e) } AS inCycle
```

Mientras todas las escrituras pasen por el backend, la comprobación 2 nunca debería fallar: la detección de ciclos (6.3) no filtra por estado, así que tampoco se crean ciclos a través de elementos inactivos. Es una **defensa adicional** ante escrituras externas. Si detecta un ciclo, la reactivación se rechaza y el caso debe revisarse con las auditorías (sección 9).

**Advertencia en la respuesta.** Al reactivar un elemento, sus relaciones conservadas **vuelven a participar en las consultas**, en concreto en el análisis de impacto, siempre que los demás elementos implicados también estén activos. Una dependencia conservada `A → X → F` vuelve a contar en cuanto X se reactiva, si A y F también están activos. La respuesta de la operación debe incluir una advertencia explícita con el número de relaciones `DEPENDS_ON` (entrantes y salientes) y `CONNECTED_TO` que conserva el elemento, para que el usuario sepa que pueden cambiar los resultados de futuros análisis.

#### Técnicos

| Operación | Transición | Efectos |
|---|---|---|
| Desactivar | `true → false` | Conserva sus `ASSIGNED_TO`. Deja de admitir asignaciones nuevas. |
| Reactivar | `false → true` | Vuelve a admitir asignaciones nuevas en incidentes `open` o `in_progress`. |

### 6.14 Eliminación

| Nodo | Política | Detalle |
|---|---|---|
| `Element` | **Solo baja lógica** desde la aplicación | Se desactiva (`status = 'inactive'`). No existe operación de eliminación física. |
| `Technician` | **Solo baja lógica** desde la aplicación | Se desactiva (`active = false`). No existe operación de eliminación física. |
| `Incident` | **Eliminación física solo en `open`** | Pensada para corregir registros erróneos que aún no han empezado a atenderse. Los incidentes `in_progress`, `resolved` y `closed` **no se eliminan** y conservan su historial. |

Eliminar un incidente `open` borra también sus relaciones `OCCURRED_ON` y `ASSIGNED_TO`, pero nunca el elemento ni el técnico:

```cypher
// Ilustrativa: eliminación de un incidente en estado open
MATCH (i:Incident {id: $incidentId})
WHERE i.status = 'open'
DETACH DELETE i
RETURN count(*) AS deleted
```

Si `deleted = 0`, el incidente no existe o no está en `open`, y el backend rechaza la operación.

> Como `OCCURRED_ON` es inmutable, la eliminación en `open` es la vía para corregir un incidente registrado sobre el elemento equivocado: se elimina y se registra de nuevo. Una vez en `in_progress`, ya no es posible.

### 6.15 Eliminación de relaciones entre elementos

La eliminación de relaciones es una **operación de limpieza del grafo**. Se permite **aunque alguno de los elementos, o ambos, esté inactivo**, sin necesidad de reactivarlo. Esto no contradice la conservación de relaciones al desactivar (6.6): desactivar nunca elimina relaciones de forma automática, pero el usuario puede eliminarlas explícitamente.

| Operación | Condiciones |
|---|---|
| Eliminar `DEPENDS_ON` A → B | La relación debe existir. No se exige que A ni B estén activos. Pasa por la cola global. Eliminar una dependencia no puede crear ciclos. |
| Eliminar `CONNECTED_TO` entre A y B | La relación debe existir. No se exige que A ni B estén activos. Se localiza con el patrón sin dirección. Pasa por la cola global. |

```cypher
// Ilustrativa: eliminación de una conexión, sin importar la dirección almacenada
MATCH (a:Element {id: $idA})-[r:CONNECTED_TO]-(b:Element {id: $idB})
DELETE r
RETURN count(r) AS deleted
```

Si la consulta devuelve `deleted = 0`, la relación no existe y el backend responde con un error de recurso no encontrado.

---

## 7. Estrategia de análisis de impacto

Sin cambios de comportamiento respecto a v0.2, salvo la corrección del criterio de truncamiento (7.5).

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

- **Todos** los nodos de cada ruta, incluidos el elemento que falla y el dependiente, deben tener `status = 'active'`.
- Un elemento `inactive` no aparece como afectado.
- Un elemento `inactive` **corta la propagación**: si A → X → F y X está inactivo, esa ruta no cuenta y A solo aparecerá si llega a F por otra ruta íntegramente activa.
- Si el propio F está inactivo, el análisis **no se ejecuta** (7.6).

### 7.4 Límite de profundidad: 10 niveles

El recorrido se limita a **10 relaciones `DEPENDS_ON`** (`*1..10`).

**Motivos:**

1. **Coste acotado.** `*1..` sin límite enumera todas las rutas posibles antes de calcular el mínimo. En grafos con muchas rutas alternativas (estructuras en "diamante"), el número de rutas crece de forma combinatoria con la profundidad.
2. **Profundidad realista.** Las cadenas de dependencia de una infraestructura típica rara vez superan unos pocos niveles. Diez da un margen amplio.
3. **Protección ante errores de datos.** Si llegara a existir un ciclo, el límite garantiza que la consulta termine con un coste acotado.
4. **Previsibilidad.** El tiempo de respuesta se mantiene estable, lo que importa en AuraDB Free.

### 7.5 Detección de truncamiento

#### Definiciones

- **Ruta activa:** ruta de `DEPENDS_ON` en la que **todos** los nodos, incluidos los extremos, tienen `status = 'active'`.
- **Distancia mínima** `d(X)` de un elemento X hasta F: longitud de la ruta activa **más corta** de X a F.
- La consulta principal (8.1) devuelve exactamente los elementos con `1 ≤ d(X) ≤ 10`. El análisis está **truncado** si existe algún elemento activo con `d(X) > 10`, porque ese elemento es un dependiente que no aparece en el resultado.

#### Por qué no basta una ruta de 11 saltos (corrección respecto a v0.2)

La versión anterior marcaba el análisis como truncado si existía **cualquier** ruta activa de 11 saltos hasta F. Ese criterio da **falsos positivos**: un elemento puede tener una ruta de 11 saltos y, a la vez, otra más corta.

```
X ─► A1 ─► A2 ─► ... ─► A10 ─► F      (11 saltos)
X ─► B1 ─► F                         (2 saltos)
```

Aquí `d(X) = 2`: X ya aparece en el resultado y nada queda fuera. Sin embargo, el criterio anterior habría marcado el análisis como truncado.

#### Criterio correcto

El análisis está truncado **si y solo si existe al menos un elemento activo X con `d(X) = 11` exactamente**. Es decir, un X que cumple las tres condiciones:

1. Existe una ruta de X a F de exactamente **11** relaciones `DEPENDS_ON`.
2. **Todos** los nodos de esa ruta están activos.
3. **No** existe ninguna ruta activa de entre **1 y 10** relaciones de X a F.

**Por qué basta con buscar `d(X) = 11` y no `d(X) ≥ 11`:** si algún elemento Y tiene `d(Y) > 11`, tomemos una de sus rutas activas más cortas hasta F. El nodo situado a 11 saltos de F en esa ruta tiene distancia mínima exactamente 11: toda porción final de una ruta más corta es también una ruta más corta, y todos sus nodos son activos. Por tanto:

```
existe Y con d(Y) > 10   ⇔   existe X con d(X) = 11
```

El criterio no produce falsos positivos (X con `d(X) = 11` no está en el resultado) ni falsos negativos (todo dependiente omitido implica un X con `d(X) = 11`).

#### Consulta propuesta

```cypher
MATCH (failed:Element {id: $elementId})
RETURN EXISTS {
  // Condiciones 1 y 2: ruta activa de exactamente 11 saltos desde un candidato
  MATCH path = (candidate:Element)-[:DEPENDS_ON*11]->(failed)
  WHERE all(n IN nodes(path) WHERE n.status = 'active')
    // Condición 3: el candidato no alcanza F por ninguna ruta activa de 1 a 10 saltos
    AND NOT EXISTS {
      MATCH shorter = (candidate)-[:DEPENDS_ON*1..10]->(failed)
      WHERE all(m IN nodes(shorter) WHERE m.status = 'active')
    }
} AS truncated
```

**Funcionamiento:**

| Parte | Función |
|---|---|
| `MATCH (failed:Element {id: $elementId})` | Localiza F por parámetro. La comprobación previa (7.6) ya garantiza que existe y está activo. |
| `(candidate:Element)-[:DEPENDS_ON*11]->(failed)` | Enumera candidatos con una ruta de exactamente 11 saltos hasta F (condición 1). |
| `all(n IN nodes(path) WHERE n.status = 'active')` | Exige que la ruta de 11 saltos sea activa (condición 2). |
| `NOT EXISTS { ... *1..10 ... }` | Descarta al candidato si también alcanza F por una ruta activa más corta, es decir, si ya está en el resultado (condición 3). |
| `EXISTS { ... }` externo | Devuelve `true` en cuanto encuentra el **primer** candidato que cumple las tres condiciones, sin seguir enumerando. |

**Coste y alternativa equivalente.** La subconsulta interior se evalúa para cada ruta candidata de 11 saltos, lo que es aceptable para el volumen académico previsto. Como la consulta principal ya devuelve el conjunto de elementos con `d(X) ≤ 10`, el backend puede, opcionalmente, pasar esos `id` como parámetro y sustituir la condición 3 por `NOT candidate.id IN $withinLimitIds`. Esta variante es equivalente **solo** si ambas consultas se ejecutan en la **misma transacción de lectura**, para que vean el mismo estado del grafo.

#### Interpretación

| `truncated` | Significado | Presentación |
|---|---|---|
| `false` | Ningún elemento activo tiene `d(X) > 10`. El resultado incluye **todos** los dependientes activos registrados. | Resultado completo. |
| `true` | Al menos un elemento activo depende de F a una distancia mínima mayor que 10 y **no** aparece en el resultado. | El resultado se informa como **parcial**, con una advertencia explícita. Nunca se presenta como completo. |

### 7.6 Casos de respuesta del análisis

```cypher
MATCH (e:Element {id: $elementId})
RETURN e.status AS status
```

| Caso | Condición | Comportamiento |
|---|---|---|
| **Elemento inexistente** | La consulta previa no devuelve filas. | No se ejecuta el análisis. Error de recurso no encontrado, **distinto** de un resultado vacío. |
| **Elemento inactivo** | `status = 'inactive'`. | No se ejecuta el análisis. **Advertencia explícita** de que el elemento no forma parte de la infraestructura vigente. |
| **Elemento activo sin dependientes** | El análisis devuelve cero filas. | **Resultado válido** con cero elementos afectados (`truncated = false`). |
| **Elemento activo con dependientes** | El análisis devuelve una o más filas. | Lista de afectados con la indicación de `truncated`. |

### 7.7 Qué no se considera

- **`CONNECTED_TO` no se recorre.** Que dos elementos estén conectados no implica que uno necesite al otro para funcionar.
- **Los elementos requeridos por F no se consideran afectados.**
- **El estado de otros incidentes no modifica el cálculo.**

### 7.8 Naturaleza de los resultados

Los resultados representan un **impacto potencial** calculado a partir de las **dependencias registradas** entre **elementos activos**, hasta un máximo de 10 niveles. No confirman que los elementos estén efectivamente fallando. Una dependencia no registrada no aparecerá en el análisis.

El análisis es una **lectura**: no pasa por la cola de escritura. Si se ejecuta mientras se confirma una escritura, refleja el estado confirmado en ese momento.

---

## 8. Consultas Cypher del análisis

El análisis consta de tres consultas de **solo lectura**, que el backend ejecuta en este orden:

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
| `(failed:Element {id: $elementId})` | Localiza el elemento que falla mediante un **parámetro**. |
| `-[:DEPENDS_ON*1..10]->` | Ruta de 1 a 10 saltos **hacia** el elemento que falla. Desde F, equivale a recorrer las dependencias en sentido inverso. |
| `WHERE all(n IN nodes(path) ...)` | Descarta cualquier ruta que pase por un elemento inactivo. |
| `WITH dependent, min(length(path)) AS depth` | Agrupa por elemento y conserva la menor distancia. |
| `CASE ... END AS impactType` | Clasifica el impacto como `direct` (1) o `indirect` (2–10). |
| `ORDER BY depth, name` | Ordena por cercanía a la falla y después por nombre. Como `name` no es único, el cliente debe identificar los elementos por `id`. |

### 8.2 Resultado que devuelve el backend

Cuando el análisis se ejecuta, la respuesta debe incluir como mínimo:

- El identificador del elemento analizado.
- La lista de elementos afectados (`id`, `name`, `kind`, `depth`, `impactType`).
- El límite de profundidad aplicado (10).
- La indicación de truncamiento (`truncated`) y, si es `true`, una advertencia de resultado parcial.

El formato exacto de la respuesta HTTP se definirá en una etapa posterior (11.3).

---

## 9. Auditorías de integridad

### 9.1 Propósito y forma de ejecución

Las reglas que Neo4j no garantiza dependen de que todas las escrituras pasen por el backend. Las auditorías comprueban a posteriori que el grafo las cumple, y detectan datos introducidos por cargas iniciales, importaciones o modificaciones manuales.

- Se implementarán como **scripts de solo lectura** del backend, ejecutables **manualmente** (por ejemplo, mediante un script de npm, como `db:check`). **Todavía no se crean.**
- Usarán exclusivamente consultas de lectura y transacciones de lectura (`executeRead`). **Nunca corrigen datos**: solo informan.
- No pasan por la cola de escritura.
- Devolverán un código de salida distinto de cero si encuentran alguna inconsistencia, y mostrarán solo identificadores (`id`), nunca credenciales.

### 9.2 Cuándo ejecutarlas

| Momento | Motivo |
|---|---|
| Después de cargar los datos iniciales | Verificar que la carga respeta todas las reglas. |
| Después de cada importación | Las importaciones pueden no pasar por las validaciones habituales. |
| Ante sospechas de inconsistencia | Por ejemplo, resultados de impacto inesperados o errores al reactivar. |
| Antes de la demostración final | Asegurar que los datos de la demostración son coherentes. |

### 9.3 Catálogo de comprobaciones

Cada consulta devuelve las filas que **incumplen** la regla. Un resultado vacío significa que la comprobación se supera. En las comprobaciones de valores enumerados se usa `coalesce(... IN [...], false)`, porque en Cypher `null IN [...]` devuelve `null`, y sin `coalesce` una propiedad ausente pasaría la comprobación sin ser detectada. Las comprobaciones de datos obligatorios y de tipos usan expresiones de predicado de tipo (`IS :: <TIPO>`), disponibles en Neo4j 5.9 o superior; la instancia actual es 5.27.

#### A1. Ciclos de dependencias

```cypher
MATCH (e:Element)
WHERE EXISTS { MATCH (e)-[:DEPENDS_ON*1..]->(e) }
RETURN e.id AS id
```

#### A2. `DEPENDS_ON` duplicadas

```cypher
MATCH (a:Element)-[r:DEPENDS_ON]->(b:Element)
WITH a, b, count(r) AS total
WHERE total > 1
RETURN a.id AS fromId, b.id AS toId, total
```

#### A3. `CONNECTED_TO` duplicadas (en cualquier dirección)

```cypher
MATCH (a:Element)-[r:CONNECTED_TO]-(b:Element)
WHERE a.id < b.id
WITH a, b, count(r) AS total
WHERE total > 1
RETURN a.id AS idA, b.id AS idB, total
```

#### A4. `CONNECTED_TO` con dirección no canónica

```cypher
MATCH (a:Element)-[:CONNECTED_TO]->(b:Element)
WHERE a.id >= b.id
RETURN a.id AS fromId, b.id AS toId
```

#### A5. Autorrelaciones

```cypher
MATCH (e:Element)-[r:DEPENDS_ON|CONNECTED_TO]->(e)
RETURN e.id AS id, type(r) AS relationship
```

#### A6. Cardinalidades de `OCCURRED_ON` y `ASSIGNED_TO`

```cypher
MATCH (i:Incident)
WITH i,
     COUNT { (i)-[:OCCURRED_ON]->(:Element) } AS elements,
     COUNT { (i)-[:ASSIGNED_TO]->(:Technician) } AS technicians
WHERE elements <> 1 OR technicians > 1
RETURN i.id AS id, elements, technicians
```

#### A7. Relaciones entre etiquetas incorrectas

```cypher
MATCH (a)-[r:DEPENDS_ON|CONNECTED_TO|OCCURRED_ON|ASSIGNED_TO]->(b)
WHERE NOT (
     (type(r) IN ['DEPENDS_ON', 'CONNECTED_TO'] AND a:Element AND b:Element)
  OR (type(r) = 'OCCURRED_ON' AND a:Incident AND b:Element)
  OR (type(r) = 'ASSIGNED_TO' AND a:Incident AND b:Technician)
)
RETURN elementId(r) AS relationshipId, type(r) AS relationship
```

#### A8. Datos obligatorios y tipos de `Element`

```cypher
MATCH (e:Element)
WHERE NOT e.id IS :: STRING NOT NULL
   OR NOT e.name IS :: STRING NOT NULL
   OR NOT coalesce(e.kind IN ['server', 'router', 'switch', 'computer', 'database',
                              'application', 'service', 'firewall', 'access_point',
                              'storage', 'other'], false)
   OR NOT coalesce(e.status IN ['active', 'inactive'], false)
   OR NOT e.createdAt IS :: ZONED DATETIME NOT NULL
   OR NOT e.updatedAt IS :: ZONED DATETIME NOT NULL
RETURN e.id AS id
```

#### A9. Datos obligatorios, tipos y coherencia de estado de `Incident`

```cypher
MATCH (i:Incident)
WHERE NOT i.id IS :: STRING NOT NULL
   OR NOT i.title IS :: STRING NOT NULL
   OR NOT coalesce(i.severity IN ['low', 'medium', 'high', 'critical'], false)
   OR NOT coalesce(i.status IN ['open', 'in_progress', 'resolved', 'closed'], false)
   OR NOT i.reportedAt IS :: ZONED DATETIME NOT NULL
   OR NOT i.updatedAt IS :: ZONED DATETIME NOT NULL
   // resolvedAt debe existir solo en resolved o closed
   OR (i.status IN ['resolved', 'closed']) <> (i.resolvedAt IS :: ZONED DATETIME NOT NULL)
RETURN i.id AS id
```

#### A10. Datos obligatorios, tipos y `email` de `Technician`

```cypher
MATCH (t:Technician)
WHERE NOT t.id IS :: STRING NOT NULL
   OR NOT t.name IS :: STRING NOT NULL
   OR NOT t.active IS :: BOOLEAN NOT NULL
   OR (t.email IS NOT NULL AND t.email <> toLower(trim(t.email)))
RETURN t.id AS id
```

#### A11. `id` duplicados

Necesaria mientras no existan las restricciones de unicidad (por ejemplo, tras una importación previa a crearlas).

```cypher
CALL {
  MATCH (n:Element)    RETURN 'Element' AS label, n.id AS id
  UNION ALL
  MATCH (n:Incident)   RETURN 'Incident' AS label, n.id AS id
  UNION ALL
  MATCH (n:Technician) RETURN 'Technician' AS label, n.id AS id
}
WITH label, id, count(*) AS total
WHERE total > 1
RETURN label, id, total
```

#### A12. `email` duplicados

```cypher
MATCH (t:Technician)
WHERE t.email IS NOT NULL
WITH toLower(trim(t.email)) AS email, collect(t.id) AS ids
WHERE size(ids) > 1
RETURN email, ids
```

> A1 recorre rutas sin límite de profundidad y su coste crece con el tamaño del grafo. Es aceptable para el volumen académico previsto y para una ejecución manual.
>
> A12 devuelve correos electrónicos. Su salida debe tratarse como dato personal y no compartirse fuera del equipo.

---

## 10. Consideraciones y limitaciones

1. **Resultados limitados a 10 niveles.** Los dependientes con distancia mínima mayor que 10 no se listan. Su existencia se detecta de forma exacta y se informa (7.5), pero no se enumeran.
2. **Coste residual del recorrido.** Incluso con el límite, en grafos muy densos el número de rutas hasta 10 saltos puede ser alto. La consulta de truncamiento se detiene en el primer candidato válido, pero si no existe ninguno debe explorar todas las rutas candidatas de 11 saltos y, para cada una, comprobar si hay una ruta más corta. La alternativa con `$withinLimitIds` (7.5) reduce ese coste.
3. **Concurrencia limitada a una instancia.** La cola global (6.9) solo serializa las escrituras dentro de un único proceso del backend. No cubre escrituras externas ni despliegues con varias instancias.
4. **Escrituras serializadas.** Todas las escrituras se ejecutan de una en una. Una transacción lenta retrasa a las siguientes, de ahí la recomendación de un tiempo máximo por transacción. Los valores concretos de límites y tiempos se fijarán en una etapa posterior (11.3).
5. **Integridad aplicada por el backend.** Salvo la unicidad de `id` y de `email`, las reglas solo se cumplen si **todas** las escrituras pasan por el backend. Las auditorías (sección 9) permiten detectar incumplimientos, pero no impedirlos ni corregirlos.
6. **Restricciones de Enterprise no verificadas.** No se ha comprobado qué restricciones de existencia o de tipo admite la instancia de AuraDB Free.
7. **Serialización de fechas.** Los valores `DateTime` exigen conversión explícita a ISO 8601 en el backend antes de enviarlos por JSON.
8. **Impacto de sí o no.** El modelo no distingue entre dependencias críticas y degradables. Todo dependiente activo se considera potencialmente afectado.
9. **Ciclo de vida rígido.** Sin reapertura ni retrocesos, un incidente que ya pasó de `open` no puede corregirse ni eliminarse.
10. **AuraDB Free.** La instancia de desarrollo tiene límites de nodos y relaciones propios del plan gratuito. No deben ser un problema para el volumen académico previsto.

---

## 11. Decisiones pendientes

### 11.1 Resueltas en v0.3

| Cuestión (pendiente en v0.2) | Decisión | Sección |
|---|---|---|
| ¿Qué escrituras pasan por la cola? | Todas las que modifican el grafo, con una única cola global local al proceso. | 6.9 |
| Unicidad de `Element.name` | No es único. | 6.1 |
| Asignaciones en incidentes `resolved` o `closed` | No se permiten cambios de asignación. | 6.11 |
| Propiedades editables | Definidas por nodo; `Incident` incorpora `updatedAt`. | 6.12 |
| Reactivación de elementos | Permitida, con verificación previa y advertencia. | 6.13 |
| Eliminación física | Solo de incidentes `open`; `Element` y `Technician` solo con baja lógica. | 6.14 |
| Ejecución de las auditorías | Manual, mediante scripts de lectura, en los cuatro momentos definidos. | 9 |

#### Cerradas en la revisión final de v0.3

| Cuestión | Decisión | Sección |
|---|---|---|
| Edición de elementos inactivos | Se permite editar `name`, `kind`, `description` y `location`, actualizando `updatedAt`. Siguen sin admitir relaciones nuevas. | 6.6, 6.12 |
| Eliminación de relaciones con elementos inactivos | Se permite, como operación de limpieza, sin reactivar los elementos y a través de la cola global. | 6.15 |
| Desactivación con incidentes pendientes | Se permite, con advertencia y sin modificar los incidentes ni sus relaciones. | 6.13 |
| `Incident.updatedAt` en asignaciones | Se actualiza al asignar, reasignar y desasignar, además de en ediciones y cambios de estado. | 3.2, 6.11 |
| Propiedades de las relaciones | Ninguna en la versión inicial; solo se reconsiderará si una funcionalidad concreta lo requiere. | 4 |
| Criterio de truncamiento | Existe un elemento activo con distancia mínima exactamente 11 hasta F. | 7.5 |

### 11.2 Abiertas (decisiones de modelo)

**Ninguna.** El modelo de datos queda cerrado para la primera versión.

#### Verificaciones al inicio de la implementación

No son decisiones de diseño, sino comprobaciones técnicas que se harán al comenzar la implementación, cuando se autorice:

| # | Verificación | Observación |
|---|---|---|
| 1 | Qué restricciones de existencia y de tipo admite la instancia de AuraDB Free. | Requiere autorización para ejecutar sentencias de esquema. El diseño no depende del resultado (6.0). |
| 2 | Crear las restricciones de unicidad (6.1) **antes** de cargar datos. | Si se cargan datos antes, las auditorías A11 y A12 pasan a ser imprescindibles tras la carga. |

### 11.3 Para etapas posteriores

| Cuestión | Observación |
|---|---|
| Límites y tiempos máximos de la cola de escritura | Número máximo de solicitudes en espera, tiempo máximo de espera, tiempo máximo por transacción y comportamiento cuando la cola está llena (6.9). |
| Contrato de respuestas HTTP | Incluye los casos de 7.6, la advertencia de truncamiento (8.2) y las advertencias de reactivación y de desactivación con incidentes pendientes (6.13). |
| Formato definitivo de errores de la API | Debe cubrir validación, recurso no encontrado, conflicto (`email` duplicado, ciclo, transición no válida) y errores internos. |
| Autorización y permisos | Solo si se incorporan. Afectaría a quién puede desactivar, reactivar o eliminar. |
| Configuración de despliegue | Si implica varias instancias del backend, exigiría coordinación distribuida de escrituras (6.9). |
| Política de respaldos | Especialmente relevante porque la eliminación de incidentes `open` es física e irreversible. |

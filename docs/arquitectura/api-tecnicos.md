# API de técnicos

## Objetivo y alcance

Administración de `Technician`: registrar, consultar, listar, **editar**, desactivar y reactivar. La usan la asignación de incidentes (`ASSIGNED_TO`, ver `api-incidentes.md`) y la interfaz de administración de técnicos (`technicians-ui.md`). Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.3, 6.1, 6.8, 6.11, 6.12, 6.13, 6.14 y 9.3 A10/A12).

Fuera de alcance:

- **Eliminación física**: el modelo la prohíbe (6.14). No hay `DELETE`.

**Estado de verificación:**

- Registro, consulta, listado, desactivar y reactivar: probados con dobles de Neo4j y **validados contra AuraDB** (`MapaTI-Development`, Neo4j 5.27-aura) el 2026-12-06, mediante la API real con datos temporales eliminados al terminar (ver «Validación en AuraDB»).
- **`PATCH` (edición):** probado con dobles de Neo4j y **validado contra AuraDB** el 2026-12-07 (84 comprobaciones, ver «Validación de `PATCH` en AuraDB»).

**Requisito operativo:** el backend se ejecuta como **una sola instancia** (ver `README.md` de esta carpeta, «Arquitectura operativa»). Las transiciones de `active` dependen de esa serialización; la unicidad de `email` se mantiene además con la restricción `technician_email_unique`.

## Estructura

| Capa | Archivo |
|---|---|
| Rutas | `backend/src/routes/technicians.routes.js` (montadas en `/api/technicians`) |
| Servicio | `backend/src/services/technician.service.js` |
| Validación | `backend/src/validation/technician.validation.js` (+ `list-query.js` para el listado) |
| Repositorio | `backend/src/repositories/technician.repository.js` (`TECHNICIAN_QUERIES`) |

El servicio usa `runWrite` con la **misma** cola global y el driver compartido que el resto del backend (`app.js`).

## Modelo `Technician` (3.3)

| Propiedad | Obligatoria | Quién la asigna | Notas |
|---|---|---|---|
| `id` | sí | servidor (UUID v4 en minúsculas) | inmutable |
| `name` | sí | usuario | texto no vacío, recortado |
| `specialty` | no | usuario | vacía o en blanco no se almacena |
| `email` | no | usuario | recortado y en **minúsculas**; formato válido; **único** (6.1) |
| `active` | sí | servidor | Boolean. Solo cambia con desactivar/reactivar (6.13) |

**Sin fechas.** El modelo v0.3 no define `createdAt` ni `updatedAt` para `Technician` (a diferencia de `Element` e `Incident`). No se añaden: `PATCH` no genera `updatedAt` y rechaza esas propiedades en el cuerpo.

**`active` al registrar = `true`.** El modelo no lo enuncia literalmente; se deduce de que `active` es obligatorio, el cliente no puede enviarlo (solo cambia mediante operaciones específicas, 6.12, 6.13) y la desactivación parte de `true` (`true → false`, 6.13).

**Formato de `email`** (el modelo exige «formato válido» sin fijar un estándar): una parte local y un dominio con al menos un punto, sin espacios ni más de una `@`, máximo 254 caracteres. Comprobación deliberadamente sencilla; no verifica que el buzón exista.

Representación en la API (opcionales ausentes omitidos):

```json
{ "id": "…", "name": "Ana Pérez", "specialty": "Redes", "email": "ana.perez@example.com", "active": true }
```

`email` es un dato personal: solo aparece en los endpoints de técnicos, nunca en el resumen `technician` de los incidentes (`{ id, name, active }`). Desde RBAC V1 solo se incluye para cuentas con `technicians:read-contact` (`admin`, `operator`); para `viewer` la propiedad **no aparece** en ninguna respuesta (`presentTechnician`, `docs/seguridad/permissions-matrix-v1.md`). Permisos: lectura `technicians:read`; alta y edición `technicians:write`; desactivar y reactivar `technicians:lifecycle` (solo `admin`). Cada escritura deja un `AuditEvent` sin el email (`api-audit.md`).

## Endpoints

| Método y ruta | Cuerpo | Éxito |
|---|---|---|
| `POST /api/technicians` | `{ name, specialty?, email? }` | **201** `{ status, data }` + `Location` |
| `GET /api/technicians` | — (parámetros de consulta) | **200** `{ status, data: [...], pagination }` |
| `GET /api/technicians/:id` | — | **200** `{ status, data }` |
| `PATCH /api/technicians/:id` | `{ name?, specialty?, email? }` (al menos uno) | **200** `{ status, data }` |
| `POST /api/technicians/:id/deactivate` | ninguno | **200** `{ status, data }` (`active: true → false`) |
| `POST /api/technicians/:id/reactivate` | ninguno | **200** `{ status, data }` (`active: false → true`) |

`DELETE` no existe: responde **404** `Recurso no encontrado.`

### Registrar

```http
POST /api/technicians
Content-Type: application/json

{ "name": "Ana Pérez", "specialty": "Redes", "email": "  Ana.Perez@Example.com " }
```

```json
HTTP/1.1 201 Created
Location: /api/technicians/<uuid>

{ "status": "ok", "data": { "id": "<uuid>", "name": "Ana Pérez", "specialty": "Redes", "email": "ana.perez@example.com", "active": true } }
```

- `id` y `active` en el cuerpo → 400 (los asigna el servidor). Campos no reconocidos → 400. Todos los problemas se informan juntos.
- Unicidad de `email`, dentro de la transacción de escritura: si otro técnico usa el mismo email normalizado → **409** `El email ya está en uso por otro técnico.` Si aun así la restricción `technician_email_unique` de Neo4j rechaza la escritura (`Neo.ClientError.Schema.ConstraintValidationFailed`), también se responde 409 con el mismo mensaje (6.1).

### Editar (6.12)

```http
PATCH /api/technicians/<uuid>
Content-Type: application/json

{ "name": "Ana P. Ruiz", "specialty": null, "email": " Ana.Ruiz@Example.com " }
```

```json
HTTP/1.1 200 OK

{ "status": "ok", "data": { "id": "<uuid>", "name": "Ana P. Ruiz", "email": "ana.ruiz@example.com", "active": true } }
```

Misma semántica que `PATCH /api/elements/:id`:

- **Campos editables:** `name`, `specialty`, `email`. Se aplican solo los enviados; un campo **omitido conserva** su valor.
- **`name`:** texto no vacío, recortado. `null` o en blanco → 400.
- **`specialty` y `email`:** `null`, `""` o en blanco **eliminan** la propiedad (`SET t += $changes` con valor `null`). `email` se recorta, se pasa a minúsculas y se valida con el mismo formato que el registro.
- **No editables → 400**, con todos los problemas juntos:
  - `id` y `active` (`no se permite modificar …`); `active` solo cambia con desactivar/reactivar;
  - `createdAt` y `updatedAt` (no existen en el modelo);
  - campos no reconocidos (`campos no reconocidos: …`).
- **`{}` → 400** (`debe incluir al menos uno de: name, specialty, email`).
- **Valores iguales a los guardados:** se aceptan (200) y no cambian nada. No hay fechas que regenerar.
- Un técnico **inactivo** se puede editar; `active` no cambia.
- **Unicidad de `email`** (solo si se envía un email no vacío): en la misma transacción se comprueba que ningún **otro** técnico lo use (el propio sí, por ejemplo para cambiar solo mayúsculas) → **409** `El email ya está en uso por otro técnico.` Si la restricción `technician_email_unique` rechaza la escritura (`Neo.ClientError.Schema.ConstraintValidationFailed`), también 409, sin detalles internos.
- Técnico inexistente → 404 (también si desaparece entre la lectura y la escritura).
- Escribe con `runWrite`: misma cola global, sesión de escritura y tiempo máximo que el resto de escrituras. La validación ocurre antes de entrar en la cola.
- **Última escritura gana**, sin control optimista de concurrencia, como en `Element`. El reintento automático de `executeWrite` repite la misma asignación de valores: es idempotente.
- Las `ASSIGNED_TO` no cambian. Los incidentes muestran el nombre nuevo en su resumen `technician`, que nunca incluye el email.

### Listar

| Parámetro | Valores | Predeterminado |
|---|---|---|
| `page` | entero positivo estricto | `1` |
| `limit` | entero positivo estricto, máximo **100** | `20` |
| `active` | `true` o `false` (texto exacto) | sin filtro |
| `search` | texto sobre `name`; se recorta; máximo 100 caracteres | sin filtro |
| `sortBy` | `name` | `name` |
| `sortOrder` | `asc`, `desc` | `asc` |

Mismas reglas comunes que `GET /api/elements` y `GET /api/incidents` (`validation/list-query.js`): parámetros desconocidos o repetidos → 400; vacíos → ausentes. Orden por `name` sin distinguir mayúsculas, después el nombre original y, como desempate final, `id` ascendente. Conteo y página en la misma transacción de lectura. La búsqueda **no** recorre `email`.

`specialty` es texto libre (no es un enumerado del modelo), por eso no se ofrece como filtro exacto.

### Desactivar y reactivar (6.13)

- Lectura de `active`, decisión y escritura protegida (`WHERE t.active = <origen>`) en la misma transacción.
- Ya en el valor de destino → **409** `El técnico ya está inactivo.` / `El técnico ya está activo.`
- `active` ausente o no booleano (datos externos) → **409**, sin escribir.
- Las `ASSIGNED_TO` del técnico **se conservan**, también en incidentes `open` o `in_progress` (6.11). Un técnico inactivo deja de admitir asignaciones nuevas.
- El modelo no exige advertencias para técnicos; la respuesta solo incluye `data`.

## Códigos HTTP

| Código | Cuándo |
|---|---|
| 200 / 201 | Ver «Endpoints». |
| 400 | Cuerpo, UUID, email, campos no permitidos o no editables, `PATCH` vacío, parámetros, cuerpo con datos en desactivar/reactivar. |
| 404 | Técnico inexistente; ruta `DELETE`. |
| 409 | Email en uso (registro o edición); transición de `active` no aplicable; estado cambiado durante la operación. |
| 413 | Cuerpo JSON demasiado grande (límite común de `express.json`). |
| 503 | Cola global llena o tiempo de espera agotado. |
| 500 | Error inesperado (mensaje genérico). |

## Reintentos tras un resultado ambiguo

| Operación | Si el intento anterior se confirmó | Respuesta |
|---|---|---|
| `POST /api/technicians` | UUID generado fuera de la función transaccional; `MERGE … ON CREATE SET`. La comprobación de email excluye el propio `id`, así que el reintento no se detecta como duplicado. | Idempotente: **201** con el mismo técnico. |
| `PATCH /api/technicians/:id` | Se vuelven a asignar los mismos valores; la comprobación de email excluye el propio `id`. | **200** con el técnico editado. |
| `deactivate` / `reactivate` | La lectura encuentra el valor de destino. | **409** aunque la operación se aplicó. |

## Validación en AuraDB

Campaña del 2026-12-06, con dos instancias del backend sobre la misma base y cada paso contrastado con consultas de solo lectura. El resultado global (250 PASS, 3 FAIL, 2 NOT VERIFIED), los fallos y los aspectos no verificados se detallan en `api-incidentes.md`, «Validación en AuraDB». Ninguno de los FAIL afecta a técnicos.

- **Registro:**
  - `201` con `Location` y UUID v4;
  - `active = true` (Boolean);
  - `email` recortado y en minúsculas, `specialty` recortada;
  - sin `specialty` ni `email` en el nodo cuando no se envían.
- **Rechazos sin crear nodo:**
  - email repetido con otra capitalización → 409;
  - email con formato inválido → 400, rechazado sin abrir ninguna sesión de Neo4j;
  - `id`, `active` o campos desconocidos → 400;
  - JSON mal formado → 400.
- **Consultas:**
  - por `id`: 200, 404 y 400;
  - `search` sin distinguir mayúsculas y sin recorrer `email`;
  - filtros `active=true` y `active=false`;
  - orden por `name` en ambos sentidos;
  - paginación y página fuera de rango;
  - parámetros inválidos → 400;
  - `total` igual al número de nodos `Technician`.
- **Desactivar y reactivar:** 200; repetir → 409. Ni la repetición, ni un cuerpo con datos, ni un `id` inexistente modifican el nodo. `PATCH` y `DELETE` → 404 (la campaña es anterior a la edición; `PATCH` no se ha validado en AuraDB).
- **`ASSIGNED_TO` se conserva** al desactivar y al reactivar un técnico asignado. Un técnico inactivo no admite asignaciones nuevas (409).
- **Unicidad de `email` con concurrencia:**
  - una instancia, 4 registros simultáneos con el mismo email: 1×201 y 3×409, un nodo;
  - dos instancias, en 3 rondas con un registro simultáneo en cada una: siempre 1×201 y 1×409 `EMAIL_IN_USE`, un nodo y ningún 500;
  - intercalado forzado dentro del proceso: dos colas y la comprobación de email retenida hasta que ambas transacciones la superaron. Neo4j rechazó la segunda escritura con `Neo.ClientError.Schema.ConstraintValidationFailed` (`technician_email_unique`), el servicio la tradujo a 409 `EMAIL_IN_USE` y quedó un único nodo. Así se demuestra que la restricción, y no solo la cola, garantiza la unicidad.
- **Reintento** de `CREATE_TECHNICIAN` con el mismo `id`: un solo nodo.

## Validación de `PATCH` en AuraDB

Campaña del **2026-12-07** contra `MapaTI-Development` (Neo4j **5.27-aura**, Enterprise; identificador de instancia confirmado por el responsable en Aura Console). Resultado: **84 PASS, 0 FAIL**, sin respuestas 5xx ni resultados ambiguos (64 peticiones HTTP).

**Condiciones:**

- Preflight de solo lectura antes de escribir: host del identificador confirmado, versión 5.27, las cuatro restricciones y los seis índices ONLINE, grafo vacío (0 nodos, 0 relaciones).
- **Una sola instancia** del backend.
- Datos sintéticos (`@example.invalid`, prefijo de campaña) con UUID registrados en un manifest fuera del repositorio, actualizado tras cada alta.
- Todas las escrituras funcionales por la API (`runWrite` y la cola global). Cada escritura se contrastó con un `GET` posterior **y** con una lectura directa del nodo en Neo4j.

**Comprobado:**

- **`UPDATE_TECHNICIAN` se ejecuta en Neo4j 5.27.** La respuesta, el `GET` y el nodo coinciden en cada caso; el nodo solo tiene `id`, `name`, `specialty?`, `email?` y `active`, sin fechas.
- **Edición parcial:** cambiar solo `name`, o solo `specialty`, conserva los demás campos; `specialty` + `email` juntos se aplican.
- **Eliminar opcionales:** `specialty` y `email` con `null`, con `""` y (`specialty`) en blanco eliminan la propiedad del nodo, como en `PATCH /api/elements/:id`.
- **Idempotencia:** enviar los valores ya guardados → 200, y el nodo y sus relaciones quedan idénticos.
- **Normalización de `email`:** con espacios, tabulador y mayúsculas → se guarda recortado y en minúsculas. El propio email con otra capitalización → 200, sin conflicto.
- **Conflicto de `email`:** `PATCH` del técnico B con el email de A (exacto, o con mayúsculas y espacios) → **409** `El email ya está en uso por otro técnico.`, sin detalles internos. Con `name` + email de A, tampoco se aplica el `name`. B y A quedan intactos.
- **Restricción nativa `technician_email_unique`:**
  - existe: `NODE_PROPERTY_UNIQUENESS` sobre `:Technician(email)`, con su índice ONLINE;
  - un `CREATE` directo con el email de A, en una transacción explícita que nunca se confirmó, fue rechazado por AuraDB con **`Neo.ClientError.Schema.ConstraintValidationFailed`**;
  - tras el *rollback* no existe el nodo de prueba y el número de técnicos no cambió;
  - el código real coincide con `CONSTRAINT_VIOLATION_CODE` del servicio.
- **Validaciones (400, sin escribir):** `{}`, `name` en blanco, `name: null`, `active`, `createdAt`, `updatedAt`, propiedad desconocida, `id`, email con formato no válido, y un cambio válido junto con un campo no editable. Un UUID inexistente → 404, sin crear nodos; un id que no es UUID → 400. Nodos y totales sin cambios tras todos ellos.
- **`ASSIGNED_TO` se conserva:** con un incidente abierto asignado al técnico A, renombrarlo mantiene la **misma** relación `ASSIGNED_TO` (mismo `elementId`) y la misma `OCCURRED_ON`, sin crear ni eliminar ninguna (4 nodos y 2 relaciones antes y después). El detalle y el listado del incidente muestran el nombre nuevo, y ninguna respuesta de `Incident` contiene la clave `email` ni la dirección.
- **Estado del grafo:** solo los nodos de la campaña, cada uno con su única etiqueta, y solo `OCCURRED_ON` (Incident→Element) y `ASSIGNED_TO` (Incident→Technician). Los valores de Neo4j coinciden con los de la API.
- **Limpieza:** solo con los UUID del manifest:
  - `DELETE r` explícito: 1 `ASSIGNED_TO` y 1 `OCCURRED_ON`;
  - `DELETE n` explícito: 1 `Incident`, 1 `Element` y 2 `Technician`; el nodo de prueba nunca existió;
  - ninguna relación fuera del manifest;
  - estado final: **0 nodos y 0 relaciones**, con las cuatro restricciones y los seis índices intactos y ONLINE.

**No comprobado en AuraDB:**

- Que el **endpoint** traduzca a 409 un rechazo de la restricción producido en una carrera real. La campaña comprobó por separado:
  - que la comprobación previa del servicio detecta el conflicto (409 por la API);
  - que AuraDB lanza el código que el servicio espera (prueba directa).

  La rama del manejador que convierte ese error en 409 solo está cubierta por las pruebas con dobles.
- Concurrencia entre varias instancias del backend (fuera de la arquitectura soportada).
- Las escrituras desde la interfaz web: la campaña usó la API directamente.

## Limitaciones

- El paso del endpoint `PATCH` por el manejador del error de restricción ante una carrera real no se ha provocado en AuraDB (cubierto con dobles; ver «Validación de `PATCH` en AuraDB»).
- Sin fechas de alta ni de modificación: el modelo v0.3 no las define.
- Edición sin control optimista de concurrencia (última escritura gana).
- La unicidad de `email` depende de la cola (una instancia) y de la restricción `technician_email_unique`, definida en `backend/src/scripts/init-neo4j.js`. Existe y está ONLINE en `MapaTI-Development` (comprobado el 2026-12-06 y de nuevo el 2026-12-07). En la campaña del 2026-12-07, AuraDB rechazó con ella un alta directa con un email repetido (`Neo.ClientError.Schema.ConstraintValidationFailed`). Que el endpoint `PATCH` traduzca a 409 ese rechazo en una carrera real sigue sin provocarse en AuraDB (ver «Validación de `PATCH` en AuraDB»). Si falta en otra instancia, con varias instancias del backend podrían duplicarse emails.
- Validación de formato de email sencilla.

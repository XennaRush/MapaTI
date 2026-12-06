# API de técnicos

## Objetivo y alcance

Administración **mínima** de `Technician`, necesaria para que la asignación de incidentes (`ASSIGNED_TO`, ver `api-incidentes.md`) pueda usarse solo con la API: registrar, consultar, listar, desactivar y reactivar. Modelo de referencia: `docs/modelo-datos/modelo-grafo-v0.3.md` (3, 3.3, 6.1, 6.8, 6.11, 6.12, 6.13, 6.14 y 9.3 A10/A12).

Fuera de alcance en esta entrega:

- **Edición** (`name`, `specialty`, `email`): el modelo la permite (6.12), pero no es necesaria para asignar. No hay `PATCH`.
- **Eliminación física**: el modelo la prohíbe (6.14). No hay `DELETE`.

**Estado de verificación:** probado con dobles de Neo4j y **validado contra AuraDB** (`MapaTI-Development`, Neo4j 5.27-aura) el 2026-12-06, mediante la API real con datos temporales eliminados al terminar (ver «Validación en AuraDB»).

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

**`active` al registrar = `true`.** El modelo no lo enuncia literalmente; se deduce de que `active` es obligatorio, el cliente no puede enviarlo (solo cambia mediante operaciones específicas, 6.12, 6.13) y la desactivación parte de `true` (`true → false`, 6.13).

**Formato de `email`** (el modelo exige «formato válido» sin fijar un estándar): una parte local y un dominio con al menos un punto, sin espacios ni más de una `@`, máximo 254 caracteres. Comprobación deliberadamente sencilla; no verifica que el buzón exista.

Representación en la API (opcionales ausentes omitidos):

```json
{ "id": "…", "name": "Ana Pérez", "specialty": "Redes", "email": "ana.perez@example.com", "active": true }
```

`email` es un dato personal: solo aparece en los endpoints de técnicos, nunca en el resumen `technician` de los incidentes (`{ id, name, active }`).

## Endpoints

| Método y ruta | Cuerpo | Éxito |
|---|---|---|
| `POST /api/technicians` | `{ name, specialty?, email? }` | **201** `{ status, data }` + `Location` |
| `GET /api/technicians` | — (parámetros de consulta) | **200** `{ status, data: [...], pagination }` |
| `GET /api/technicians/:id` | — | **200** `{ status, data }` |
| `POST /api/technicians/:id/deactivate` | ninguno | **200** `{ status, data }` (`active: true → false`) |
| `POST /api/technicians/:id/reactivate` | ninguno | **200** `{ status, data }` (`active: false → true`) |

`PATCH` y `DELETE` no existen: responden **404** `Recurso no encontrado.`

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
| 400 | Cuerpo, UUID, email, campos no permitidos, parámetros, cuerpo con datos en desactivar/reactivar. |
| 404 | Técnico inexistente; rutas `PATCH`/`DELETE`. |
| 409 | Email en uso; transición de `active` no aplicable; estado cambiado durante la operación. |
| 503 | Cola global llena o tiempo de espera agotado. |
| 500 | Error inesperado (mensaje genérico). |

## Reintentos tras un resultado ambiguo

| Operación | Si el intento anterior se confirmó | Respuesta |
|---|---|---|
| `POST /api/technicians` | UUID generado fuera de la función transaccional; `MERGE … ON CREATE SET`. La comprobación de email excluye el propio `id`, así que el reintento no se detecta como duplicado. | Idempotente: **201** con el mismo técnico. |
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
- **Desactivar y reactivar:** 200; repetir → 409. Ni la repetición, ni un cuerpo con datos, ni un `id` inexistente modifican el nodo. `PATCH` y `DELETE` → 404.
- **`ASSIGNED_TO` se conserva** al desactivar y al reactivar un técnico asignado. Un técnico inactivo no admite asignaciones nuevas (409).
- **Unicidad de `email` con concurrencia:**
  - una instancia, 4 registros simultáneos con el mismo email: 1×201 y 3×409, un nodo;
  - dos instancias, en 3 rondas con un registro simultáneo en cada una: siempre 1×201 y 1×409 `EMAIL_IN_USE`, un nodo y ningún 500;
  - intercalado forzado dentro del proceso: dos colas y la comprobación de email retenida hasta que ambas transacciones la superaron. Neo4j rechazó la segunda escritura con `Neo.ClientError.Schema.ConstraintValidationFailed` (`technician_email_unique`), el servicio la tradujo a 409 `EMAIL_IN_USE` y quedó un único nodo. Así se demuestra que la restricción, y no solo la cola, garantiza la unicidad.
- **Reintento** de `CREATE_TECHNICIAN` con el mismo `id`: un solo nodo.

## Limitaciones

- Sin edición de `name`, `specialty` ni `email` (permitida por el modelo, no implementada).
- La unicidad de `email` depende de la cola (una instancia) y de la restricción `technician_email_unique`, definida en `backend/src/scripts/init-neo4j.js`. Existe y está ONLINE en `MapaTI-Development` (comprobado el 2026-12-06). Si falta en otra instancia, con varias instancias del backend podrían duplicarse emails.
- Validación de formato de email sencilla.

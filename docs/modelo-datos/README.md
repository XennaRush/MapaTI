# Modelo de datos

Aquí irá la documentación del modelo de grafo en Neo4j: los nodos (`Element`, `Incident`, `Technician`), las relaciones (`DEPENDS_ON`, `CONNECTED_TO`, `OCCURRED_ON`, `ASSIGNED_TO`), sus propiedades, restricciones y reglas de dirección.

| Documento | Estado |
|---|---|
| `modelo-grafo-v0.3.md` | Modelo del grafo de infraestructura (implementado). Sin cambios. |
| `modelo-grafo-v0.4.md` | Amplía v0.3 con `UserAccount` y `AuditEvent` (implementados en el código, migración en AuraDB pendiente) y `REPRESENTS` (solo diseño). |
| `modelo-grafo-v0.2.md` | Versión anterior, histórica. |

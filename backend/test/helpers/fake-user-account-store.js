import { USER_ACCOUNT_QUERIES as Q } from '../../src/repositories/user-account.repository.js';
import { FIXED_NOW } from './fake-neo4j.js';

/**
 * Doble en memoria de las consultas de UserAccount, reconocidas por su texto
 * EXACTO. Simula la semántica documentada de cada consulta (MERGE por id,
 * búsqueda por issuer + subject, actualización solo si el nombre cambia). No
 * interpreta Cypher ni demuestra lo que Neo4j haría.
 */
export function createUserAccountStore(initial = []) {
  const nodes = new Map(initial.map((p) => [p.id, { labels: ['UserAccount'], properties: { createdAt: FIXED_NOW, updatedAt: FIXED_NOW, ...p } }]));
  const all = () => [...nodes.values()];
  const byIdentity = (issuer, subject) => all().filter((n) => n.properties.issuer === issuer && n.properties.subject === subject);

  const onRun = (query, params) => {
    switch (query) {
      case Q.FIND_BY_IDENTITY:
        return byIdentity(params.issuer, params.subject).map((u) => ({ u }));
      case Q.FIND_BY_ID:
        return nodes.has(params.id) ? [{ u: nodes.get(params.id) }] : [];
      case Q.IDENTITY_IN_USE:
        return [{ inUse: byIdentity(params.issuer, params.subject).some((n) => n.properties.id !== params.id) }];
      case Q.COUNT_OTHER_ACTIVE_ADMINS:
        return [{ total: all().filter((n) => n.properties.role === 'admin' && n.properties.active === true && n.properties.id !== params.id).length }];
      case Q.CREATE_USER_ACCOUNT: {
        if (!nodes.has(params.id)) {
          nodes.set(params.id, {
            labels: ['UserAccount'],
            properties: {
              id: params.id,
              issuer: params.issuer,
              subject: params.subject,
              displayName: params.displayName,
              role: params.role,
              active: true,
              createdAt: FIXED_NOW,
              updatedAt: FIXED_NOW,
            },
          });
        }
        return [{ u: nodes.get(params.id) }];
      }
      case Q.UPDATE_DISPLAY_NAME: {
        const node = nodes.get(params.id);
        if (!node || node.properties.displayName === params.displayName) return [];
        node.properties.displayName = params.displayName;
        return [{ u: node }];
      }
      default:
        throw new Error('Doble de prueba: consulta no esperada.');
    }
  };
  return { nodes, onRun };
}

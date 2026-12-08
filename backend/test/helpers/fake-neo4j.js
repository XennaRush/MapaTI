import neo4j from 'neo4j-driver';

import { AUDIT_QUERIES } from '../../src/repositories/audit.repository.js';
import { ELEMENT_QUERIES } from '../../src/repositories/element.repository.js';

/**
 * Doble de prueba del driver de Neo4j: sesiones y transacciones simuladas en
 * memoria. No abre conexiones y NO interpreta Cypher.
 *
 * Lo que este doble permite comprobar: qué consultas y parámetros envía el
 * código, qué columnas lee, cómo usa sesiones y transacciones y cómo trata los
 * resultados y los errores. Lo que NO permite comprobar: que Neo4j acepte la
 * consulta ni lo que realmente almacenaría. Eso se verifica inspeccionando el
 * texto de la consulta (pruebas del repositorio) y, en última instancia,
 * contra una base Neo4j real.
 */

export const FIXED_NOW = new neo4j.types.DateTime(2026, 12, 5, 10, 30, 0, 123000000, 0);

/** Nodo con la forma que devuelve el driver (`properties`). */
export function fakeNode(properties) {
  return { labels: ['Element'], properties };
}

/**
 * Registro con la semántica de `Record.get` del driver: solo existen las
 * columnas devueltas por la consulta (sus alias) y pedir otra es un error.
 */
export function fakeRecord(row) {
  const keys = Object.keys(row);
  return {
    keys,
    get(key) {
      if (!Object.hasOwn(row, key)) {
        throw new Error(`This record has no field with key '${key}', available keys are: [${keys.join(', ')}].`);
      }
      return row[key];
    },
  };
}

/**
 * @param {object} [options]
 * @param {(query: string, params: object) => object[]} [options.onRun]
 *   Devuelve las filas de la consulta como objetos { alias: valor }.
 * @param {Error} [options.failWith] Error que lanza tx.run.
 * @param {Error} [options.closeFailsWith] Error que lanza session.close().
 * @param {boolean} [options.replayWrite] Simula un reintento de executeWrite tras
 *   un resultado ambiguo: ejecuta la función transaccional dos veces y devuelve
 *   el resultado del segundo intento, como hace el driver.
 * @param {Error} [options.auditFailsWith] Error que lanza la escritura de un
 *   AuditEvent (fallo cerrado de las escrituras auditadas).
 *
 * El alta de AuditEvent (AUDIT_QUERIES.CREATE_AUDIT_EVENT, texto exacto) la
 * atiende este doble para cualquier prueba: queda en `calls.runs` como el resto
 * y, además, en `calls.auditEvents` (cada ejecución, con sus parámetros). Los
 * eventos de una transacción solo se consideran confirmados si la función
 * transaccional termina sin error: `calls.committedAuditEvents`.
 */
export function createFakeDb({ onRun = () => [], failWith, closeFailsWith, replayWrite = false, auditFailsWith } = {}) {
  const calls = {
    sessionsOpened: 0,
    sessionsClosed: 0,
    executeWrite: [],
    executeRead: [],
    runs: [],
    auditEvents: [],
    committedAuditEvents: [],
  };
  let pendingAudit = [];

  const tx = {
    async run(query, params) {
      calls.runs.push({ query, params });
      if (failWith) throw failWith;
      if (query === AUDIT_QUERIES.CREATE_AUDIT_EVENT) {
        if (auditFailsWith) throw auditFailsWith;
        calls.auditEvents.push(params);
        pendingAudit.push(params);
        return { records: [fakeRecord({ id: params.id })] };
      }
      return { records: onRun(query, params).map(fakeRecord) };
    },
  };

  /** Ejecuta un intento: los eventos solo se confirman si termina sin error. */
  async function attempt(work) {
    pendingAudit = [];
    const result = await work(tx);
    for (const event of pendingAudit) {
      if (!calls.committedAuditEvents.some((e) => e.id === event.id)) calls.committedAuditEvents.push(event);
    }
    pendingAudit = [];
    return result;
  }

  function openSession() {
    calls.sessionsOpened += 1;
    return {
      async executeWrite(work, config) {
        calls.executeWrite.push({ config });
        if (replayWrite) {
          await attempt(work); // primer intento: su resultado "no llega" al cliente
        }
        return attempt(work);
      },
      async executeRead(work, config) {
        calls.executeRead.push({ config });
        return work(tx);
      },
      async close() {
        calls.sessionsClosed += 1;
        if (closeFailsWith) throw closeFailsWith;
      },
    };
  }

  return { openSession, calls };
}

/**
 * Respuestas enlatadas para las consultas de Element, reconocidas por su texto
 * EXACTO (no por fragmentos).
 *
 * CREATE_ELEMENT devuelve un nodo armado por la prueba con los parámetros y
 * valores fijos (status 'active', FIXED_NOW): es un dato de entrada para probar
 * la serialización, no una deducción de lo que haría la consulta. Un id ya
 * existente provoca un error: este doble no simula el MERGE.
 */
export function createElementStore(initial = []) {
  const nodes = new Map(initial.map((props) => [props.id, fakeNode(props)]));
  const onRun = (query, params) => {
    if (query === ELEMENT_QUERIES.CREATE_ELEMENT) {
      if (nodes.has(params.id)) {
        throw new Error('Doble de prueba: CREATE_ELEMENT con un id existente; este doble no simula MERGE.');
      }
      const node = fakeNode({
        id: params.id,
        name: params.name,
        kind: params.kind,
        status: 'active',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
        ...params.optional,
      });
      nodes.set(params.id, node);
      return [{ e: node }];
    }
    if (query === ELEMENT_QUERIES.FIND_ELEMENT_BY_ID) {
      return nodes.has(params.id) ? [{ e: nodes.get(params.id) }] : [];
    }
    throw new Error('Doble de prueba: consulta no esperada.');
  };
  return { nodes, onRun };
}

/**
 * onRun que responde según el texto EXACTO de cada consulta, con funciones que
 * la prueba define: `{ [query]: (params) => rows }`. Una consulta sin respuesta
 * definida es un error. No interpreta Cypher: las filas que devuelve son datos
 * de entrada fijados por la prueba, no lo que Neo4j calcularía.
 */
export function scriptedQueries(handlers) {
  const byQuery = new Map(Object.entries(handlers));
  return (query, params) => {
    const handler = byQuery.get(query);
    if (!handler) throw new Error('Doble de prueba: consulta no esperada.');
    return handler(params);
  };
}

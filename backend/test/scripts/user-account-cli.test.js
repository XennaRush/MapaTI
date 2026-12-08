import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runCreateUserAccount } from '../../src/scripts/user-account-cli.js';
import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { createUserAccountService } from '../../src/services/user-account.service.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { createUserAccountStore } from '../helpers/fake-user-account-store.js';

const ISSUER = 'https://tenant.example.test';

function setup(initial = [], { backendRunning = false } = {}) {
  const store = createUserAccountStore(initial);
  const db = createFakeDb({ onRun: store.onRun });
  const out = [];
  const err = [];
  let opened = 0;
  let closed = 0;
  const run = (argv, issuer = ISSUER) => runCreateUserAccount({
    argv,
    issuer,
    async openService() {
      opened += 1;
      return { service: createUserAccountService({ openSession: db.openSession, writeQueue: new WriteQueue() }), close: async () => { closed += 1; } };
    },
    isBackendRunning: async () => backendRunning,
    log: (l) => out.push(l),
    error: (l) => err.push(l),
  });
  return { store, run, out, err, counts: () => ({ opened, closed }) };
}

const ADMIN_ARGS = ['--subject', 'auth0|abc', '--role', 'admin', '--display-name', 'Administrador MapaTI'];

describe('CLI users:create', () => {
  it('sin --apply: simulación que valida y muestra la operación, sin conectar ni escribir', async () => {
    const t = setup();
    assert.equal(await t.run(ADMIN_ARGS), 0);
    assert.deepEqual(t.counts(), { opened: 0, closed: 0 });
    assert.equal(t.store.nodes.size, 0);
    const text = t.out.join('\n');
    assert.match(text, /issuer: +https:\/\/tenant\.example\.test\//, 'issuer normalizado como el claim iss');
    assert.match(text, /subject: +auth0\|abc/);
    assert.match(text, /role: +admin/);
    assert.match(text, /Simulación/);
  });

  it('con --apply: registra la cuenta y cierra la conexión', async () => {
    const t = setup();
    assert.equal(await t.run([...ADMIN_ARGS, '--apply']), 0);
    assert.equal(t.store.nodes.size, 1);
    const [node] = t.store.nodes.values();
    assert.equal(node.properties.issuer, 'https://tenant.example.test/');
    assert.equal(node.properties.role, 'admin');
    assert.deepEqual(t.counts(), { opened: 1, closed: 1 });
    assert.match(t.out.join('\n'), /Cuenta registrada: id [0-9a-f-]{36}, rol admin/);
    assert.match(t.out.join('\n'), /backend debe estar DETENIDO/);
  });

  it('con --apply y el backend en ejecución: se niega sin conectar ni escribir', async () => {
    const t = setup([], { backendRunning: true });
    assert.equal(await t.run([...ADMIN_ARGS, '--apply']), 1);
    assert.equal(t.store.nodes.size, 0);
    assert.deepEqual(t.counts(), { opened: 0, closed: 0 });
    assert.match(t.err.join('\n'), /backend está en ejecución/);
  });

  it('identidad ya registrada: conflicto (código 1), sin duplicar ni cambiar el rol', async () => {
    const t = setup();
    await t.run([...ADMIN_ARGS, '--apply']);
    const code = await t.run(['--subject', 'auth0|abc', '--role', 'viewer', '--display-name', 'Otro', '--apply']);
    assert.equal(code, 1);
    assert.equal(t.store.nodes.size, 1);
    assert.equal([...t.store.nodes.values()][0].properties.role, 'admin');
    assert.match(t.err.join('\n'), /Ya existe una cuenta con esa identidad/);
  });

  it('rol desconocido, datos ausentes u opciones no admitidas (incluido --issuer): código 2 sin conectar', async () => {
    for (const argv of [
      ['--subject', 'auth0|x', '--role', 'root', '--display-name', 'X'],
      ['--role', 'admin', '--display-name', 'X'],
      ['--subject', 'auth0|x', '--role', 'admin'],
      [...ADMIN_ARGS, '--issuer', 'https://evil.example/'],
      [...ADMIN_ARGS, 'extra'],
    ]) {
      const t = setup();
      assert.equal(await t.run([...argv, '--apply']), 2, argv.join(' '));
      assert.equal(t.counts().opened, 0);
    }
  });

  it('sin AUTH0_ISSUER: código 2', async () => {
    const t = setup();
    assert.equal(await t.run(ADMIN_ARGS, ''), 2);
    assert.match(t.err.join('\n'), /AUTH0_ISSUER no está configurado/);
  });

  it('nunca imprime secretos de configuración', async () => {
    const t = setup();
    process.env.__TEST_SECRET = 'super-secret-value';
    await t.run([...ADMIN_ARGS, '--apply']);
    delete process.env.__TEST_SECRET;
    assert.doesNotMatch([...t.out, ...t.err].join('\n'), /secret|password/i);
  });
});

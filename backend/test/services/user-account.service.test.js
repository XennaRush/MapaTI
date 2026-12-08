import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ConflictError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue } from '../../src/infrastructure/write-queue.js';
import { USER_ACCOUNT_QUERIES as Q } from '../../src/repositories/user-account.repository.js';
import { createUserAccountService, toPublicUser, USER_ACCOUNT_MESSAGES as M } from '../../src/services/user-account.service.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { createUserAccountStore } from '../helpers/fake-user-account-store.js';

const ISS = 'https://tenant.example.test/';
const ADMIN = { id: 'aaaaaaaa-0000-4000-8000-000000000001', issuer: ISS, subject: 'auth0|admin', displayName: 'Admin', role: 'admin', active: true };

function setup(initial = [ADMIN], dbOptions = {}) {
  const store = createUserAccountStore(initial);
  const db = createFakeDb({ onRun: store.onRun, ...dbOptions });
  const writeQueue = new WriteQueue();
  const service = createUserAccountService({ openSession: db.openSession, writeQueue });
  return { store, db, service, writeQueue };
}

describe('servicio de UserAccount', () => {
  it('alta: cuenta activa con id UUID, en una transacción de escritura con el tiempo máximo común', async () => {
    const { service, db, writeQueue } = setup();
    const account = await service.createAccount({ issuer: ISS, subject: 'auth0|op', displayName: ' Operador ', role: 'operator' });
    assert.match(account.id, /^[0-9a-f-]{36}$/);
    assert.equal(account.displayName, 'Operador');
    assert.equal(account.active, true);
    assert.equal(account.role, 'operator');
    assert.equal(typeof account.createdAt, 'string');
    assert.deepEqual(db.calls.executeWrite.map((c) => c.config), [{ timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS }]);
    assert.equal(writeQueue.getStats().completed, 1, 'pasa por la cola global');
    assert.equal(db.calls.sessionsClosed, db.calls.sessionsOpened);
  });

  it('no almacena credenciales: solo las propiedades del modelo', async () => {
    const { service, store } = setup();
    const account = await service.createAccount({ issuer: ISS, subject: 'auth0|v', displayName: 'V', role: 'viewer', password: 'x', token: 'y', email: 'a@b.c' });
    assert.deepEqual(Object.keys(store.nodes.get(account.id).properties).sort(), ['active', 'createdAt', 'displayName', 'id', 'issuer', 'role', 'subject', 'updatedAt']);
  });

  it('identidad duplicada: 409, sin crear otra cuenta ni cambiar el rol existente', async () => {
    const { service, store } = setup();
    await assert.rejects(
      service.createAccount({ issuer: ISS, subject: 'auth0|admin', displayName: 'Otro', role: 'viewer' }),
      (e) => e instanceof ConflictError && e.message === M.IDENTITY_IN_USE,
    );
    assert.equal(store.nodes.size, 1);
    assert.equal(store.nodes.get(ADMIN.id).properties.role, 'admin');
  });

  it('el mismo subject con otro issuer es otra identidad', async () => {
    const { service, store } = setup();
    await service.createAccount({ issuer: 'https://otro.example.test/', subject: 'auth0|admin', displayName: 'X', role: 'viewer' });
    assert.equal(store.nodes.size, 2);
  });

  it('una violación de la restricción de unicidad también es 409', async () => {
    const error = Object.assign(new Error('x'), { code: 'Neo.ClientError.Schema.ConstraintValidationFailed' });
    const { service } = setup([ADMIN], { failWith: error });
    await assert.rejects(service.createAccount({ issuer: ISS, subject: 'auth0|n', displayName: 'N', role: 'admin' }), ConflictError);
  });

  it('rol desconocido u otros datos inválidos: 400 sin tocar la base de datos', async () => {
    const { service, db } = setup();
    for (const input of [
      { issuer: ISS, subject: 'auth0|x', displayName: 'X', role: 'superadmin' },
      { issuer: ISS, subject: 'auth0|x', displayName: 'X', role: 'Admin' },
      { issuer: ISS, subject: '', displayName: 'X', role: 'viewer' },
      { issuer: ISS, subject: 'auth0 x', displayName: 'X', role: 'viewer' },
      { issuer: ISS, subject: 'auth0|x', displayName: '  ', role: 'viewer' },
      { issuer: ISS, subject: 'auth0|x', displayName: 'ana@example.org', role: 'viewer' },
      { issuer: 'http://tenant.example.test/', subject: 'auth0|x', displayName: 'X', role: 'viewer' },
    ]) {
      await assert.rejects(service.createAccount(input), ValidationError, JSON.stringify(input));
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('al menos un admin activo: sin admins, la primera cuenta debe ser admin', async () => {
    const { service, store } = setup([]);
    await assert.rejects(service.createAccount({ issuer: ISS, subject: 'auth0|v', displayName: 'V', role: 'viewer' }), (e) => e.message === M.FIRST_ADMIN_REQUIRED);
    assert.equal(store.nodes.size, 0);
    await service.createAccount({ issuer: ISS, subject: 'auth0|a', displayName: 'A', role: 'admin' });
    await service.createAccount({ issuer: ISS, subject: 'auth0|v', displayName: 'V', role: 'viewer' });
    assert.equal(store.nodes.size, 2);
  });

  it('reintento tras un resultado ambiguo: no se detecta como duplicado ni crea dos nodos', async () => {
    const { service, store } = setup([ADMIN], { replayWrite: true });
    await service.createAccount({ issuer: ISS, subject: 'auth0|r', displayName: 'R', role: 'viewer' });
    assert.equal(store.nodes.size, 2);
  });

  it('consulta por identidad y por id con executeRead (fuera de la cola)', async () => {
    const { service, db, writeQueue } = setup();
    assert.equal((await service.findByIdentity({ issuer: ISS, subject: 'auth0|admin' })).id, ADMIN.id);
    assert.equal(await service.findByIdentity({ issuer: ISS, subject: 'auth0|nadie' }), null);
    assert.equal((await service.findById(ADMIN.id)).subject, 'auth0|admin');
    assert.equal(await service.findById('aaaaaaaa-0000-4000-8000-000000000999'), null);
    assert.equal(db.calls.executeRead.length, 4);
    assert.equal(db.calls.executeWrite.length, 0);
    assert.equal(writeQueue.getStats().completed, 0);
  });

  it('id con formato inválido: null sin consultar', async () => {
    const { service, db } = setup();
    assert.equal(await service.findById('no-es-uuid'), null);
    assert.equal(await service.findById(undefined), null);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('displayName: se actualiza solo si cambia; claims vacíos o ausentes no lo tocan', async () => {
    const { service, db, store } = setup();
    assert.equal(await service.refreshDisplayName(ADMIN, 'Admin'), null);
    assert.equal(await service.refreshDisplayName(ADMIN, undefined), null);
    assert.equal(await service.refreshDisplayName(ADMIN, '   '), null);
    assert.equal(await service.refreshDisplayName(ADMIN, 'ana@example.org'), null, 'un email nunca se guarda como nombre');
    assert.equal(db.calls.executeWrite.length, 0);
    const updated = await service.refreshDisplayName(ADMIN, ' Ana\u0007 Admin ');
    assert.equal(updated.displayName, 'Ana Admin');
    assert.equal(store.nodes.get(ADMIN.id).properties.displayName, 'Ana Admin');
    assert.equal(db.calls.runs.at(-1).query, Q.UPDATE_DISPLAY_NAME);
  });

  it('proyección pública: id, displayName y role (sin issuer, subject ni fechas)', () => {
    assert.deepEqual(toPublicUser({ ...ADMIN, createdAt: 'x' }), { id: ADMIN.id, displayName: 'Admin', role: 'admin' });
  });
});

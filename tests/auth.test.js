import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, setup } from './helpers.js';

describe('auth and roles', () => {
  let t;
  before(async () => { t = await setup(); });
  after(() => t.close());

  it('rejects wrong password and unknown login with the same message', async () => {
    const a = await t.api.post('/api/auth/login').send({ login: 'admin', password: 'wrong-password' });
    const b = await t.api.post('/api/auth/login').send({ login: 'nobody', password: 'wrong-password' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  it('requires a token for protected routes', async () => {
    assert.equal((await t.api.get('/api/clients')).status, 401);
    assert.equal((await t.api.get('/api/clients').set('Authorization', 'Bearer garbage')).status, 401);
  });

  it('returns the current user', async () => {
    const res = await t.as('m1').get('/api/auth/me');
    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, 'manager');
    assert.equal(res.body.user.passwordHash, undefined);
  });

  it('limits user administration to admin', async () => {
    assert.equal((await t.as('m1').get('/api/users')).status, 403);
    assert.equal((await t.as('head').get('/api/users')).status, 403);
    assert.equal((await t.as('admin').get('/api/users')).status, 200);
  });

  it('lets only admin create users and validates input', async () => {
    const bad = await t.as('admin').post('/api/users', { login: 'x', fullName: 'A', role: 'boss', password: '1' });
    assert.equal(bad.status, 400);
    const ok = await t.as('admin').post('/api/users', { login: 'newmgr', fullName: 'New Manager', role: 'manager', password: 'Another#1234' });
    assert.equal(ok.status, 201);
    assert.equal((await t.as('admin').post('/api/users', { login: 'newmgr', fullName: 'Dup Manager', role: 'manager', password: 'Another#1234' })).status, 409);
  });

  it('blocks a deactivated user immediately', async () => {
    const created = await t.as('admin').post('/api/users', { login: 'temp', fullName: 'Temp User', role: 'manager', password: 'Another#1234' });
    const login = await t.api.post('/api/auth/login').send({ login: 'temp', password: 'Another#1234' });
    assert.equal(login.status, 200);
    await t.as('admin').patch(`/api/users/${created.body.id}`, { active: false });
    const me = await t.api.get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    assert.equal(me.status, 401);
  });

  it('does not let an admin disable themselves', async () => {
    const res = await t.as('admin').patch(`/api/users/${t.users.admin.id}`, { active: false });
    assert.equal(res.status, 400);
  });

  it('changes own password', async () => {
    const wrong = await t.as('m2').post('/api/auth/change-password', { oldPassword: 'nope', newPassword: 'Brand#New123' });
    assert.equal(wrong.status, 400);
    const ok = await t.as('m2').post('/api/auth/change-password', { oldPassword: PASSWORD, newPassword: 'Brand#New123' });
    assert.equal(ok.status, 204);
    assert.equal((await t.api.post('/api/auth/login').send({ login: 'm2', password: 'Brand#New123' })).status, 200);
  });
});

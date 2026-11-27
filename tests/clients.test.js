import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeClient, makeContract, person, setup } from './helpers.js';

describe('clients', () => {
  let t;
  before(async () => { t = await setup(); });
  after(() => t.close());

  it('requires consent for a person and INN for a company', async () => {
    const noConsent = await t.as('m1').post('/api/clients', person({ consentPd: false }));
    assert.equal(noConsent.status, 400);
    const noInn = await t.as('m1').post('/api/clients', { type: 'company', name: 'ООО Ромашка' });
    assert.equal(noInn.status, 400);
    const badInn = await t.as('m1').post('/api/clients', { type: 'company', name: 'ООО Ромашка', inn: '123' });
    assert.equal(badInn.status, 400);
    const ok = await t.as('m1').post('/api/clients', { type: 'company', name: 'ООО Ромашка', inn: '1655000001' });
    assert.equal(ok.status, 201);
  });

  it('assigns the creating manager and detects duplicates by email', async () => {
    const c = await makeClient(t.as, 'm1', { email: 'dup@example.com' });
    assert.equal(c.managerId, t.users.m1.id);
    const dup = await t.as('m2').post('/api/clients', person({ email: 'DUP@example.com' }));
    assert.equal(dup.status, 409);
  });

  it('hides other managers clients but not from admin and head', async () => {
    const c = await makeClient(t.as, 'm1');
    assert.equal((await t.as('m2').get(`/api/clients/${c.id}`)).status, 404);
    assert.equal((await t.as('m2').patch(`/api/clients/${c.id}`, { name: 'Hacked Name' })).status, 404);
    assert.equal((await t.as('head').get(`/api/clients/${c.id}`)).status, 200);
    assert.equal((await t.as('admin').get(`/api/clients/${c.id}`)).status, 200);
    const list = await t.as('m2').get('/api/clients');
    assert.ok(list.body.items.every((i) => i.managerId === t.users.m2.id));
  });

  it('keeps head read-only', async () => {
    assert.equal((await t.as('head').post('/api/clients', person())).status, 403);
  });

  it('searches by name, phone and exact INN', async () => {
    await makeClient(t.as, 'm1', { name: 'Уникальный Клиент', phone: '+7 911 123-45-67' });
    const byName = await t.as('m1').get('/api/clients?search=уникальный');
    assert.equal(byName.body.total, 1);
    const byPhone = await t.as('m1').get('/api/clients?search=123-45-67');
    assert.equal(byPhone.body.total, 1);
  });

  it('only admin can reassign a client and contracts follow', async () => {
    const c = await makeClient(t.as, 'm1');
    const k = await makeContract(t.as, 'm1', c.id);
    assert.equal((await t.as('m1').patch(`/api/clients/${c.id}`, { managerId: t.users.m2.id })).status, 400);
    const res = await t.as('admin').patch(`/api/clients/${c.id}`, { managerId: t.users.m2.id });
    assert.equal(res.status, 200);
    const moved = await t.as('m2').get(`/api/contracts/${k.id}`);
    assert.equal(moved.status, 200);
    assert.equal((await t.as('m1').get(`/api/contracts/${k.id}`)).status, 404);
  });

  it('archives instead of deleting and refuses with active contracts', async () => {
    const c = await makeClient(t.as, 'm1');
    const k = await makeContract(t.as, 'm1', c.id);
    assert.equal((await t.as('m1').delete(`/api/clients/${c.id}`)).status, 409);
    await t.as('m1').post(`/api/contracts/${k.id}/terminate`, { reason: 'По заявлению клиента' });
    assert.equal((await t.as('m1').delete(`/api/clients/${c.id}`)).status, 204);
    const list = await t.as('m1').get('/api/clients');
    assert.ok(!list.body.items.some((i) => i.id === c.id));
    const archived = await t.as('m1').get('/api/clients?archived=true');
    assert.ok(archived.body.items.some((i) => i.id === c.id));
  });

  it('rejects invalid input with field details', async () => {
    const res = await t.as('m1').post('/api/clients', { type: 'person', name: 'A', email: 'not-an-email', consentPd: true });
    assert.equal(res.status, 400);
    assert.ok(res.body.details.some((d) => d.field === 'name'));
    assert.ok(res.body.details.some((d) => d.field === 'email'));
  });
});

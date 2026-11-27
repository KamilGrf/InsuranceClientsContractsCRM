import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dayOffset, makeClient, makeContract, setup } from './helpers.js';

describe('contracts', () => {
  let t;
  let client;
  before(async () => {
    t = await setup();
    client = await makeClient(t.as, 'm1');
  });
  after(() => t.close());

  it('generates a number and stores payments', async () => {
    const k = await makeContract(t.as, 'm1', client.id, {
      insuredObject: { plate: 'А123ВС16' },
      payments: [{ dueDate: dayOffset(-300), amount: 5000 }, { dueDate: dayOffset(-120), amount: 5000 }],
    });
    assert.match(k.number, /^OSAGO-\d{4}-\d{6}$/);
    assert.equal(k.payments.length, 2);
    assert.equal(k.premium, '10000.00');
    assert.equal(k.insuredObject.plate, 'А123ВС16');
    assert.equal(k.managerId, t.users.m1.id);
  });

  it('rejects wrong dates, negative money and duplicate numbers', async () => {
    const base = { clientId: client.id, insuranceTypeId: 1, startDate: dayOffset(10), endDate: dayOffset(5), premium: 100, sumInsured: 1000 };
    assert.equal((await t.as('m1').post('/api/contracts', base)).status, 400);
    assert.equal((await t.as('m1').post('/api/contracts', { ...base, endDate: dayOffset(100), premium: -1 })).status, 400);
    const first = await t.as('m1').post('/api/contracts', { ...base, endDate: dayOffset(100), number: 'MANUAL-1' });
    assert.equal(first.status, 201);
    assert.equal((await t.as('m1').post('/api/contracts', { ...base, endDate: dayOffset(100), number: 'MANUAL-1' })).status, 409);
  });

  it('does not let a manager create contracts for foreign clients', async () => {
    const res = await t.as('m2').post('/api/contracts', { clientId: client.id, insuranceTypeId: 1, startDate: dayOffset(0), endDate: dayOffset(365), premium: 1, sumInsured: 1 });
    assert.equal(res.status, 404);
  });

  it('renews once, linking to the previous contract', async () => {
    const old = await makeContract(t.as, 'm1', client.id, { endDate: dayOffset(10) });
    const renewed = await t.as('m1').post(`/api/contracts/${old.id}/renew`, { endDate: dayOffset(375) });
    assert.equal(renewed.status, 201);
    assert.equal(renewed.body.previousContractId, old.id);
    assert.equal(renewed.body.startDate, old.endDate);
    const again = await t.as('m1').post(`/api/contracts/${old.id}/renew`, { endDate: dayOffset(400) });
    assert.equal(again.status, 409);
  });

  it('terminates only active contracts and freezes them', async () => {
    const k = await makeContract(t.as, 'm1', client.id);
    assert.equal((await t.as('m1').post(`/api/contracts/${k.id}/terminate`, { reason: 'x' })).status, 400);
    const done = await t.as('m1').post(`/api/contracts/${k.id}/terminate`, { reason: 'По заявлению клиента' });
    assert.equal(done.body.status, 'terminated');
    assert.equal((await t.as('m1').post(`/api/contracts/${k.id}/terminate`, { reason: 'Повторно' })).status, 409);
    assert.equal((await t.as('m1').patch(`/api/contracts/${k.id}`, { premium: 1 })).status, 409);
  });

  it('activates a draft and edits only allowed fields', async () => {
    const d = await makeContract(t.as, 'm1', client.id, { status: 'draft' });
    assert.equal(d.status, 'draft');
    const patched = await t.as('m1').patch(`/api/contracts/${d.id}`, { status: 'active', premium: 12345.5 });
    assert.equal(patched.body.status, 'active');
    assert.equal(patched.body.premium, '12345.50');
    assert.equal((await t.as('m1').patch(`/api/contracts/${d.id}`, { endDate: dayOffset(-500) })).status, 400);
  });

  it('filters expiring contracts and sorts by end date', async () => {
    const c2 = await makeClient(t.as, 'm2');
    await makeContract(t.as, 'm2', c2.id, { endDate: dayOffset(5) });
    await makeContract(t.as, 'm2', c2.id, { endDate: dayOffset(200) });
    const res = await t.as('m2').get('/api/contracts?expiringDays=30');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.items[0].daysLeft, 5);
  });

  it('handles payments: add, mark paid, no double payment', async () => {
    const k = await makeContract(t.as, 'm1', client.id);
    const p = await t.as('m1').post(`/api/contracts/${k.id}/payments`, { dueDate: dayOffset(30), amount: 2500 });
    assert.equal(p.status, 201);
    const paid = await t.as('m1').post(`/api/payments/${p.body.id}/pay`, {});
    assert.equal(paid.status, 200);
    assert.ok(paid.body.paidAt);
    assert.equal((await t.as('m1').post(`/api/payments/${p.body.id}/pay`, {})).status, 409);
    assert.equal((await t.as('m2').post(`/api/payments/${p.body.id}/pay`, {})).status, 404);
  });

  it('refuses new payments on a terminated contract', async () => {
    const k = await makeContract(t.as, 'm1', client.id);
    await t.as('m1').post(`/api/contracts/${k.id}/terminate`, { reason: 'По заявлению клиента' });
    const res = await t.as('m1').post(`/api/contracts/${k.id}/payments`, { dueDate: dayOffset(5), amount: 100 });
    assert.equal(res.status, 409);
  });

  it('writes an audit trail visible only to admin', async () => {
    assert.equal((await t.as('m1').get('/api/audit')).status, 403);
    const res = await t.as('admin').get('/api/audit?entity=contract');
    assert.equal(res.status, 200);
    assert.ok(res.body.items.some((i) => i.action === 'renew'));
  });
});

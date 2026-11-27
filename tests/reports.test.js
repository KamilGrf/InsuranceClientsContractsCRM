import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dayOffset, makeClient, makeContract, setup } from './helpers.js';

describe('reports', () => {
  let t;
  before(async () => {
    t = await setup();
    const c1 = await makeClient(t.as, 'm1');
    const c2 = await makeClient(t.as, 'm2', { name: '=HYPERLINK("http://evil")' });
    // m1: one expiring active contract, one ended 30 days ago and renewed, one ended and not renewed.
    await makeContract(t.as, 'm1', c1.id, { endDate: dayOffset(10), premium: 1000 });
    const renewed = await makeContract(t.as, 'm1', c1.id, { startDate: dayOffset(-395), endDate: dayOffset(-30), premium: 2000 });
    await t.as('m1').post(`/api/contracts/${renewed.id}/renew`, { startDate: dayOffset(-30), endDate: dayOffset(335) });
    await makeContract(t.as, 'm1', c1.id, { startDate: dayOffset(-400), endDate: dayOffset(-40), premium: 3000 });
    await makeContract(t.as, 'm2', c2.id, { endDate: dayOffset(200), premium: 7000 });
  });
  after(() => t.close());

  it('scopes the summary to the manager and counts everything for head', async () => {
    const m1 = (await t.as('m1').get('/api/reports/summary')).body;
    assert.equal(m1.clients, 1);
    assert.equal(m1.expiringIn30Days, 1);
    assert.equal(m1.contracts.expired.count, 2);
    assert.equal(m1.contracts.active.count, 2);
    const all = (await t.as('head').get('/api/reports/summary')).body;
    assert.equal(all.clients, 2);
    assert.equal(all.contracts.active.count, 3);
  });

  it('computes the renewal rate over the last 90 days', async () => {
    const s = (await t.as('m1').get('/api/reports/summary')).body;
    assert.equal(s.renewal.ended90Days, 2);
    assert.equal(s.renewal.renewed, 1);
    assert.equal(s.renewal.rate, 0.5);
  });

  it('exposes manager statistics only to admin and head', async () => {
    assert.equal((await t.as('m1').get('/api/reports/managers')).status, 403);
    const res = await t.as('head').get('/api/reports/managers');
    assert.equal(res.status, 200);
    const m1 = res.body.items.find((i) => i.managerId === t.users.m1.id);
    assert.equal(m1.renewalRate, 0.5);
    assert.equal(m1.activeContracts, 2);
  });

  it('exports CSV with BOM and neutralises formula injection', async () => {
    const res = await t.as('head').get('/api/reports/contracts.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.ok(res.text.startsWith('﻿"Номер"'));
    assert.ok(res.text.includes(`"'=HYPERLINK`));
    assert.ok(!res.text.includes(`;"=HYPERLINK`));
    const scoped = await t.as('m1').get('/api/reports/contracts.csv?status=active');
    assert.equal(scoped.text.trim().split('\r\n').length, 3);
  });
});

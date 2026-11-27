import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as db from '../src/db/index.js';
import { dispatchPending, expireContracts, generateReminders, runDailyJob } from '../src/services/reminders.js';
import { dayOffset, makeClient, makeContract, setup } from './helpers.js';

describe('reminders and expiry', () => {
  let t;
  let client;
  before(async () => {
    t = await setup();
    client = await makeClient(t.as, 'm1', { email: 'client@example.com' });
  });
  after(() => t.close());

  const notices = async (contractId) => (await db.query('SELECT kind, recipient, channel, status FROM notifications WHERE contract_id = $1 ORDER BY recipient', [contractId])).rows;

  it('marks overdue active contracts as expired', async () => {
    const k = await makeContract(t.as, 'm1', client.id, { startDate: dayOffset(-400), endDate: dayOffset(-1) });
    assert.equal(await expireContracts(), 1);
    assert.equal((await t.as('m1').get(`/api/contracts/${k.id}`)).body.status, 'expired');
  });

  it('creates one reminder per recipient at the nearest threshold and is idempotent', async () => {
    const k = await makeContract(t.as, 'm1', client.id, { endDate: dayOffset(10) });
    assert.equal(await generateReminders([30, 14, 7]), 2);
    assert.equal(await generateReminders([30, 14, 7]), 0);
    const rows = await notices(k.id);
    assert.deepEqual(rows.map((r) => `${r.recipient}:${r.kind}`), ['client:renewal_14', 'manager:renewal_14']);
  });

  it('ignores contracts beyond the largest threshold and already renewed ones', async () => {
    const far = await makeContract(t.as, 'm1', client.id, { endDate: dayOffset(90) });
    const renewedOld = await makeContract(t.as, 'm1', client.id, { endDate: dayOffset(5) });
    await t.as('m1').post(`/api/contracts/${renewedOld.id}/renew`, { endDate: dayOffset(370) });
    await generateReminders([30, 14, 7]);
    assert.equal((await notices(far.id)).length, 0);
    assert.equal((await notices(renewedOld.id)).length, 0);
  });

  it('skips the client notice without e-mail or consent', async () => {
    const noMail = await t.as('m1').post('/api/clients', { type: 'person', name: 'Без Почты', consentPd: true });
    const k = await makeContract(t.as, 'm1', noMail.body.id, { endDate: dayOffset(3) });
    await generateReminders([30, 14, 7]);
    assert.deepEqual((await notices(k.id)).map((r) => r.recipient), ['manager']);
  });

  it('delivers client notices through the log channel and exposes manager notices in-app', async () => {
    const before = await db.query(`SELECT count(*) FROM notifications WHERE status = 'pending'`);
    assert.ok(Number(before.rows[0].count) > 0);
    const log = console.log;
    console.log = () => {};
    const res = await dispatchPending();
    console.log = log;
    assert.ok(res.sent > 0);
    assert.equal(res.failed, 0);
    const mine = await t.as('m1').get('/api/notifications?unread=true');
    assert.equal(mine.status, 200);
    assert.ok(mine.body.unread > 0);
    assert.ok(mine.body.items.every((n) => n.channel === 'inapp'));
    assert.equal((await t.as('m2').get('/api/notifications')).body.total, 0);
    await t.as('m1').post('/api/notifications/read-all', {});
    assert.equal((await t.as('m1').get('/api/notifications')).body.unread, 0);
  });

  it('runs the daily job only for admin', async () => {
    assert.equal((await t.as('m1').post('/api/notifications/run', {})).status, 403);
    const res = await t.as('admin').post('/api/notifications/run', {});
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['created', 'expired', 'failed', 'sent']);
    const direct = await runDailyJob();
    assert.equal(direct.created, 0);
  });
});

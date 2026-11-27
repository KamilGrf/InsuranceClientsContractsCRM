import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeClient, makeContract, setup } from './helpers.js';

describe('inquiries', () => {
  let t;
  let client;
  before(async () => {
    t = await setup();
    client = await makeClient(t.as, 'm1');
  });
  after(() => t.close());

  const create = (over = {}) => t.as('m1').post('/api/inquiries', { clientId: client.id, type: 'question', subject: 'Вопрос по полису', ...over });

  it('assigns new inquiries to the client manager', async () => {
    const res = await create();
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'new');
    assert.equal(res.body.assigneeId, t.users.m1.id);
  });

  it('refuses a contract that belongs to another client', async () => {
    const other = await makeClient(t.as, 'm1');
    const k = await makeContract(t.as, 'm1', other.id);
    assert.equal((await create({ contractId: k.id })).status, 400);
  });

  it('enforces the status workflow and sets closed_at', async () => {
    const inq = (await create()).body;
    assert.equal((await t.as('m1').patch(`/api/inquiries/${inq.id}`, { status: 'resolved' })).body.status, 'resolved');
    const closed = await t.as('m1').get(`/api/inquiries/${inq.id}`);
    assert.ok(closed.body.closedAt);
    const reopened = await t.as('m1').patch(`/api/inquiries/${inq.id}`, { status: 'in_progress' });
    assert.equal(reopened.body.closedAt, null);
    const bad = await t.as('m1').patch(`/api/inquiries/${inq.id}`, { status: 'new' });
    assert.equal(bad.status, 409);
  });

  it('keeps comments in order and hides inquiries from other managers', async () => {
    const inq = (await create()).body;
    await t.as('m1').post(`/api/inquiries/${inq.id}/comments`, { body: 'Первый' });
    await t.as('m1').post(`/api/inquiries/${inq.id}/comments`, { body: 'Второй' });
    const full = await t.as('m1').get(`/api/inquiries/${inq.id}`);
    assert.deepEqual(full.body.comments.map((c) => c.body), ['Первый', 'Второй']);
    assert.equal((await t.as('m2').get(`/api/inquiries/${inq.id}`)).status, 404);
    assert.equal((await t.as('head').get(`/api/inquiries/${inq.id}`)).status, 200);
    assert.equal((await t.as('head').post(`/api/inquiries/${inq.id}/comments`, { body: 'x' })).status, 403);
  });

  it('lets only admin reassign', async () => {
    const inq = (await create()).body;
    assert.equal((await t.as('m1').patch(`/api/inquiries/${inq.id}`, { assigneeId: t.users.m2.id })).status, 400);
    const res = await t.as('admin').patch(`/api/inquiries/${inq.id}`, { assigneeId: t.users.m2.id });
    assert.equal(res.body.assigneeId, t.users.m2.id);
    assert.equal((await t.as('m2').get(`/api/inquiries/${inq.id}`)).status, 200);
  });
});

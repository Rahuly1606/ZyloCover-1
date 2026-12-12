// Read-side integration tests: create the ledger with public product endpoints,
// not hand-inserted payment records. Isolated MongoDB replica set; no real INR.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import * as ledger from '../src/services/ledger.js';
const base = '/api/v1';
const get = (who, path, query = {}) => who.agent.get(base + path).query(query);
let fixture, admin, first, second, eventId, firstPolicy, secondPolicy;
before(async () => {
  fixture = await startFixture();
  admin = await fixture.makeUser({ role: 'admin' });
  const profile = { city: 'Mumbai', occupation: 'delivery', platform: 'Fictional test app' };
  first = await fixture.makeUser({ profile });
  second = await fixture.makeUser({ profile });
  const { name, terms } = illustrativePlans()[0];
  const plan = (await admin.agent.post(`${base}/admin/plans`).send({ name, terms }).expect(201))
    .body.data;
  const activate = async (who) => {
    const draft = (await who.agent.post(`${base}/policies`).send({ planId: plan.id }).expect(201))
      .body.data;
    return (await who.agent.post(`${base}/policies/${draft.id}/activate`).send({}).expect(200)).body
      .data;
  };
  firstPolicy = await activate(first);
  secondPolicy = await activate(second);
  const observation = {
    type: 'rain',
    city: 'Mumbai',
    value: 120,
    unit: 'mm',
    durationHours: 24,
    aggregation: 'total',
    timestamp: new Date().toISOString(),
  };
  eventId = (await admin.agent.post(`${base}/admin/events/simulate`).send(observation).expect(201))
    .body.data.event.id;
});
after(async () => {
  if (fixture) await fixture.close();
});

test('workers see only their own persisted payment and matching simulated transaction', async () => {
  for (const [who, policy] of [
    [first, firstPolicy],
    [second, secondPolicy],
  ]) {
    const paid = await get(who, '/payouts', {
      eventId,
      status: 'PAID',
      limit: 1,
      sort: 'oldest',
    }).expect(200);
    assert.equal(paid.body.meta.total, 1);
    const p = paid.body.data[0];
    assert.equal(p.ownerId, String(who.user._id));
    assert.equal(p.policyId, policy.id);
    assert.equal(p.eventId, eventId);
    assert.ok(p.evaluationId);
    assert.equal(p.status, 'PAID');
    assert.equal(p.source, 'simulated');
    assert.equal(p.simulated, true);
    assert.ok(p.paidAt);
    assert.equal(p.amountPaise, 90000); // 60,000 paise × saved severe tier of 150% × 1 day.
    const txs = await get(who, '/transactions', { eventId, payoutId: p.id }).expect(200);
    assert.equal(txs.body.meta.total, 1);
    const t = txs.body.data[0];
    assert.equal(t.ownerId, p.ownerId);
    assert.equal(t.payoutId, p.id);
    assert.equal(t.amountPaise, p.amountPaise);
    assert.equal(t.simulated, true);
  }
  const secondPayout = (await get(second, '/payouts', { eventId }).expect(200)).body.data[0];
  assert.equal(
    (await get(first, '/transactions', { payoutId: secondPayout.id }).expect(200)).body.meta.total,
    0,
  );
  assert.equal(
    (await get(first, '/payouts', { policyId: secondPolicy.id }).expect(200)).body.meta.total,
    0,
  );
  // A caller of the service, not just the router, cannot replace the account scope.
  assert.equal(
    (
      await ledger.listOwnPayouts(first.user, {
        page: 1,
        limit: 10,
        sort: 'newest',
        ownerId: String(second.user._id),
      })
    ).data[0].ownerId,
    String(first.user._id),
  );
});

test('operator payout filters paginate the real ledger; worker lists cannot accept a supplied owner', async () => {
  const all = await get(admin, '/admin/payouts', {
    eventId,
    status: 'PAID',
    limit: 1,
    sort: 'oldest',
  }).expect(200);
  assert.deepEqual([all.body.meta.total, all.body.meta.limit, all.body.data.length], [2, 1, 1]);
  const next = await get(admin, '/admin/payouts', {
    eventId,
    status: 'PAID',
    limit: 1,
    sort: 'oldest',
    page: 2,
  }).expect(200);
  assert.notEqual(next.body.data[0].id, all.body.data[0].id);
  assert.equal(
    (await get(admin, '/admin/payouts', { ownerId: String(second.user._id) }).expect(200)).body
      .data[0].policyId,
    secondPolicy.id,
  );
  for (const path of ['/payouts', '/transactions', '/notifications'])
    await get(first, path, { ownerId: String(second.user._id) }).expect(400);
  await get(admin, '/admin/payouts', { status: 'unrecognized' }).expect(400);
  await get(first, '/transactions', { limit: 0 }).expect(400);
});

test('notification read is owner-scoped, concurrent-idempotent and audited once', async () => {
  const unread = await get(first, '/notifications', { unread: 'true', eventId }).expect(200);
  const n = unread.body.data[0];
  assert.ok(n?.title);
  assert.ok(n.message);
  assert.equal(n.readAt, null);
  const read = (who, id, body = {}) =>
    who.agent.patch(`${base}/notifications/${id}/read`).send(body);
  const foreign = await read(second, n.id).expect(404);
  const missing = await read(second, String(new mongoose.Types.ObjectId())).expect(404);
  assert.deepEqual(foreign.body.error, missing.body.error);
  await read(first, n.id, { readAt: new Date().toISOString() }).expect(400);
  const results = await Promise.all(Array.from({ length: 3 }, () => read(first, n.id).expect(200)));
  const saved = results[0].body.data.readAt;
  assert.ok(Number.isFinite(Date.parse(saved)));
  for (const r of results) assert.equal(r.body.data.readAt, saved);
  const seen = await get(first, '/notifications', { unread: 'false', eventId }).expect(200);
  assert.ok(seen.body.data.some((row) => row.id === n.id && row.readAt === saved));
  const audit = await get(admin, '/admin/audit', {
    entityId: n.id,
    action: 'notification.read',
  }).expect(200);
  assert.equal(audit.body.meta.total, 1);
});

test('ledger endpoints require a session and role; retries reject user-specified payment values', async () => {
  const p = (await get(first, '/payouts', { eventId }).expect(200)).body.data[0];
  for (const path of ['/payouts', '/transactions', '/notifications', '/admin/payouts'])
    await request(fixture.app)
      .get(base + path)
      .expect(401);
  await request(fixture.app).post(`${base}/admin/payouts/${p.id}/retry`).send({}).expect(401);
  await get(first, '/admin/payouts').expect(403);
  for (const path of ['/payouts', '/transactions', '/notifications'])
    await get(admin, path).expect(403);
  await first.agent.post(`${base}/admin/payouts/${p.id}/retry`).send({}).expect(403);
  await admin.agent
    .post(`${base}/admin/payouts/${p.id}/retry`)
    .send({ amountPaise: 1, status: 'PAID' })
    .expect(400);
  await admin.agent.post(`${base}/admin/payouts/not-an-id/retry`).send({}).expect(400);
  assert.equal(
    (await get(first, '/transactions', { payoutId: p.id }).expect(200)).body.meta.total,
    1,
  );
  const query = { page: 1, limit: 1, sort: 'newest' };
  assert.throws(
    () => ledger.listAdminPayouts(first.user, query),
    (e) => e.status === 403,
  );
  assert.throws(
    () => ledger.listOwnTransactions(admin.user, query),
    (e) => e.status === 403,
  );
  await assert.rejects(ledger.retryFailedPayout(first.user, p.id), (e) => e.status === 403);
});

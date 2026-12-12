// Isolated real replica set only. All users and observations here are test fixtures.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import { Plan } from '../src/models/Plan.js';
import { Policy } from '../src/models/Policy.js';
import { Event } from '../src/models/Event.js';
import { Evaluation } from '../src/models/Evaluation.js';
import { Audit } from '../src/models/Audit.js';
import { draftFields } from '../src/services/policies.js';
import { listEventEvaluations, listOwnEvaluations } from '../src/services/eligibility.js';
import { advanceEvent, recordReceipt } from '../src/services/eventPipeline.js';
import { createProviderIngest, processEvent } from '../src/services/events.js';
import { transaction } from '../src/utils/transaction.js';
let f, admin, worker, other, plan;
const api = '/api/v1',
  day = 86_400_000;
const mk = (who, fields = {}) =>
  new Policy({
    ...draftFields(who.user, plan),
    status: 'ACTIVE',
    startsAt: new Date(Date.now() - 3 * day),
    endsAt: new Date(Date.now() + 10 * day),
    ...fields,
  });
const input = (patch = {}) => ({
  type: 'rain',
  unit: 'mm',
  value: 120,
  city: 'Mumbai',
  durationHours: 24,
  aggregation: 'total',
  timestamp: new Date().toISOString(),
  ...patch,
});
const sim = (body) => admin.agent.post(`${api}/admin/events/simulate`).send(body);
const process = (id, who = admin) => who.agent.post(`${api}/admin/events/${id}/process`).send({});
const mine = (who, filter = {}) => who.agent.get(`${api}/evaluations`).query(filter);
const byEvent = (id, filter = {}) =>
  admin.agent.get(`${api}/admin/events/${id}/evaluations`).query(filter);
before(async () => {
  f = await startFixture();
  admin = await f.makeUser({ role: 'admin' });
  worker = await f.makeUser({
    profile: { city: 'Mumbai', occupation: 'delivery', platform: 'Fixture platform' },
  });
  other = await f.makeUser({
    profile: { city: 'Delhi', occupation: 'courier', platform: 'Fixture platform' },
  });
  const def = illustrativePlans()[0];
  plan = await Plan.create({ name: def.name, terms: def.terms, active: true, version: 1 });
});
after(async () => {
  if (f) await f.close();
});
beforeEach(async () => {
  // Never clear an externally supplied database. The harness creates its own mongod.
  await Promise.all([Evaluation, Policy, Event, Audit].map((m) => m.deleteMany({})));
});
test('saves all rules and snapshot identity for eligible and out-of-area workers, with scoped paginated explanations', async () => {
  const p = await mk(worker).save(),
    q = await mk(other).save();
  const event = (await sim(input()).expect(201)).body.data.event;
  assert.deepEqual(
    event.trace.slice(3, 5).map((t) => t.stage),
    ['POLICIES_FOUND', 'ELIGIBILITY_EVALUATED'],
  );
  const list = await byEvent(event.id, { limit: 1, sort: 'oldest' }).expect(200);
  assert.equal(list.body.meta.total, 2);
  assert.equal(list.body.data.length, 1);
  const e = (await mine(worker, { eventId: event.id }).expect(200)).body.data[0];
  assert.equal(e.outcome, 'ELIGIBLE');
  assert.equal(e.ruleResults.length, 7);
  assert.equal(e.policyId, String(p._id));
  assert.equal(e.ownerId, String(worker.user._id));
  assert.equal(e.source, 'simulated');
  assert.equal(e.policyName, p.snapshot.name);
  assert.equal(e.planVersion, p.snapshot.version);
  assert.equal(e.severity, 'severe');
  const fail = (await byEvent(event.id, { outcome: 'INELIGIBLE' }).expect(200)).body.data[0];
  assert.equal(fail.policyId, String(q._id));
  assert.equal(fail.ruleResults[2].passed, false);
  assert.ok(fail.ruleResults[2].reason.includes('Delhi'));
  assert.equal((await mine(other, { policyId: String(p._id) }).expect(200)).body.meta.total, 0);
  await mine(worker, { ownerId: String(other.user._id) }).expect(400);
  await byEvent(event.id, { outcome: 'PAID' }).expect(400);
  assert.equal(await Audit.countDocuments({ action: 'evaluation.recorded' }), 2);
  await request(f.app).get(`${api}/evaluations`).expect(401);
  await request(f.app).post(`${api}/admin/events/${event.id}/process`).send({}).expect(401);
  await process(event.id, worker).expect(403);
  await worker.agent.get(`${api}/admin/events/${event.id}/evaluations`).expect(403);
  await mine(admin).expect(403);
  await assert.rejects(
    listEventEvaluations(worker.user, event.id, { page: 1, limit: 1 }),
    (err) => err.status === 403,
  );
  assert.throws(
    () => listOwnEvaluations(admin.user, { page: 1, limit: 1 }),
    (err) => err.status === 403,
  );
  await assert.rejects(processEvent(worker.user, event.id), (err) => err.status === 403);
});
test('concurrent equivalent submissions and reprocessing do not duplicate or revise decisions/audit/trace', async () => {
  const p = await mk(worker).save(),
    o = input();
  const responses = await Promise.all(Array.from({ length: 6 }, () => sim(o)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 201]);
  const event = responses[0].body.data.event;
  const before = await Evaluation.findOne({ eventId: event.id }).lean();
  // Mutating the policy budget after an as-of decision cannot change that record.
  await Policy.updateOne(
    { _id: p._id },
    { $set: { paidPaise: p.snapshot.terms.annualLimitPaise } },
  );
  await mk(other).save();
  const again = await Promise.all(Array.from({ length: 5 }, () => process(event.id)));
  assert.ok(again.every((r) => r.status === 200));
  assert.equal(await Evaluation.countDocuments({ eventId: event.id }), 1);
  assert.deepEqual(await Evaluation.findOne({ eventId: event.id }).lean(), before);
  for (const stage of ['POLICIES_FOUND', 'ELIGIBILITY_EVALUATED']) {
    assert.equal(again[0].body.data.trace.filter((t) => t.stage === stage).length, 1);
    assert.equal(
      await Audit.countDocuments({ entityId: event.id, action: 'event.' + stage.toLowerCase() }),
      1,
    );
  }
  assert.equal(
    await Audit.countDocuments({ entityId: String(before._id), action: 'evaluation.recorded' }),
    1,
  );
});
test('another verified source for the same physical window triggers a deterministic manual check, not an accusation', async () => {
  const p = await mk(worker).save(),
    o = input();
  const first = (await sim(o).expect(201)).body.data.event;
  // Test double for an external adapter in this disposable DB. No demo seed,
  // user-facing live claim, or actual provider fetch is made by this test.
  const second = await createProviderIngest('isolated-test-adapter')({ ...o, value: o.value - 1 });
  const a = await Evaluation.findOne({ policyId: p._id, eventId: first.id }).lean();
  const b = await Evaluation.findOne({ policyId: p._id, eventId: second.event.id }).lean();
  assert.equal(a.outcome, 'ELIGIBLE');
  assert.equal(b.outcome, 'NEEDS_REVIEW');
  assert.equal(b.ruleResults[0].passed, null);
  assert.ok(b.reviewReasons[0].includes('reconcile'));
  assert.equal(b.source, 'live');
});
test('an existing historical payout fixture is detected by the real pairs query, including non-terminal states', async () => {
  const p = await mk(worker).save(),
    o = input(),
    windowEnd = new Date(o.timestamp);
  const id = await transaction(async (s) => {
    const e = new Event({
      type: o.type,
      city: o.city,
      value: o.value,
      unit: o.unit,
      durationHours: 24,
      aggregation: 'total',
      source: 'simulated',
      canonical: true,
      windowStart: new Date(+windowEnd - day),
      windowEnd,
      status: 'RECEIVED',
    });
    await recordReceipt(e, admin.user._id, s);
    await advanceEvent(e, 'VALIDATED', 'Validated test fixture.', admin.user._id, s);
    await advanceEvent(e, 'VERIFIED', 'Verified simulated fixture.', admin.user._id, s);
    return e._id;
  });
  // Synthetic pre-existing authorization in the isolated test database only.
  // In production this collection is read, never written, by eligibility.
  await mongoose.connection.db.collection('payouts').insertOne({
    policyId: p._id,
    eventId: id,
    ownerId: p.ownerId,
    status: 'PENDING',
    amountPaise: 100,
    idempotencyKey: createHash('sha256').update(`${p._id}:${id}`).digest('hex'),
  });
  await process(String(id)).expect(200);
  const e = await Evaluation.findOne({ policyId: p._id, eventId: id }).lean();
  assert.equal(e.outcome, 'INELIGIBLE');
  assert.equal(e.ruleResults[6].passed, false);
  assert.equal(e.perEventRemainingPaise, p.snapshot.terms.perEventLimitPaise - 100);
});
test('a batch write failure rolls back its decisions, cursor and audit; replay resumes the verified event', async (t) => {
  await mk(worker).save();
  const o = input();
  const save = Audit.prototype.save;
  const intercept = t.mock.method(Audit.prototype, 'save', function (opts) {
    if (this.action === 'evaluation.recorded') throw new Error('Test-only audit unavailability');
    return save.call(this, opts);
  });
  await sim(o).expect(500);
  intercept.mock.restore();
  const e = await Event.findOne({ windowEnd: new Date(o.timestamp) }).lean();
  assert.ok(e.verifiedAt);
  assert.equal(e.eligibilityProgress.batch, 0);
  assert.equal(await Evaluation.countDocuments({ eventId: e._id }), 0);
  assert.ok(!e.trace.some((t) => t.stage === 'POLICIES_FOUND'));
  await process(String(e._id)).expect(200);
  assert.equal(await Evaluation.countDocuments({ eventId: e._id }), 1);
  assert.equal(await Audit.countDocuments({ action: 'evaluation.recorded' }), 1);
});
test('multi-batch evaluation uses stable policy cursor and keeps per-worker results off the event trace', async () => {
  await mk(worker).save();
  await Policy.insertMany(
    Array.from({ length: 34 }, () =>
      mk(other, { status: 'DRAFT', startsAt: null, endsAt: null }).toObject(),
    ),
  );
  const e = (await sim(input()).expect(201)).body.data.event;
  const db = await Event.findById(e.id).lean();
  assert.equal(db.eligibilityProgress.batch, 2);
  assert.equal(db.eligibilityProgress.ELIGIBLE, 1);
  assert.equal(db.eligibilityProgress.INELIGIBLE, 34);
  assert.ok(db.eligibilityProgress.completedAt);
  assert.equal(await Evaluation.countDocuments({ eventId: e.id }), 35);
  assert.ok(e.trace.filter((t) => t.stage === 'ELIGIBILITY_EVALUATED').length === 1);
  assert.ok(!JSON.stringify(e.trace).includes(String(worker.user._id)));
  const pg = await byEvent(e.id, { limit: 10, page: 4 }).expect(200);
  assert.equal(pg.body.meta.total, 35);
  assert.equal(pg.body.data.length, 5);
});
test('rejects invalid, nonexistent and unverified event IDs and disallows client-supplied decisions', async () => {
  await process('bad').expect(400);
  await process('000000000000000000000000').expect(404);
  await byEvent('000000000000000000000000').expect(404);
  const bad = await sim(input({ unit: 'C' })).expect(400);
  const id = bad.body.error.details[0].eventId;
  await process(id).expect(409);
  await admin.agent
    .post(`${api}/admin/events/${id}/process`)
    .send({ outcome: 'ELIGIBLE' })
    .expect(400);
  assert.equal(await Evaluation.countDocuments({ eventId: id }), 0);
});

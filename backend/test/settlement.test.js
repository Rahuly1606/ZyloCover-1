import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startFixture } from '../test-support/fixture.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import { Plan } from '../src/models/Plan.js';
import { Policy } from '../src/models/Policy.js';
import { Event } from '../src/models/Event.js';
import { Evaluation } from '../src/models/Evaluation.js';
import { Payout } from '../src/models/Payout.js';
import { Transaction } from '../src/models/Transaction.js';
import { Notification } from '../src/models/Notification.js';
import { Audit } from '../src/models/Audit.js';
import { draftFields } from '../src/services/policies.js';
import { simulateEvent, processEvent, createProviderIngest } from '../src/services/events.js';
import { recordReceipt, advanceEvent } from '../src/services/eventPipeline.js';
import { runEligibility } from '../src/services/eligibility.js';
import { authorizeEvaluation } from '../src/services/settlementAuthorization.js';
import { settleEvent, retryPayout } from '../src/services/settlement.js';
import { MAX_CYCLE_ATTEMPTS } from '../src/services/settlementPosting.js';
import { recoverSettlementBatch } from '../src/jobs/settlementRecovery.js';
import { calculatePayout, payoutKey } from '../src/domain/payout.js';
import { transaction } from '../src/utils/transaction.js';
let f, worker, admin;
const day = 86400000;
const raw = (offset = 0, extra = {}) => ({
  type: 'rain',
  city: 'Mumbai',
  value: 120,
  unit: 'mm',
  durationHours: 24,
  aggregation: 'total',
  timestamp: new Date(Date.now() - offset).toISOString(),
  ...extra,
});
async function policy(overrides = {}) {
  const def = illustrativePlans()[0],
    plan = await Plan.create({
      name: def.name,
      terms: { ...def.terms, ...overrides },
      version: 1,
      active: true,
    });
  return new Policy({
    ...draftFields(worker.user, plan),
    status: 'ACTIVE',
    startsAt: new Date(Date.now() - 3 * day),
    endsAt: new Date(Date.now() + 50 * day),
  }).save();
}
// Isolate the gap between eligibility snapshot and authorization to force races
// and crash boundaries deterministically. No caller-supplied payout is inserted.
async function verified(input) {
  const windowEnd = new Date(input.timestamp),
    windowStart = new Date(+windowEnd - input.durationHours * 3600000);
  return transaction(async (s) => {
    const fields = { ...input };
    delete fields.timestamp;
    const e = new Event({
      ...fields,
      source: 'simulated',
      canonical: true,
      status: 'RECEIVED',
      windowEnd,
      windowStart,
    });
    await recordReceipt(e, admin.user._id, s);
    await advanceEvent(e, 'VALIDATED', 'Validated test observation.', admin.user._id, s);
    await advanceEvent(e, 'VERIFIED', 'Verified simulated test observation.', admin.user._id, s);
    return e._id;
  });
}
async function evaluated(input) {
  const id = await verified(input);
  await runEligibility(id, admin.user._id);
  return id;
}
const money = async (id) => {
  const p = await Policy.findById(id).lean();
  return [p.paidPaise, p.reservedPaise];
};
before(async () => {
  f = await startFixture();
  admin = await f.makeUser({ role: 'admin' });
  worker = await f.makeUser({
    profile: { city: 'Mumbai', occupation: 'delivery', platform: 'Test delivery' },
  });
});
after(async () => {
  if (f) await f.close();
});
beforeEach(async () => {
  await Promise.all(
    [Policy, Plan, Event, Evaluation, Payout, Transaction, Notification, Audit].map((M) =>
      M.deleteMany({}),
    ),
  );
});
test('integer paise pricing rounds once, clamps both limits, and rejects non-eligible decisions', () => {
  const p = {
    paidPaise: 100,
    reservedPaise: 4,
    snapshot: {
      terms: {
        dailyBenefitPaise: 101,
        severityPercent: { severe: 150 },
        annualLimitPaise: 1104,
        perEventLimitPaise: 900,
      },
    },
  };
  const d = {
    outcome: 'ELIGIBLE',
    severity: 'severe',
    coveredDays: 1,
    perEventRemainingPaise: 900,
    annualRemainingPaise: 1000,
  };
  assert.equal(calculatePayout(p, d).uncappedPaise, 152);
  assert.equal(calculatePayout(p, { ...d, coveredDays: 3 }).amountPaise, 455);
  assert.equal(calculatePayout(p, { ...d, perEventRemainingPaise: 135 }).amountPaise, 135);
  assert.equal(calculatePayout(p, { ...d, annualRemainingPaise: 1 }).amountPaise, 1);
  assert.throws(() => calculatePayout(p, { ...d, outcome: 'NEEDS_REVIEW' }));
  assert.throws(() => calculatePayout(p, { ...d, coveredDays: 2.3 }));
  const a = 'a'.repeat(24),
    b = 'b'.repeat(24);
  assert.equal(
    payoutKey(a.toUpperCase(), b),
    createHash('sha256').update(`${a}:${b}`).digest('hex'),
  );
  assert.notEqual(payoutKey(a, b), payoutKey(b, a));
});
test('concurrent simulator requests and reprocessing yield one authorization, ledger entry, notice, and transition series', async () => {
  const p = await policy(),
    input = raw();
  const replies = await Promise.all(
    Array.from({ length: 8 }, () => simulateEvent(admin.user, input)),
  );
  assert.equal(replies.filter((r) => !r.duplicate).length, 1);
  const id = replies[0].event.id;
  assert.ok(replies.every((r) => r.event.id === id && r.event.status === 'PROCESSED'));
  await Promise.all(Array.from({ length: 4 }, () => processEvent(admin.user, id)));
  assert.equal(await Payout.countDocuments(), 1);
  const out = await Payout.findOne().lean();
  assert.equal(out.status, 'PAID');
  assert.equal(out.attempts, 1);
  assert.equal(out.amountPaise, 90000);
  assert.equal(out.idempotencyKey, payoutKey(p._id, id));
  assert.deepEqual(await money(p._id), [90000, 0]);
  assert.equal(
    await Transaction.countDocuments({ payoutId: out._id, amountPaise: 90000, simulated: true }),
    1,
  );
  assert.equal(await Notification.countDocuments({ ownerId: p.ownerId, kind: 'PAID' }), 1);
  assert.deepEqual(
    (await Audit.find({ entityType: 'payout', entityId: String(out._id) }).sort({ _id: 1 })).map(
      (a) => a.action,
    ),
    ['payout.pending', 'payout.processing', 'payout.paid'],
  );
  const stages = replies[0].event.trace.map((t) => t.stage);
  for (const stage of [
    'PAYOUT_CALCULATION',
    'TRANSACTIONS',
    'NOTIFICATIONS',
    'AUDIT_LOG',
    'PROCESSED',
  ])
    assert.equal(stages.filter((x) => x === stage).length, 1);
});
test('competing events cannot spend the same annual allowance, even when all original decisions were eligible', async () => {
  const p = await policy({ perEventLimitPaise: 100000, annualLimitPaise: 100000 });
  const ids = await Promise.all([2000, 4000, 6000, 8000].map((offset) => evaluated(raw(offset))));
  assert.equal(await Evaluation.countDocuments({ outcome: 'ELIGIBLE' }), 4);
  await Promise.all(ids.map((id) => settleEvent(id, admin.user._id)));
  assert.deepEqual(
    (await Payout.find().lean()).map((p) => p.amountPaise).sort((a, b) => a - b),
    [10000, 90000],
  );
  assert.deepEqual(await money(p._id), [100000, 0]);
  assert.equal(await Transaction.countDocuments(), 2);
  assert.equal(
    await Notification.countDocuments({ kind: 'NOT_PAID', message: /Checked again/ }),
    2,
  );
  assert.equal(await Notification.countDocuments({ kind: 'PAID' }), 2);
  await Promise.all(ids.map((id) => processEvent(admin.user, id)));
  assert.equal(await Notification.countDocuments(), 4);
});
test('a committed reservation survives an interruption, is protected against a competing event, and is resumed by recovery', async () => {
  const p = await policy({ perEventLimitPaise: 90000, annualLimitPaise: 90000 });
  const id = await evaluated(raw(8000)),
    e = await Evaluation.findOne({ eventId: id });
  const reserved = await authorizeEvaluation(e._id, admin.user._id);
  assert.equal(reserved.status, 'PENDING');
  assert.deepEqual(await money(p._id), [0, 90000]);
  assert.equal(await Transaction.countDocuments(), 0);
  const other = await simulateEvent(admin.user, raw(4000));
  assert.equal((await Evaluation.findOne({ eventId: other.event.id })).outcome, 'INELIGIBLE');
  await recoverSettlementBatch({ olderThan: new Date(Date.now() + 5000) });
  assert.equal((await Event.findById(id)).status, 'PROCESSED');
  assert.deepEqual(await money(p._id), [90000, 0]);
  assert.equal(await Transaction.countDocuments(), 1);
});
test('a posting failure aborts balance, ledger, and paid notification; backoff retries only the original reservation', async (t) => {
  const p = await policy();
  const save = Transaction.prototype.save;
  let attempts = 0;
  t.mock.method(Transaction.prototype, 'save', function (options) {
    if (++attempts === 1) throw new Error('isolated simulated storage failure');
    return save.call(this, options);
  });
  const out = await simulateEvent(admin.user, raw());
  assert.equal(out.event.status, 'PROCESSED');
  const pay = await Payout.findOne().lean();
  assert.equal(pay.attempts, 2);
  assert.equal(pay.status, 'PAID');
  assert.equal(await Transaction.countDocuments(), 1);
  assert.equal(await Notification.countDocuments(), 1);
  assert.deepEqual(await money(p._id), [90000, 0]);
  const fail = await Audit.findOne({ action: 'payout.failed' }),
    success = await Audit.findOne({ action: 'payout.paid' });
  assert.ok(+success.createdAt - +fail.createdAt >= 90);
  assert.equal(fail.details.reasonCode, 'RETRY_SCHEDULED');
});
test('exhaustion is visible, audited, reserved but not paid; manual retry uses the original amount once and closes the failed event', async (t) => {
  const p = await policy();
  const fail = t.mock.method(Transaction.prototype, 'save', () => {
    throw new Error('test adapter offline');
  });
  const input = raw(),
    event = (await simulateEvent(admin.user, input)).event;
  assert.equal(event.status, 'FAILED');
  let out = await Payout.findOne().lean();
  assert.equal(out.status, 'FAILED');
  assert.equal(out.attempts, MAX_CYCLE_ATTEMPTS);
  assert.equal(out.nextRetryAt, null);
  assert.equal(out.reasonCode, 'RETRIES_EXHAUSTED');
  assert.deepEqual(await money(p._id), [0, 90000]);
  assert.equal(await Transaction.countDocuments(), 0);
  assert.equal(await Notification.countDocuments({ kind: 'FAILED' }), 1);
  await simulateEvent(admin.user, input);
  assert.equal((await Payout.findById(out._id)).attempts, 3);
  await assert.rejects(retryPayout(worker.user, out._id), (e) => e.status === 403);
  fail.mock.restore();
  out = await retryPayout(admin.user, out._id);
  assert.equal(out.status, 'PAID');
  assert.equal(out.attempts, 4);
  assert.equal(out.amountPaise, 90000);
  assert.equal((await Event.findById(event.id)).status, 'PROCESSED');
  await retryPayout(admin.user, out._id);
  await simulateEvent(admin.user, input);
  assert.equal(await Transaction.countDocuments(), 1);
  assert.deepEqual(await money(p._id), [90000, 0]);
  assert.equal(await Audit.countDocuments({ action: 'payout.retry_requested' }), 1);
});
test('rule review holds have no simulated credit, cannot be retried into payment, and never override a hard failure', async () => {
  const p = await policy(),
    o = raw();
  await simulateEvent(admin.user, o);
  // Deliberately isolated contract fixture; no provider HTTP call is made.
  const ev = (await createProviderIngest('isolated-second-source')(o)).event,
    hold = await Payout.findOne({ eventId: ev.id }).lean();
  assert.equal(hold.status, 'UNDER_REVIEW');
  assert.equal(hold.source, 'live');
  assert.equal(hold.amountPaise, 0);
  assert.equal(hold.calculation, null);
  await assert.rejects(retryPayout(admin.user, hold._id), (e) => e.status === 409);
  assert.deepEqual(await money(p._id), [90000, 0]);
  assert.equal(await Notification.countDocuments({ kind: 'REVIEW' }), 1);
  const id = await evaluated(raw(7000, { value: 10 }));
  await settleEvent(id, admin.user._id, {
    advise: async () => ({ reviewFlag: true, approved: true, amount: 999 }),
  });
  assert.equal(await Payout.countDocuments({ eventId: id }), 0);
  assert.equal(await Notification.countDocuments({ eventId: id, kind: 'NOT_PAID' }), 1);
});
test('advice can only hold an otherwise eligible case; advisory outage cannot stop a deterministic credit', async () => {
  const p = await policy();
  const a = await evaluated(raw(7000));
  await settleEvent(a, admin.user._id, {
    advise: async () => ({ reviewFlag: true, amountPaise: 7000000 }),
  });
  const held = await Payout.findOne({ eventId: a });
  assert.equal(held.status, 'UNDER_REVIEW');
  assert.equal(held.reasonCode, 'ADVISORY_REVIEW');
  assert.deepEqual(await money(p._id), [0, 0]);
  const b = await evaluated(raw(11000));
  await settleEvent(b, admin.user._id, {
    advise: async () => {
      throw new Error('advisory service unavailable');
    },
  });
  assert.deepEqual(await money(p._id), [90000, 0]);
  assert.equal(await Transaction.countDocuments({ eventId: b, simulated: true }), 1);
});

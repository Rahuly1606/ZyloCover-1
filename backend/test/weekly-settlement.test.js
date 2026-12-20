import { withLease } from '../src/jobs/lease.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { startFixture } from '../test-support/fixture.js';
import { renewDueWeeks, seedWeeklyPricing } from '../src/services/pricingCatalogue.js';
import { transaction } from '../src/utils/transaction.js';
import { Policy } from '../src/models/Policy.js';
import { Payout } from '../src/models/Payout.js';
import { Transaction } from '../src/models/Transaction.js';
import { simulateEvent } from '../src/services/events.js';
import { weeklyCalculation } from '../src/domain/weekly.js';
import { evaluatePolicy } from '../src/domain/eligibility.js';

test('weekly activation, settlement, cap contention, replay and portfolio exposure', async (t) => {
  const f = await startFixture();
  t.after(() => f.close());
  await withLease('demo', async () => {
    assert.equal(await withLease('demo', () => 1), undefined);
  });
  assert.equal(await withLease('demo', () => 2), 2);
  await transaction(seedWeeklyPricing);
  const admin = await f.makeUser({ role: 'admin' });
  const { agent } = await f.makeUser({
    profile: { city: 'Mumbai', occupation: 'delivery', platform: 'test' },
  });
  const url = '/api/v1/pricing/';
  const { plans } = (await agent.get(url + 'plans').expect(200)).body.data;
  const plan = plans.find((p) => p.code === 'standard');
  const input = {
    planId: plan.id,
    city: 'Mumbai',
    occupation: 'two_wheeler_delivery',
    termWeeks: 1,
    declaredDailyEarningsPaise: 50000,
  };
  const { quote } = (
    await agent
      .post(url + 'quote')
      .send(input)
      .expect(200)
  ).body.data;
  const buy = {
    ...input,
    renewWeekly: true,
    version: plan.version,
    acceptedPaise: quote.finalWeeklyPaise,
  };
  await agent
    .post(url + 'activate')
    .send({ ...buy, acceptedPaise: 1 })
    .expect(409);
  const results = await Promise.all([1, 2].map(() => agent.post(url + 'activate').send(buy)));
  assert.deepEqual(
    results.map((r) => r.status).sort(),
    [200, 409],
    JSON.stringify(results.map((r) => r.body)),
  );
  const summary = (await agent.get('/api/v1/overview').expect(200)).body.data;
  assert.equal(summary.coverage.dailyRemainingPaise, 35000);
  assert.ok(summary.coverage.ready > summary.now);
  await agent.get('/api/v1/admin/operations').expect(403);
  await admin.agent.get('/api/v1/overview').expect(403);
  assert.equal((await admin.agent.get('/api/v1/admin/operations').expect(200)).body.data.active, 1);
  const p = await Policy.findOne().lean();
  assert.equal(await Policy.db.collection('premiumdebits').countDocuments(), 1);
  assert.equal(p.snapshot.terms.dailyBenefitPaise, 35000);
  const now = Date.now(),
    day = 86400000;
  p.startsAt = new Date(now - 4 * day);
  await Policy.updateOne({ _id: p._id }, { startsAt: p.startsAt, endsAt: new Date(now + 3 * day) });
  const rain = {
    type: 'rain',
    unit: 'mm',
    value: 120,
    durationHours: 24,
    aggregation: 'total',
    city: 'Mumbai',
    timestamp: new Date(now).toISOString(),
  };
  const heat = {
    ...rain,
    type: 'heat',
    unit: 'C',
    value: 44,
    durationHours: 3,
    aggregation: 'sustained',
  };
  const facts = { hasPayout: false, pairUsedPaise: 0, otherSourceWindow: false };
  const event = {
    ...rain,
    status: 'VERIFIED',
    verifiedAt: new Date(),
    source: 'live',
    windowEnd: new Date(now - day - 1),
  };
  assert.equal(evaluatePolicy(event, p, facts).outcome, 'INELIGIBLE');
  event.windowEnd = new Date(now - day);
  const decision = evaluatePolicy(event, p, facts);
  assert.equal(decision.outcome, 'ELIGIBLE');
  assert.equal(weeklyCalculation(p, decision, event, []).amountPaise, 28000);
  assert.equal(
    weeklyCalculation(p, decision, event, [{ weeklyAt: new Date(now), amountPaise: 1199999 }])
      .amountPaise,
    1,
  );
  assert.equal(
    weeklyCalculation(p, decision, event, [
      { policyId: p._id, weeklyAt: new Date(now - 2 * day), amountPaise: 119998 },
    ]).amountPaise,
    2,
  );
  assert.equal(
    weeklyCalculation(p, { ...decision, perEventRemainingPaise: 3 }, event, []).amountPaise,
    3,
  );
  await Promise.all([rain, heat].map((e) => simulateEvent(admin.user, e)));
  await simulateEvent(admin.user, rain);
  assert.equal(await Transaction.countDocuments(), 2);
  assert.equal((await Policy.findById(p._id)).paidPaise, 35000);
  assert.equal(await Payout.countDocuments({ status: 'PAID' }), 2);
  const report = await admin.agent.get('/api/v1/admin/pricing/exposure').expect(200);
  assert.equal(report.body.data[0].workers, 1);
  const due = new Date(now + 3 * day - 60000);
  await Promise.all([renewDueWeeks(due), renewDueWeeks(due)]);
  assert.equal(await Policy.db.collection('premiumdebits').countDocuments(), 2);
  assert.equal(+(await Policy.findById(p._id)).endsAt, now + 10 * day);
  await agent
    .post(url + 'stop-renewal')
    .send({ id: String(p._id) })
    .expect(200);
  await renewDueWeeks(new Date(now + 10 * day - 60000));
  assert.equal(await Policy.db.collection('premiumdebits').countDocuments(), 2);
});

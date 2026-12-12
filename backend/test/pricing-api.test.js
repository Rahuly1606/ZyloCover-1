import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import { weeklyPlanFixtures } from '../src/fixtures/weeklyPricing.js';
import { Audit } from '../src/models/Audit.js';
import { Plan } from '../src/models/Plan.js';
import { Policy } from '../src/models/Policy.js';
import { PricingSettings } from '../src/models/PricingSettings.js';
import { PricingHistory } from '../src/models/PricingHistory.js';
import { Transaction } from '../src/models/Transaction.js';
import { WeeklyPlan, WeeklyPlanRevision } from '../src/models/WeeklyPlan.js';
import { draftFields } from '../src/services/policies.js';
import { seedWeeklyPricing } from '../src/services/pricingCatalogue.js';
import { transaction } from '../src/utils/transaction.js';
import { DAY_MS, istDay, istDayStart } from '../src/weather/windows.js';

const base = '/api/v1';
const adminPlans = `${base}/admin/pricing/plans`;
let fx, worker, admin, legacyPolicy, legacyRecord, standard;
const scenario = () => ({
  planId: standard.id,
  city: 'Mumbai',
  occupation: 'two_wheeler_delivery',
  termWeeks: 1,
});

before(async () => {
  fx = await startFixture();
  worker = await fx.makeUser({
    profile: { city: 'Mumbai', occupation: 'delivery', platform: 'Fixture platform' },
  });
  admin = await fx.makeUser({ role: 'admin' });
  const { name, terms } = illustrativePlans()[0];
  const legacy = await Plan.create({ name, terms, version: 1, active: true });
  legacyPolicy = await Policy.create(draftFields(worker.user, legacy));
  legacyRecord = await Policy.findById(legacyPolicy._id).lean();
});
after(async () => fx?.close());

test('weekly preview has no anonymous access, never seeds on read, and restricts admin routes', async () => {
  await request(fx.app).get(`${base}/pricing/plans`).expect(401);
  const empty = (await worker.agent.get(`${base}/pricing/plans`).expect(200)).body.data;
  assert.deepEqual(empty.plans, []);
  assert.equal(empty.mode, 'preview');
  assert.match(empty.notice, /not actuarially certified/);
  assert.equal(await PricingSettings.countDocuments(), 0);
  await worker.agent.get(adminPlans).expect(403);
  await worker.agent.post(adminPlans).send(weeklyPlanFixtures()[0]).expect(403);
  await worker.agent.get(`${base}/admin/pricing/watch`).expect(403);
  await worker.agent.get(`${base}/pricing/plans?limit=51`).expect(400);
});

test('explicit weekly seed writes three revisioned offers and immutable IDs without altering legacy data', async () => {
  await transaction(seedWeeklyPricing);
  await transaction(seedWeeklyPricing);
  assert.equal(await PricingSettings.countDocuments(), 1);
  assert.equal(await WeeklyPlan.countDocuments(), 3);
  assert.equal(await WeeklyPlanRevision.countDocuments(), 3);
  assert.equal(
    await Audit.countDocuments({ action: 'weeklyPlan.seeded', entityType: 'weeklyPlan' }),
    3,
  );
  const r = await worker.agent.get(`${base}/pricing/plans`).expect(200);
  assert.deepEqual(r.body.data.plans.map(({ code }) => code).sort(), ['lite', 'plus', 'standard']);
  assert.deepEqual(r.body.data.terms, [1, 4, 12]);
  standard = r.body.data.plans.find((plan) => plan.code === 'standard');
  assert.equal(standard.recommended, true);
  assert.equal(standard.version, 1);
  assert.equal(standard.weeklyLimitPaise, 120_000);
  await worker.agent.post(`${base}/policies`).send({ planId: standard.id }).expect(404);
  assert.deepEqual(await Policy.findById(legacyPolicy._id).lean(), legacyRecord);
});

test('real worker quote reproduces the Mumbai ₹89 assumption fixture and suggests an affordable alternative', async () => {
  const input = { ...scenario(), declaredWeeklyEarningsPaise: 100_000 };
  const r = await worker.agent.post(`${base}/pricing/quote`).send(input).expect(200);
  const { plan, mode, quote, suggestion } = r.body.data;
  assert.equal(r.headers['cache-control'], 'private, no-store');
  assert.equal(mode, 'preview');
  assert.equal(plan.code, 'standard');
  assert.equal(quote.finalWeeklyPaise, 8900);
  assert.equal(quote.expectedWeeklyLossPaise, 5769);
  assert.equal(quote.technicalWeeklyPaise, 8876);
  assert.equal(quote.affordabilityWarning, true);
  assert.equal(
    quote.perils.map((peril) => peril.expectedAnnualLossPaise).reduce((a, b) => a + b, 0),
    300_000,
  );
  assert.ok(quote.perils.every((peril) => peril.source === 'assumption'));
  assert.equal(suggestion.planName, 'Lite');
  assert.equal(suggestion.finalWeeklyPaise, 4900);
  const adminQuote = await admin.agent.post(`${base}/pricing/quote`).send(input).expect(200);
  assert.deepEqual(adminQuote.body.data, r.body.data);
  const history = await worker.agent.post(`${base}/pricing/backtest`).send(input).expect(200);
  assert.equal(history.body.data.available, false);
  assert.match(history.body.data.reason, /later|histor|archive|calibrat/i);
  assert.equal(await Transaction.countDocuments(), 0);
  assert.deepEqual(await Policy.findById(legacyPolicy._id).lean(), legacyRecord);
});

test('worker and admin quote inputs are strict and reject invented cover or amounts', async () => {
  const url = `${base}/pricing/quote`;
  await worker.agent
    .post(url)
    .send({ ...scenario(), termWeeks: 7 })
    .expect(400);
  await worker.agent
    .post(url)
    .send({ ...scenario(), city: 'Unknown' })
    .expect(400);
  await worker.agent
    .post(url)
    .send({ ...scenario(), occupation: 'other' })
    .expect(400);
  await worker.agent
    .post(url)
    .send({ ...scenario(), declaredDailyEarningsPaise: 0.5 })
    .expect(400);
  await worker.agent
    .post(url)
    .send({ ...scenario(), finalWeeklyPaise: 0 })
    .expect(400);
  await worker.agent.post(url).send('incomplete').expect(415);
  await worker.agent
    .post(url)
    .send({ ...scenario(), planId: String(legacyPolicy.planId) })
    .expect(404);
  await admin.agent
    .post(adminPlans)
    .send({ ...weeklyPlanFixtures()[0], active: true })
    .expect(400);
  await admin.agent
    .post(adminPlans)
    .send({
      ...weeklyPlanFixtures()[0],
      code: 'bad-bands',
      perils: { aqi: [{ id: 'T0', threshold: 350, multiplierBps: 7000 }] },
    })
    .expect(400);
});

test('admin CRUD retains older snapshots, rejects concurrent stale versions, and archives without charging', async () => {
  const terms = { ...weeklyPlanFixtures()[0], code: 'custom-preview', name: 'Custom preview' };
  const first = (await admin.agent.post(adminPlans).send(terms).expect(201)).body.data;
  assert.equal(first.version, 1);
  await admin.agent.post(adminPlans).send(terms).expect(409);
  const url = `${adminPlans}/${first.id}`;
  await admin.agent
    .put(url)
    .send({ ...terms, code: 'renamed', version: 1 })
    .expect(409);
  const updates = await Promise.all(
    ['Revision A', 'Revision B'].map((name) =>
      admin.agent.put(url).send({ ...terms, name, version: 1 }),
    ),
  );
  assert.deepEqual(updates.map(({ status }) => status).sort(), [200, 409]);
  const changed = updates.find(({ status }) => status === 200).body.data;
  assert.equal(changed.version, 2);
  const archived = (await admin.agent.delete(url).expect(200)).body.data;
  assert.equal(archived.version, 3);
  assert.equal(archived.active, false);
  assert.equal((await admin.agent.delete(url).expect(200)).body.data.version, 3);
  const denied = await admin.agent
    .put(url)
    .send({ ...terms, version: 3 })
    .expect(409);
  assert.equal(denied.body.error.code, 'PLAN_ARCHIVED');
  const revisionPage = await admin.agent.get(`${url}/revisions?limit=2`).expect(200);
  assert.equal(revisionPage.body.meta.total, 3);
  assert.deepEqual(
    revisionPage.body.data.map(({ version }) => version),
    [3, 2],
  );
  const baseline = await admin.agent.get(`${url}/revisions?limit=2&page=2`).expect(200);
  assert.equal(baseline.body.data[0].version, 1);
  assert.equal(baseline.body.data[0].name, terms.name);
  assert.equal(await Audit.countDocuments({ entityId: first.id, entityType: 'weeklyPlan' }), 3);
  await worker.agent
    .post(`${base}/pricing/quote`)
    .send({ ...scenario(), planId: first.id })
    .expect(404);
  assert.deepEqual(await Policy.findById(legacyPolicy._id).lean(), legacyRecord);
  assert.equal(await Transaction.countDocuments(), 0);
});

test('loss-ratio watch reports all four cities, assumptions and price-cap pressure', async () => {
  const result = await admin.agent.get(`${base}/admin/pricing/watch`).expect(200);
  assert.equal(result.body.data.rows.length, 12);
  assert.equal(result.body.data.calibration.length, 4);
  assert.ok(result.body.data.calibration.every(({ source }) => source === 'assumption'));
  const row = result.body.data.rows.find(
    ({ planName, city }) => planName === 'Lite' && city === 'Mumbai',
  );
  assert.equal(row.underpriced, true);
  assert.equal(row.weeklyPremiumPaise, 4900);
  assert.deepEqual(row.assumptionPerils.sort(), ['heat', 'rain']);
});

test('archived snapshots cannot be overwritten through the application model', async () => {
  const revision = await WeeklyPlanRevision.findOne({ planId: standard.id, version: 1 });
  revision.name = 'Attempted overwrite';
  // Mongoose rejects the immutable property before the general write guard.
  await assert.rejects(revision.save(), /immutable/);
  const unchanged = await WeeklyPlanRevision.findById(revision._id);
  await assert.rejects(unchanged.save(), /append-only/);
  await assert.rejects(
    WeeklyPlanRevision.updateOne({ _id: revision._id }, { $set: { 'perils.rain.0.threshold': 1 } }),
    /append-only/,
  );
  await assert.rejects(WeeklyPlanRevision.deleteOne({ _id: revision._id }), /append-only/);
  assert.equal((await WeeklyPlanRevision.findById(revision._id).lean()).name, 'Standard');
});

test('backtest and watch consume stored history without returning the underlying daily series', async () => {
  // Synthetic complete archive shape; no provider request or historical claim.
  const from = '2021-01-01';
  const to = '2026-01-01';
  const start = istDayStart(from);
  const length = (istDayStart(to) - start) / DAY_MS;
  const records = Array.from({ length }, (_, i) => ({
    day: istDay(start + i * DAY_MS),
    rain: i % 80 === 7 ? 130 : 0,
    heat: Array(8).fill(28),
    aqi: 140,
  }));
  await PricingHistory.create({
    city: 'Mumbai',
    from,
    to,
    years: 5,
    calibratedAt: new Date('2026-01-02T00:00:00Z'),
    source: { rain: 'open-meteo-archive', heat: 'open-meteo-archive', aqi: 'open-meteo-cams' },
    validDays: { rain: length, heat: length, aqi: length },
    records,
  });
  const archive = (await worker.agent.post(`${base}/pricing/backtest`).send(scenario()).expect(200))
    .body.data;
  assert.equal(archive.available, true);
  assert.equal(archive.from, '2025-01-01');
  assert.equal(archive.to, to);
  assert.equal(archive.partial, false);
  assert.ok(archive.totalPaidPaise > 0 && archive.totalPremiumPaise > 0);
  assert.equal(archive.netPaise, archive.totalPaidPaise - archive.totalPremiumPaise);
  assert.equal(archive.months.length, 12);
  assert.equal(Object.hasOwn(archive, 'records'), false);
  const watch = (await admin.agent.get(`${base}/admin/pricing/watch`).expect(200)).body.data;
  const coverage = watch.calibration.find(({ city }) => city === 'Mumbai');
  assert.equal(coverage.source, 'open-meteo-historical');
  assert.equal(coverage.years, 5);
  assert.equal(coverage.validDays.rain, length);
  assert.equal(Object.hasOwn(coverage, 'records'), false);
  assert.equal(await Transaction.countDocuments(), 0);
});

test('seed does not replace operator plan revisions or overwrite archived fixtures', async () => {
  const payload = weeklyPlanFixtures().find(({ code }) => code === 'standard');
  const url = `${adminPlans}/${standard.id}`;
  await admin.agent
    .put(url)
    .send({ ...payload, name: 'Edited Standard', version: 1 })
    .expect(200);
  await admin.agent.delete(url).expect(200);
  await transaction(seedWeeklyPricing);
  const plan = await WeeklyPlan.findById(standard.id).lean();
  assert.equal(plan.active, false);
  assert.equal(plan.name, 'Edited Standard');
  assert.equal(plan.version, 3);
  assert.equal(await PricingSettings.countDocuments(), 1);
  assert.equal(await WeeklyPlanRevision.countDocuments({ planId: plan._id }), 3);
  assert.deepEqual(await Policy.findById(legacyPolicy._id).lean(), legacyRecord);
});

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import { PlanRevision } from '../src/models/Plan.js';
import { Policy } from '../src/models/Policy.js';
import { Audit } from '../src/models/Audit.js';
import { premiumBreakdown, termsInput } from '../src/domain/planTerms.js';
import { getPolicy } from '../src/services/policies.js';
const root = '/api/v1';
const work = { occupation: 'delivery', city: 'Mumbai', platform: 'Demo' };
let f, admin, worker, other, noProfile, plan;
function payload() {
  const { name, terms } = illustrativePlans()[0];
  return { name, terms };
}
const draft = async (agent, id = plan.id) =>
  (
    await agent
      .post(root + '/policies')
      .send({ planId: id })
      .expect(201)
  ).body.data;
const transition = (agent, id, to) => agent.post(`${root}/policies/${id}/${to}`).send({});
const edited = (p) => ({ name: p.name, version: p.version, terms: p.terms });
before(async () => {
  f = await startFixture();
  admin = await f.makeUser({ role: 'admin' });
  worker = await f.makeUser({ profile: work });
  other = await f.makeUser({ profile: work });
  noProfile = await f.makeUser();
  plan = (
    await admin.agent
      .post(root + '/admin/plans')
      .send(payload())
      .expect(201)
  ).body.data;
});
after(async () => {
  if (f) await f.close();
});
test('plan reads, paging, sorting and archive filters are role scoped', async () => {
  await request(f.app)
    .get(root + '/plans')
    .expect(401);
  await worker.agent.get(root + '/admin/plans').expect(403);
  await worker.agent
    .post(root + '/admin/plans')
    .send(payload())
    .expect(403);
  const page = await worker.agent
    .get(root + '/plans?type=rain&page=1&limit=1&sort=premium')
    .expect(200);
  assert.equal(page.body.meta.total, 1);
  assert.equal(page.body.data[0].id, plan.id);
  await worker.agent.get(root + '/plans?active=false').expect(400);
  await worker.agent.get(root + '/plans/' + plan.id).expect(200);
  await worker.agent.get(root + '/plans/no-id').expect(400);
});
test('premium comes from DB factors and rounds once to whole paise', async () => {
  const x = (await worker.agent.post(`${root}/plans/${plan.id}/estimate`).send({}).expect(200)).body
    .data;
  assert.deepEqual(x, {
    basePremiumPaise: 12000,
    occupationPercent: 100,
    cityPercent: 110,
    tierPercent: 100,
    premiumPaise: 13200,
  });
  const exact = {
    ...plan.terms,
    basePremiumPaise: 711,
    tierPercent: 125,
    occupationPercent: { delivery: 113 },
    cityPercent: { Mumbai: 105 },
  };
  assert.equal(premiumBreakdown(exact, work).premiumPaise, 1055);
  assert.equal(
    premiumBreakdown(
      {
        ...exact,
        basePremiumPaise: 1,
        tierPercent: 50,
        occupationPercent: { delivery: 100 },
        cityPercent: { Mumbai: 100 },
      },
      work,
    ).premiumPaise,
    1,
  );
  await noProfile.agent.post(`${root}/plans/${plan.id}/estimate`).send({}).expect(409);
  await worker.agent.post(`${root}/plans/${plan.id}/estimate`).send({ city: 'Delhi' }).expect(400);
  await admin.agent.post(`${root}/plans/${plan.id}/estimate`).send({}).expect(403);
});
test('ill-formed money, thresholds, factors and waiting terms are rejected before versioning', async () => {
  for (const change of [
    { annualLimitPaise: 1 },
    { basePremiumPaise: 1.3 },
    { waitingHours: 10000 },
    { termDays: 366 },
    { tierPercent: 0 },
    { coveredTypes: ['rain', 'rain'] },
    { excludedOccupations: ['delivery', 'delivery'] },
  ])
    assert.equal(termsInput.safeParse({ ...plan.terms, ...change }).success, false);
  const bad = payload();
  bad.terms.rules.aqi.extreme = 350;
  await admin.agent
    .post(root + '/admin/plans')
    .send(bad)
    .expect(400);
  await admin.agent
    .put(`${root}/admin/plans/${plan.id}`)
    .send({ ...edited(plan), clientRole: 'admin' })
    .expect(400);
  await noProfile.agent
    .post(root + '/policies')
    .send({ planId: plan.id })
    .expect(409);
  await worker.agent
    .post(root + '/policies')
    .send({ planId: plan.id, premiumPaise: 1 })
    .expect(400);
});
test('draft locks quoted terms, area and premium across an admin revision and activation', async () => {
  const p = (
    await admin.agent
      .post(root + '/admin/plans')
      .send(payload())
      .expect(201)
  ).body.data;
  const d = await draft(worker.agent, p.id);
  assert.equal(d.status, 'DRAFT');
  assert.equal(d.startsAt, null);
  assert.equal(d.coverageCity, 'Mumbai');
  const editedTerms = { ...p.terms, waitingHours: 18, basePremiumPaise: 30000 };
  const v2 = (
    await admin.agent
      .put(`${root}/admin/plans/${p.id}`)
      .send({ name: 'Revised cover', version: 1, terms: editedTerms })
      .expect(200)
  ).body.data;
  assert.equal(v2.version, 2);
  await admin.agent.put(`${root}/admin/plans/${p.id}`).send(edited(p)).expect(409);
  const active = (await transition(worker.agent, d.id, 'activate').expect(200)).body.data;
  assert.equal(active.snapshot.terms.waitingHours, 0);
  assert.equal(active.snapshot.version, 1);
  assert.equal(active.premium.premiumPaise, 13200);
  assert.equal(active.snapshot.name, p.name);
  assert.equal(Date.parse(active.endsAt) - Date.parse(active.startsAt), 365 * 86400000);
  assert.equal(active.reservedPaise, 0);
  assert.equal(active.paidPaise, 0);
  const rev = (await admin.agent.get(`${root}/admin/plans/${p.id}/revisions`).expect(200)).body
    .data;
  assert.deepEqual(
    rev.map((r) => r.version),
    [2, 1],
  );
  assert.deepEqual(rev[0].terms, editedTerms);
  const newDraft = await draft(other.agent, p.id);
  assert.equal(newDraft.snapshot.terms.waitingHours, 18);
  const archived = (await admin.agent.delete(`${root}/admin/plans/${p.id}`).expect(200)).body.data;
  assert.equal(archived.active, false);
  assert.equal(archived.version, 3);
  await worker.agent.get(`${root}/plans/${p.id}`).expect(404);
  await admin.agent.get(`${root}/admin/plans/${p.id}`).expect(200);
  await transition(other.agent, newDraft.id, 'activate').expect(409);
  assert.equal((await worker.agent.get(`${root}/policies/${d.id}`)).body.data.status, 'ACTIVE');
  await transition(worker.agent, d.id, 'cancel').expect(200);
  assert.equal(
    (await admin.agent.delete(`${root}/admin/plans/${p.id}`).expect(200)).body.data.version,
    3,
  );
  assert.equal(await PlanRevision.countDocuments({ planId: p.id }), 3);
});
test('policy identity and status actions cannot cross workers or accept client authority', async () => {
  const p = await draft(other.agent);
  await worker.agent.get(`${root}/policies/${p.id}`).expect(404);
  for (const act of ['activate', 'cancel']) await transition(worker.agent, p.id, act).expect(404);
  await assert.rejects(getPolicy(worker.user, p.id), (e) => e.status === 404);
  await admin.agent.get(`${root}/policies/${p.id}`).expect(403);
  await other.agent
    .post(`${root}/policies/${p.id}/activate`)
    .send({ startsAt: '2020-01-01' })
    .expect(400);
  assert.ok(
    (await worker.agent.get(root + '/policies').expect(200)).body.data.every(
      (v) => v.ownerId === String(worker.user._id),
    ),
  );
  await other.agent
    .patch(root + '/me/profile')
    .send({ ...work, city: 'Delhi' })
    .expect(200);
  await transition(other.agent, p.id, 'activate').expect(409);
  await other.agent
    .patch(root + '/me/profile')
    .send(work)
    .expect(200);
});
test('concurrent drafts cannot stack; replay of active/cancelled transitions is idempotent', async () => {
  const other = await f.makeUser({ profile: work });
  const a = await draft(other.agent),
    b = await draft(other.agent);
  const results = await Promise.all([
    transition(other.agent, a.id, 'activate'),
    transition(other.agent, b.id, 'activate'),
  ]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  const active = results.find((x) => x.status === 200).body.data;
  assert.equal(await Policy.countDocuments({ ownerId: other.user._id, status: 'ACTIVE' }), 1);
  const again = (await transition(other.agent, active.id, 'activate').expect(200)).body.data;
  assert.equal(again.startsAt, active.startsAt);
  const c = (await transition(other.agent, active.id, 'cancel').expect(200)).body.data;
  assert.equal(c.status, 'CANCELLED');
  assert.ok(c.cancelledAt);
  assert.equal(
    (await transition(other.agent, active.id, 'cancel').expect(200)).body.data.cancelledAt,
    c.cancelledAt,
  );
  await transition(other.agent, active.id, 'activate').expect(409);
  assert.equal(await Audit.countDocuments({ entityId: active.id, action: 'policy.activated' }), 1);
  assert.equal(await Audit.countDocuments({ entityId: active.id, action: 'policy.cancelled' }), 1);
});
test('concurrent activation of the same draft records one transition', async () => {
  const worker = await f.makeUser({ profile: work });
  const p = await draft(worker.agent);
  const res = await Promise.all([
    transition(worker.agent, p.id, 'activate'),
    transition(worker.agent, p.id, 'activate'),
  ]);
  assert.deepEqual(
    res.map((x) => x.status),
    [200, 200],
  );
  assert.equal(res[0].body.data.startsAt, res[1].body.data.startsAt);
  assert.equal(await Audit.countDocuments({ entityId: p.id, action: 'policy.activated' }), 1);
  await transition(worker.agent, p.id, 'cancel').expect(200);
});
test('elapsed end is exclusive, is audited once and frees the active slot', async () => {
  const worker = await f.makeUser({ profile: work });
  const d = await draft(worker.agent);
  await transition(worker.agent, d.id, 'activate').expect(200);
  // Explicitly historical integration fixture, not a public clock override.
  await Policy.updateOne(
    { _id: d.id },
    {
      $set: {
        startsAt: new Date(Date.now() - 366 * 86400000),
        endsAt: new Date(Date.now() - 86400000),
      },
    },
  );
  const read = await worker.agent.get(`${root}/policies/${d.id}`).expect(200);
  assert.equal(read.body.data.status, 'EXPIRED');
  await transition(worker.agent, d.id, 'cancel').expect(409);
  await transition(worker.agent, d.id, 'activate').expect(409);
  assert.equal(
    (await worker.agent.get(root + '/policies?status=EXPIRED').expect(200)).body.meta.total,
    1,
  );
  assert.equal(await Audit.countDocuments({ entityId: d.id, action: 'policy.expired' }), 1);
  const replacement = await draft(worker.agent);
  await transition(worker.agent, replacement.id, 'activate').expect(200);
});

test('only one concurrent administrator revision wins the same version', async () => {
  const first = (
    await admin.agent
      .post(root + '/admin/plans')
      .send(payload())
      .expect(201)
  ).body.data;
  const responses = await Promise.all(
    ['A', 'B'].map((suffix) =>
      admin.agent
        .put(`${root}/admin/plans/${first.id}`)
        .send({ ...edited(first), name: `Option ${suffix}` }),
    ),
  );
  assert.deepEqual(responses.map((x) => x.status).sort(), [200, 409]);
  assert.equal(await PlanRevision.countDocuments({ planId: first.id }), 2);
  assert.equal(await Audit.countDocuments({ entityId: first.id, action: 'plan.revised' }), 1);
});

test('plans cannot advertise a rainfall accumulation window that ingestion does not measure', async () => {
  const invalid = payload();
  invalid.terms.rules.rain.durationHours = 6;
  const r = await admin.agent
    .post(root + '/admin/plans')
    .send(invalid)
    .expect(400);
  assert.ok(r.body.error.details.some((i) => i.field === 'terms.rules.rain.durationHours'));
});

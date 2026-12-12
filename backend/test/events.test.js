import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { Event } from '../src/models/Event.js';
import { Audit } from '../src/models/Audit.js';
import { createProviderIngest, getEvent, simulateEvent } from '../src/services/events.js';
import { inspectObservation, observationInput } from '../src/validation/events.js';

const base = '/api/v1';
let f, admin, mumbai, delhi, unfinished;
const ended = (n) => new Date(Date.now() - n * 60_000).toISOString();
const rain = (n) => ({
  type: 'rain',
  city: 'Mumbai',
  value: 92.5,
  unit: 'mm',
  durationHours: 24,
  timestamp: ended(n),
  aggregation: 'total',
});
const heat = (n) => ({
  type: 'heat',
  city: 'Delhi',
  value: 42.7,
  unit: 'C',
  durationHours: 3,
  timestamp: ended(n),
  aggregation: 'sustained',
});
const aqi = (n) => ({
  type: 'aqi',
  city: 'Delhi',
  value: 428,
  unit: 'CPCB_AQI',
  durationHours: 3,
  timestamp: ended(n),
  aggregation: 'sustained',
});
const send = (o, who = admin) => who.agent.post(`${base}/admin/events/simulate`).send(o);
const from = (res) => res.body.data.event;
const stages = (e) => e.trace.map((t) => t.stage);
const earlyActions = ['event.received', 'event.validated', 'event.verified'];
const ingestionLogs = (id) =>
  Audit.find({ entityType: 'event', entityId: id, action: { $in: earlyActions } })
    .sort({ _id: 1 })
    .lean();
before(async () => {
  f = await startFixture();
  admin = await f.makeUser({ role: 'admin' });
  mumbai = await f.makeUser({
    profile: { occupation: 'delivery', platform: 'Test only', city: 'Mumbai' },
  });
  delhi = await f.makeUser({
    profile: { occupation: 'courier', platform: 'Test only', city: 'Delhi' },
  });
  unfinished = await f.makeUser();
});
after(async () => {
  if (f) await f.close();
});

test('rain, sustained heat, sustained CPCB and 24-hour CPCB averages get sourced verified receipts', async () => {
  for (const observation of [
    rain(61),
    heat(62),
    aqi(63),
    { ...aqi(64), durationHours: 24, aggregation: 'average24h', value: 411.8 },
  ]) {
    const res = await send(observation).expect(201);
    const e = from(res);
    assert.equal(res.body.data.duplicate, false);
    assert.equal(e.source, 'simulated');
    assert.equal(e.providerId, null);
    assert.equal(e.type, observation.type);
    assert.equal(e.value, observation.value);
    assert.equal(e.unit, observation.unit);
    assert.equal(e.aggregation, observation.aggregation);
    assert.equal(e.timestamp, observation.timestamp);
    assert.equal(e.windowEnd, observation.timestamp);
    assert.equal(
      Date.parse(e.windowEnd) - Date.parse(e.windowStart),
      observation.durationHours * 3_600_000,
    );
    assert.ok(Number.isFinite(Date.parse(e.verifiedAt)));
    assert.deepEqual(stages(e).slice(0, 3), ['RECEIVED', 'VALIDATED', 'VERIFIED']);
    assert.ok(['VERIFIED', 'PROCESSED'].includes(e.status));
    const log = await ingestionLogs(e.id);
    assert.deepEqual(
      log.map((l) => l.action),
      earlyActions,
    );
    assert.ok(
      log.every(
        (l) => String(l.actorId) === String(admin.user._id) && l.details.source === 'simulated',
      ),
    );
  }
});
test('plausible below-threshold and short sustained observations remain verified evidence', async () => {
  for (const observation of [
    { ...rain(72), value: 0 },
    { ...heat(73), durationHours: 1, value: 32.2 },
    { ...aqi(74), durationHours: 1, value: 22 },
  ]) {
    const e = from(await send(observation).expect(201));
    assert.ok(e.verifiedAt);
    assert.equal(e.value, observation.value);
    assert.deepEqual(e.rejectionReasons, []);
  }
});
test('shape errors cannot set provenance, status, authorization, unsupported units or payout values', async () => {
  const raw = rain(80),
    n = await Event.countDocuments();
  for (const patch of [
    { source: 'live' },
    { providerId: 'example' },
    { status: 'VERIFIED' },
    { severity: 'extreme' },
    { payout: 1 },
    { type: 'snow' },
    { value: '65' },
    { unit: 'US_AQI' },
    { durationHours: 0 },
    { durationHours: 1.5 },
    { durationHours: 169 },
    { timestamp: 'tomorrow' },
    { timestamp: '2024-01-01T10:00:00+05:30' },
    { timestamp: '2024-01-01T10:00:00.123987Z' },
  ]) {
    const r = await send({ ...raw, ...patch }).expect(400);
    assert.equal(r.body.error.code, 'INVALID_INPUT');
  }
  assert.equal(await Event.countDocuments(), n);
  for (const value of [NaN, Infinity, -Infinity])
    assert.equal(observationInput.safeParse({ ...raw, value }).success, false);
});
test('semantic rejections persist reasons and audit; a corrected observation can claim the canonical key', async () => {
  const raw = rain(82);
  const bad = { ...raw, unit: 'C' };
  const reject = await send(bad).expect(400);
  assert.equal(reject.body.error.code, 'OBSERVATION_REJECTED');
  const id = reject.body.error.details[0].eventId;
  const e = (await admin.agent.get(`${base}/admin/events/${id}`).expect(200)).body.data;
  assert.equal(e.status, 'REJECTED');
  assert.equal(e.verifiedAt, null);
  assert.deepEqual(stages(e), ['RECEIVED', 'REJECTED']);
  assert.equal(e.rejectionReasons[0].code, 'UNIT_MISMATCH');
  const replay = await send(bad).expect(400);
  assert.equal(replay.body.error.details[0].eventId, id);
  assert.equal(await Audit.countDocuments({ entityType: 'event', entityId: id }), 2);
  const good = from(await send(raw).expect(201));
  assert.notEqual(good.id, id);
  assert.equal(good.value, raw.value);
});
test('rejects impossible values, wrong aggregation, incomplete aggregate windows and future windows', async () => {
  const cases = [
    [{ ...rain(101), value: -0.1 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...rain(102), value: 3001 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...heat(103), value: -61 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...heat(104), value: 66 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...aqi(105), value: 501 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...aqi(106), value: -1 }, 'IMPLAUSIBLE_VALUE'],
    [{ ...rain(107), durationHours: 3 }, 'RAIN_WINDOW'],
    [{ ...rain(108), aggregation: 'sustained' }, 'RAIN_TOTAL_REQUIRED'],
    [{ ...heat(109), aggregation: 'total' }, 'SUSTAINED_HEAT_REQUIRED'],
    [{ ...aqi(110), aggregation: 'average24h' }, 'AQI_AVERAGE_WINDOW'],
    [{ ...aqi(111), aggregation: 'total' }, 'AQI_AGGREGATION'],
    [{ ...rain(112), timestamp: new Date(Date.now() + 3_600_000).toISOString() }, 'FUTURE_WINDOW'],
  ];
  for (const [raw, code] of cases) {
    const r = await send(raw).expect(400);
    assert.equal(r.body.error.code, 'OBSERVATION_REJECTED');
    assert.ok(r.body.error.details.some((d) => d.code === code));
  }
  const exact = rain(113);
  assert.deepEqual(inspectObservation(exact, new Date(exact.timestamp)), []);
});
test('concurrent identical submissions share one receipt, one ingestion trace and one audit per stage', async () => {
  const o = rain(150);
  const replies = await Promise.all(Array.from({ length: 8 }, () => send(o)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 200, 200, 201]);
  assert.equal(replies.filter((r) => !r.body.data.duplicate).length, 1);
  const id = from(replies[0]).id;
  assert.ok(replies.every((r) => from(r).id === id));
  assert.equal(
    await Event.countDocuments({
      type: 'rain',
      city: o.city,
      windowEnd: new Date(o.timestamp),
      source: 'simulated',
      canonical: true,
    }),
    1,
  );
  assert.deepEqual(
    (await ingestionLogs(id)).map((l) => l.action),
    earlyActions,
  );
});
test('conflicting natural key cannot change the original reading, including a different window end with same start', async () => {
  const o = heat(160),
    e = from(await send(o).expect(201));
  for (const changed of [
    { ...o, value: o.value + 1 },
    {
      ...o,
      durationHours: 4,
      timestamp: new Date(Date.parse(o.timestamp) + 3_600_000).toISOString(),
    },
  ]) {
    const r = await send(changed).expect(409);
    assert.equal(r.body.error.code, 'EVENT_CONFLICT');
  }
  const original = (await admin.agent.get(`${base}/admin/events/${e.id}`).expect(200)).body.data;
  assert.equal(original.value, o.value);
  assert.equal(original.windowEnd, o.timestamp);
});
test('operator lists filter/paginate/stably sort; workers see verified observations only in their stored city', async () => {
  const events = await admin.agent
    .get(`${base}/admin/events`)
    .query({ source: 'simulated', city: 'Delhi', type: 'aqi', sort: 'oldest', limit: 2 })
    .expect(200);
  assert.equal(events.body.data.length, 2);
  assert.ok(events.body.meta.total >= 2);
  assert.ok(
    events.body.data.every(
      (e) => e.type === 'aqi' && e.city === 'Delhi' && e.source === 'simulated',
    ),
  );
  assert.ok(events.body.data[0].timestamp <= events.body.data[1].timestamp);
  const rejected = await admin.agent
    .get(`${base}/admin/events`)
    .query({ status: 'REJECTED' })
    .expect(200);
  assert.ok(rejected.body.data.length);
  assert.ok(rejected.body.data.every((e) => e.status === 'REJECTED'));
  for (const [account, city] of [
    [mumbai, 'Mumbai'],
    [delhi, 'Delhi'],
  ]) {
    const r = await account.agent.get(`${base}/conditions`).query({ limit: 100 }).expect(200);
    assert.ok(r.body.data.length > 0);
    assert.ok(
      r.body.data.every(
        (e) =>
          e.city === city &&
          e.verifiedAt &&
          e.source === 'simulated' &&
          e.status !== 'REJECTED' &&
          !('rejectionReasons' in e),
      ),
    );
    assert.ok(
      r.body.data.every((e) =>
        stages(e).every((s) => ['RECEIVED', 'VALIDATED', 'VERIFIED'].includes(s)),
      ),
    );
  }
  await mumbai.agent.get(`${base}/conditions?city=Delhi`).expect(400);
  await unfinished.agent.get(`${base}/conditions`).expect(409);
  await admin.agent.get(`${base}/admin/events?unknown=yes`).expect(400);
  await admin.agent.get(`${base}/admin/events/not-an-id`).expect(400);
  await admin.agent.get(`${base}/admin/events/000000000000000000000000`).expect(404);
});
test('RBAC and service checks guard simulator, operator monitor and live provenance', async () => {
  const o = rain(171);
  await request(f.app).post(`${base}/admin/events/simulate`).send(o).expect(401);
  await send(o, mumbai).expect(403);
  await mumbai.agent.get(`${base}/admin/events`).expect(403);
  await admin.agent.get(`${base}/conditions`).expect(403);
  await assert.rejects(simulateEvent(mumbai.user, o), (e) => e.status === 403);
  await assert.rejects(getEvent(mumbai.user, '000000000000000000000000'), (e) => e.status === 403);
  await request(f.app).get(`${base}/conditions`).expect(401);
  await admin.agent.post(`${base}/admin/events/live`).send(o).expect(404);
  assert.throws(() => createProviderIngest(''), /configured provider/);
  assert.equal(typeof createProviderIngest('example-test-adapter'), 'function');
  const live = await admin.agent.get(`${base}/admin/events?source=live`).expect(200);
  assert.equal(live.body.meta.total, 0);
});
test('if writing verification audit fails, the event and earlier transition logs roll back together', async (t) => {
  const o = heat(182);
  const count = await Audit.countDocuments({ entityType: 'event' });
  const original = Audit.prototype.save;
  t.mock.method(Audit.prototype, 'save', function (options) {
    if (this.action === 'event.verified') throw new Error('Test-only audit storage failure');
    return original.call(this, options);
  });
  const failed = await send(o).expect(500);
  assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
  assert.equal(await Event.exists({ windowEnd: new Date(o.timestamp), type: o.type }), null);
  assert.equal(await Audit.countDocuments({ entityType: 'event' }), count);
});

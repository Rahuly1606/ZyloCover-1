import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createWeatherRunner } from '../src/jobs/weatherIngestion.js';
import { readWeatherConfig } from '../src/config/weather.js';
import { CITIES, CITY_COORDS } from '../src/domain/cities.js';
import { completedWindows, HOUR_MS, DAY_MS, sampleTimes } from '../src/weather/windows.js';
import { Event } from '../src/models/Event.js';
import { Payout } from '../src/models/Payout.js';
import { Evaluation } from '../src/models/Evaluation.js';
import { Plan } from '../src/models/Plan.js';
import { Policy } from '../src/models/Policy.js';
import { illustrativePlans } from '../src/fixtures/coverage.js';
import { draftFields } from '../src/services/policies.js';
import { observationInput, inspectObservation } from '../src/validation/events.js';
import { startFixture } from '../test-support/fixture.js';

const now = Date.parse('2026-02-05T01:00:00Z');
const windows = completedWindows(now, 24, 2);
const clock = () => now;
const logger = () => {};
const settings = readWeatherConfig({ WEATHER_INGEST_ENABLED: 'true' });
let fixture;
let policy;
before(async () => {
  fixture = await startFixture();
  const { user } = await fixture.makeUser({
    profile: { city: 'Chennai', occupation: 'delivery', platform: 'Fixture only' },
  });
  const { terms, name } = illustrativePlans()[0];
  const plan = await Plan.create({ name, terms, active: true, version: 1 });
  policy = await Policy.create({
    ...draftFields(user, plan),
    startsAt: new Date(now - 4 * DAY_MS),
    endsAt: new Date(now + 365 * DAY_MS),
    status: 'ACTIVE',
  });
});
after(async () => fixture?.close());

function providerFixture(brokenCity, requests) {
  const time = Array.from({ length: 72 }, (_, i) =>
    new Date(sampleTimes(windows[0])[0] + i * HOUR_MS).toISOString().slice(0, 16),
  );
  return async (input) => {
    const url = new URL(input);
    const isWeather = url.pathname === '/v1/forecast';
    assert.equal(url.searchParams.get('timezone'), 'UTC');
    assert.equal(url.searchParams.get('latitude'), '19.08,28.61,12.97,13.08');
    assert.equal(url.searchParams.get('past_days'), '3');
    requests.push(url.pathname);
    return new Response(
      JSON.stringify(
        CITIES.map((city, index) => ({
          latitude: CITY_COORDS[city].lat,
          longitude: CITY_COORDS[city].lon,
          location_id: index,
          utc_offset_seconds: 0,
          timezone: 'GMT',
          hourly_units: isWeather
            ? { precipitation: 'mm', temperature_2m: '°C' }
            : { pm2_5: 'µg/m³', pm10: 'µg/m³' },
          hourly: {
            time,
            ...(isWeather
              ? {
                  precipitation: time.map(() => (city === brokenCity ? null : 1)),
                  temperature_2m: time.map(() => (city === brokenCity ? null : 25)),
                }
              : {
                  pm2_5: time.map(() => (city === brokenCity ? null : 25)),
                  pm10: time.map(() => (city === brokenCity ? null : 35)),
                }),
          },
        })),
      ),
    );
  };
}

test('one batched writer preserves live provenance, skips broken city, and replays only identical duplicates', async () => {
  const requests = [];
  const runner = createWeatherRunner(settings, {
    fetchImpl: providerFixture('Delhi', requests),
    now: clock,
    logger,
    openAq: {
      airQuality(city, bins) {
        if (city === 'Delhi') throw new Error('Synthetic station failure');
        return city === 'Mumbai' ? new Map([[bins[0].end, 91]]) : new Map();
      },
    },
  });
  const first = await runner.runOnce();
  const second = await runner.runOnce();
  assert.deepEqual(first, {
    status: 'completed',
    created: 18,
    duplicate: 0,
    rejected: 0,
    conflict: 0,
    error: 0,
    skipped: 6,
  });
  assert.deepEqual(second, { ...first, created: 0, duplicate: 18 });
  assert.deepEqual(requests, [
    '/v1/forecast',
    '/v1/air-quality',
    '/v1/forecast',
    '/v1/air-quality',
  ]);
  const rows = await Event.find({ source: 'live' }).lean();
  assert.equal(rows.length, 18);
  for (const e of rows) {
    const input = observationInput.parse({
      type: e.type,
      city: e.city,
      value: e.value,
      unit: e.unit,
      durationHours: e.durationHours,
      timestamp: e.windowEnd.toISOString(),
      aggregation: e.aggregation,
    });
    assert.deepEqual(inspectObservation(input, new Date(now)), []);
    assert.ok(e.windowEnd <= new Date(now - 30 * 60000));
    assert.equal(e.status, 'PROCESSED');
  }
  assert.equal(rows.filter((e) => e.type === 'aqi' && e.providerId === 'openaq').length, 1);
  assert.equal(rows.filter((e) => e.type === 'aqi' && e.providerId === 'open-meteo').length, 5);
  for (const city of ['Mumbai', 'Bengaluru', 'Chennai'])
    for (const type of ['rain', 'heat', 'aqi']) {
      assert.equal(rows.filter((e) => e.city === city && e.type === type).length, 2);
    }
  const rain = rows.find((e) => e.type === 'rain' && e.city === 'Chennai');
  assert.equal(rain.value, 24);
  assert.equal(await Payout.countDocuments({ eventId: rain._id }), 0);
  const decision = await Evaluation.findOne({ eventId: rain._id, policyId: policy._id }).lean();
  assert.equal(decision.outcome, 'INELIGIBLE');
  console.log(
    'Injected-fetch DB rows: Mumbai 2 rain / 2 heat / 2 AQI; Bengaluru 2 / 2 / 2; Chennai 2 / 2 / 2; Delhi 0 / 0 / 0 (fixture outage).',
  );
  console.log(
    'Synthetic provider replay: 18 created on first run, 18 duplicates on second; Chennai 24 mm below trigger: INELIGIBLE, 0 payouts.',
  );
});

test('run overlap and one rejected write do not hide distinct outcomes', async () => {
  const requests = [];
  let release;
  const pause = new Promise((r) => {
    release = r;
  });
  const fake = providerFixture(null, requests);
  const runner = createWeatherRunner(readWeatherConfig({ WEATHER_BACKFILL_WINDOWS: '1' }), {
    fetchImpl: async (input) => {
      await pause;
      return fake(input);
    },
    now: clock,
    logger,
    ingestFactory: () => async (payload) => {
      assert.equal(Object.hasOwn(payload, 'source'), false);
      if (payload.city === 'Delhi' && payload.type === 'heat')
        throw Object.assign(new Error('Revision'), { code: 'EVENT_CONFLICT' });
      if (payload.city === 'Chennai' && payload.type === 'rain')
        throw Object.assign(new Error('Units'), { code: 'OBSERVATION_REJECTED' });
      return { duplicate: false };
    },
  });
  // The synthetic adapter permits a shorter time range but still uses the actual clock labels.
  const first = runner.runOnce();
  await setImmediate();
  assert.equal((await runner.runOnce()).status, 'overlap');
  release();
  const result = await first;
  assert.equal(result.created, 10);
  assert.equal(result.conflict, 1);
  assert.equal(result.rejected, 1);
  assert.equal(result.error, 0);
  await runner.stop();
  assert.equal((await runner.runOnce()).status, 'stopped');
});

test('configuration is opt-in and rejects invalid settings without leaking input', () => {
  assert.equal(readWeatherConfig({}).enabled, false);
  assert.equal(readWeatherConfig({}).expression, '10 * * * *');
  assert.equal(readWeatherConfig({ WEATHER_INGEST_LEADER: 'false' }).leader, false);
  assert.throws(
    () => readWeatherConfig({ OPENAQ_API_KEY: 'secret\nvalue' }),
    /Invalid environment fields: OPENAQ_API_KEY/,
  );
  assert.throws(() => readWeatherConfig({ OPENAQ_RADIUS_M: '26000' }), /OPENAQ_RADIUS_M/);
});

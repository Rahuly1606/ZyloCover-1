import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { startFixture } from '../test-support/fixture.js';
import { Event } from '../src/models/Event.js';
import { Payout } from '../src/models/Payout.js';
import { Transaction } from '../src/models/Transaction.js';
import { CITIES } from '../src/domain/cities.js';
import { createForecastService } from '../src/services/forecastService.js';

const HOUR = 3_600_000;
const createSeries = (now, fields) =>
  new Map(Array.from({ length: 96 }, (_, i) => [Math.ceil(now / HOUR) * HOUR + HOUR * i, fields]));

test('forecast returns the next 72 UTC points, leaves nulls intact, and single-flights cities for 30 minutes', async () => {
  let now = Date.parse('2026-05-24T06:41:00Z');
  const initial = now;
  let weatherRequests = 0;
  let airRequests = 0;
  const service = createForecastService({
    now: () => now,
    client: {
      weather: async (params) => {
        weatherRequests++;
        assert.deepEqual(params, { forecast_days: 4, timezone: 'UTC' });
        return new Map(
          CITIES.map((city) => [
            city,
            createSeries(now, { temperature_2m: 21.9, precipitation: 0 }),
          ]),
        );
      },
      air: async () => {
        airRequests++;
        return new Map(
          CITIES.map((city) => [city, createSeries(now, { pm2_5: 23.6, pm10: null })]),
        );
      },
    },
  });
  const [mumbai, delhi] = await Promise.all([
    service.getForecast('Mumbai'),
    service.getForecast('Delhi'),
  ]);
  assert.equal(mumbai.city, 'Mumbai');
  assert.equal(delhi.city, 'Delhi');
  assert.equal(mumbai.model, true);
  assert.equal(mumbai.kind, 'forecast');
  assert.equal(mumbai.provider, 'open-meteo');
  assert.equal(mumbai.hours.length, 72);
  assert.equal(mumbai.issuedAt, new Date(initial).toISOString());
  assert.deepEqual(mumbai.hours[0], {
    timestamp: '2026-05-24T07:00:00.000Z',
    temperatureC: 21.9,
    precipitationMm: 0,
    pm25: 23.6,
    pm10: null,
  });
  assert.equal(
    Date.parse(mumbai.hours[71].timestamp) - Date.parse(mumbai.hours[0].timestamp),
    HOUR * 71,
  );
  now = initial + 29 * 60_000;
  const cached = await service.getForecast('Chennai');
  assert.equal(cached.issuedAt, mumbai.issuedAt);
  assert.equal(cached.hours[0].timestamp, '2026-05-24T08:00:00.000Z');
  assert.deepEqual([weatherRequests, airRequests], [1, 1]);
  now = initial + 30 * 60_000;
  const refreshed = await service.getForecast('Mumbai');
  assert.notEqual(refreshed.issuedAt, mumbai.issuedAt);
  assert.deepEqual([weatherRequests, airRequests], [2, 2]);
});

test('forecast requires both feeds for the selected city and briefly backs off after an outage', async () => {
  let now = Date.parse('2026-05-24T06:41:00Z');
  let pmReady = false;
  let airRequests = 0;
  const service = createForecastService({
    now: () => now,
    client: {
      weather: async () =>
        new Map(CITIES.map((city) => [city, createSeries(now, { temperature_2m: 21 })])),
      air: async () => {
        airRequests++;
        const cities = CITIES.filter((city) => pmReady || city !== 'Delhi');
        return new Map(cities.map((city) => [city, createSeries(now, { pm10: 67 })]));
      },
    },
  });
  const [a, b] = await Promise.allSettled([
    service.getForecast('Delhi'),
    service.getForecast('Bengaluru'),
  ]);
  assert.equal(a.status, 'rejected');
  assert.equal(a.reason.status, 503);
  assert.equal(a.reason.code, 'FORECAST_UNAVAILABLE');
  assert.equal(b.status, 'fulfilled');
  await assert.rejects(service.getForecast('Delhi'), { code: 'FORECAST_UNAVAILABLE' });
  assert.equal(airRequests, 1);
  pmReady = true;
  now += 60_000;
  assert.equal((await service.getForecast('Delhi')).city, 'Delhi');
  assert.equal(airRequests, 2);
});

test('forecast aborts a slow batch and returns a sanitized unavailable error', async () => {
  let aborted = false;
  const service = createForecastService({
    deadlineMs: 10,
    client: {
      weather: async (_params, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(new Error('Internal provider details'));
            },
            { once: true },
          );
        }),
      air: async () => new Map(),
    },
  });
  await assert.rejects(service.getForecast('Mumbai'), {
    status: 503,
    code: 'FORECAST_UNAVAILABLE',
    message: 'Forecast unavailable. Please try again later.',
  });
  assert.equal(aborted, true);
});

const coordinates = [
  [19.08, 72.88],
  [28.61, 77.21],
  [12.97, 77.59],
  [13.08, 80.27],
];

test(
  'authenticated forecast route isolates malformed cities and never writes events or payouts',
  { timeout: 45_000 },
  async (t) => {
    const calls = [];
    const times = Array.from({ length: 96 }, (_, i) =>
      new Date(Math.ceil(Date.now() / HOUR) * HOUR + i * HOUR).toISOString().slice(0, 16),
    );
    t.mock.method(globalThis, 'fetch', async (input, options) => {
      const url = new URL(input);
      assert.ok(['api.open-meteo.com', 'air-quality-api.open-meteo.com'].includes(url.host));
      calls.push(url);
      assert.equal(options?.method ?? 'GET', 'GET');
      const air = url.pathname.includes('air-quality');
      const payload = coordinates.map(([latitude, longitude], i) => ({
        latitude,
        longitude,
        location_id: i,
        utc_offset_seconds: 0,
        timezone: 'GMT',
        hourly_units: {
          time: 'iso8601',
          ...(air
            ? { pm2_5: 'μg/m³', pm10: 'μg/m³' }
            : { precipitation: 'mm', temperature_2m: '°C' }),
        },
        hourly: {
          time: times,
          ...(air
            ? {
                pm2_5: i === 0 ? [] : Array(times.length).fill(35),
                pm10: i === 0 ? [] : Array(times.length).fill(45),
              }
            : {
                precipitation: Array(times.length).fill(0),
                temperature_2m: Array(times.length).fill(32),
              }),
        },
      }));
      return new Response(JSON.stringify(payload), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const fixture = await startFixture();
    try {
      const { agent } = await fixture.makeUser();
      const endpoint = '/api/v1/environment/forecast';
      const moneyOrObservationCounts = () =>
        Promise.all([
          Event.countDocuments(),
          Payout.countDocuments(),
          Transaction.countDocuments(),
        ]);
      const before = await moneyOrObservationCounts();
      await request(fixture.app).get(`${endpoint}?city=Delhi`).expect(401);
      await agent.get(endpoint).expect(400);
      await agent.get(`${endpoint}?city=Unknown`).expect(400);
      await agent.get(`${endpoint}?city=Delhi&city=Chennai`).expect(400);
      await agent.get(`${endpoint}?city=Delhi&source=live`).expect(400);
      assert.equal(calls.length, 0);
      const good = await agent.get(`${endpoint}?city=Chennai`).expect(200);
      assert.equal(good.headers['cache-control'], 'private, no-store');
      assert.equal(good.body.data.city, 'Chennai');
      assert.equal(good.body.data.kind, 'forecast');
      assert.equal(good.body.data.model, true);
      assert.equal(good.body.data.hours.length, 72);
      assert.equal(good.body.data.hours[0].temperatureC, 32);
      assert.equal(good.body.data.hours[0].pm10, 45);
      const failed = await agent.get(`${endpoint}?city=Mumbai`).expect(503);
      assert.equal(failed.body.error.code, 'FORECAST_UNAVAILABLE');
      assert.equal(failed.body.data, null);
      assert.equal(calls.length, 2);
      for (const url of calls) {
        assert.equal(url.searchParams.get('latitude')?.split(',').length, 4);
        assert.equal(url.searchParams.get('longitude')?.split(',').length, 4);
        assert.equal(url.searchParams.get('forecast_days'), '4');
        assert.equal(url.searchParams.get('timezone'), 'UTC');
      }
      assert.deepEqual(await moneyOrObservationCounts(), before);
    } finally {
      await fixture.close();
    }
  },
);

test('partial forecasts preserve measured rain without manufacturing air data', async () => {
  const now = Date.now();
  const service = createForecastService({
    now: () => now,
    client: {
      weather: async () => new Map([['Mumbai', createSeries(now, { precipitation: 2 })]]),
      air: async () => {
        throw new Error('offline');
      },
    },
  });
  const out = await service.getForecast('Mumbai', true);
  assert.equal(out.hours[0].precipitationMm, 2);
  assert.equal(out.hours[0].pm25, null);
  await assert.rejects(service.getForecast('Mumbai'), { code: 'FORECAST_UNAVAILABLE' });
});

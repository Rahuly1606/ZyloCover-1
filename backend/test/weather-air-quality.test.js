import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCpcbAqi, modelAqi } from '../src/weather/cpcbAqi.js';
import { createOpenAqClient } from '../src/weather/openaqClient.js';
import { DAY_MS, HOUR_MS, sampleTimes } from '../src/weather/windows.js';

const fixtureKey = 'fixture-key-not-a-credential';
const start = Date.parse('2026-04-01T18:30:00Z');
const day = (t) => ({ start: t, end: t + DAY_MS });
const when = day(start);
const pm25 = { id: 2, units: 'µg/m³', name: 'pm25' };
const pm10 = { id: 1, units: 'μg/m³', name: 'pm10' };
const sensor = (id, parameter = pm25) => ({ id, parameter });
const location = (id, sensors, isMobile = false) => ({ id, sensors, isMobile });
const page = (results, p = 1, found = results.length, limit = 100) => ({
  meta: { page: p, found, limit },
  results,
});

function hourly(t, value, parameter = pm25, hasFlags = false, duration = HOUR_MS) {
  return {
    parameter,
    flagInfo: { hasFlags },
    period: {
      datetimeFrom: { utc: new Date(t).toISOString().replace('.000Z', '+00:00') },
      datetimeTo: { utc: new Date(t + duration).toISOString() },
    },
    value,
  };
}
const utcHours = (w, value, count = 24, parameter = pm25) =>
  Array.from({ length: count }, (_, i) =>
    hourly(w.start - HOUR_MS / 2 + i * HOUR_MS, value, parameter),
  );
const client = (request, options) =>
  createOpenAqClient(request, {
    apiKey: fixtureKey,
    minGapMs: 0,
    ...options,
  });

function virtualClock() {
  let time = start;
  const waits = [];
  return {
    now: () => time,
    waits,
    move: (ms) => {
      time += ms;
    },
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
  };
}

test('CPCB PM2.5 and PM10 breakpoints, interpolation, PM max, and severe cap', () => {
  const values = {
    pm25_24h: [
      [0, 0],
      [15, 25],
      [30, 50],
      [31, 51],
      [60, 100],
      [61, 101],
      [76, 152],
      [90, 200],
      [91, 201],
      [120, 300],
      [121, 301],
      [250, 400],
      [250.49, 400],
      [250.5, 401],
      [251, 401],
      [380, 500],
      [10000, 500],
    ],
    pm10_24h: [
      [0, 0],
      [25, 25],
      [50, 50],
      [51, 51],
      [100, 100],
      [101, 101],
      [150, 134],
      [250, 200],
      [251, 201],
      [350, 300],
      [351, 301],
      [430, 400],
      [431, 401],
      [510, 500],
      [10000, 500],
    ],
  };
  for (const [param, pairs] of Object.entries(values))
    for (const [conc, aqi] of pairs)
      assert.equal(computeCpcbAqi({ [param]: conc }), aqi, `${param} ${conc}`);
  assert.equal(computeCpcbAqi({ pm25_24h: 60, pm10_24h: 430 }), 400);
  assert.equal(computeCpcbAqi({ pm25_24h: 20, pm10_24h: null }), 33);
  assert.equal(computeCpcbAqi({ pm25_24h: null, pm10_24h: 0 }), 0);
});

test('absent, nonnumeric and negative PM values are not coerced', () => {
  for (const invalid of [null, undefined, -0.001, NaN, Infinity, '', '90', true, []]) {
    assert.equal(computeCpcbAqi({ pm25_24h: invalid, pm10_24h: invalid }), null);
    assert.equal(computeCpcbAqi({ pm25_24h: invalid, pm10_24h: 51 }), 51);
  }
  assert.equal(computeCpcbAqi(), null);
});

test('CAMS fallback uses same 16-hour rule per pollutant and skips missing values', () => {
  const times = [...sampleTimes(when)];
  assert.equal(times.length, 24);
  const pm2_5 = new Map(times.slice(0, 15).map((t) => [t, 250]));
  const pm10 = new Map(times.slice(8, 24).map((t) => [t, 100]));
  pm2_5.set(times[16], null);
  pm2_5.set(times[17], '250');
  assert.equal(modelAqi({ pm2_5, pm10 }, when), 100);
  const parsedSeries = new Map(times.map((t) => [t, { pm2_5: pm2_5.get(t), pm10: pm10.get(t) }]));
  assert.equal(modelAqi(parsedSeries, when), 100);
  pm10.delete(times[8]);
  assert.equal(modelAqi({ pm2_5, pm10 }, when), null);
  pm2_5.set(times[15], 250);
  assert.equal(modelAqi({ pm2_5, pm10 }, when), 400);
});

test('OpenAQ paginates, coalesces window dates, computes hourly station medians and caches 24h', async () => {
  const clock = virtualClock();
  const older = day(start - DAY_MS);
  const calls = [];
  const stationRows = [
    location(50, [sensor(60), sensor(61), sensor(67, { id: 3, units: 'ug/m3' })]),
    location(51, [sensor(62), sensor(68, { id: 1, units: 'mg/m³' })]),
    location(52, [sensor(63)]),
    location(53, [sensor(69)], true),
  ];
  const request = async (url, opts) => {
    assert.equal(url.origin, 'https://api.openaq.org');
    assert.equal(opts.headers['X-API-Key'], fixtureKey);
    assert.equal(url.searchParams.get('limit'), '100');
    calls.push([url.pathname, clock.now()]);
    const p = Number(url.searchParams.get('page'));
    if (url.pathname.endsWith('/locations')) {
      assert.equal(url.searchParams.get('coordinates'), '19.08,72.88');
      assert.equal(url.searchParams.get('radius'), '23000');
      assert.equal(url.searchParams.get('mobile'), 'false');
      return page(stationRows.slice((p - 1) * 2, p * 2), p, '4', 2);
    }
    const id = Number(/\/sensors\/(\d+)\/hours$/.exec(url.pathname)?.[1]);
    assert.ok(id >= 60 && id <= 63);
    assert.equal(
      url.searchParams.get('datetime_from'),
      new Date(older.start - HOUR_MS).toISOString(),
    );
    assert.equal(url.searchParams.get('datetime_to'), new Date(when.end).toISOString());
    const newerValue = id <= 61 ? 90 : 30;
    const olderValue = id <= 61 ? 250 : 60;
    return page(p === 1 ? utcHours(older, olderValue) : utcHours(when, newerValue), p, 48, 24);
  };
  const aq = client(request, { ...clock, minGapMs: 101, radiusM: 23_000 });
  const query = () => aq.airQuality('Mumbai', [when, older, older]);
  const expected = [
    [older.end, 100],
    [when.end, 50],
  ];
  assert.deepEqual([...(await query())], expected);
  assert.equal(calls.filter(([p]) => p.endsWith('/locations')).length, 2);
  assert.equal(calls.filter(([p]) => p.endsWith('/hours')).length, 8);
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i][1] - calls[i - 1][1] >= 101);
  assert.ok(clock.waits.length >= 9);
  assert.deepEqual([...(await query())], expected);
  assert.equal(calls.filter(([p]) => p.endsWith('/locations')).length, 2);
  clock.move(DAY_MS);
  assert.deepEqual([...(await query())], expected);
  assert.equal(calls.filter(([p]) => p.endsWith('/locations')).length, 4);
});

test('hourly station medians are taken before the day average', async () => {
  const aq = client(async (url) => {
    if (url.pathname.endsWith('/locations'))
      return page([
        location(1, [sensor(21)]),
        location(2, [sensor(22)]),
        location(3, [sensor(23)]),
      ]);
    const stable = url.pathname.includes('/23/');
    const highFirst = url.pathname.includes('/21/');
    return page(
      utcHours(when, 60, 16).map((r, i) => ({
        ...r,
        value: stable ? 60 : i < 8 === highFirst ? 180 : 0,
      })),
    );
  });
  // Every hourly median is 60, even though two of three station-level daily
  // means are 90. Averaging before station medians would produce AQI 200.
  assert.deepEqual([...(await aq.airQuality('Delhi', [when]))], [[when.end, 100]]);
});

test('at least 16 unique, unflagged and complete-in-window hours are needed per pollutant', async () => {
  const valid = utcHours(when, 90, 15);
  const malformed = [
    valid[0],
    valid[0],
    hourly(when.start + 15 * HOUR_MS, 90, pm25, true),
    hourly(when.start + 16 * HOUR_MS, 90, { id: 2, units: 'mg/m³' }),
    hourly(when.start + 17 * HOUR_MS, 90, pm25, false, HOUR_MS / 2),
    hourly(when.end - (3 * HOUR_MS) / 4, 90), // center before end, but interval straddles it
  ];
  const noTimezone = hourly(when.start + 18 * HOUR_MS, 90);
  noTimezone.period.datetimeFrom.utc = noTimezone.period.datetimeFrom.utc.replace('+00:00', '');
  malformed.push(noTimezone);
  let allowSecond = false;
  const aq = client(async (url) => {
    if (url.pathname.endsWith('/locations'))
      return page([location(1, [sensor(11), sensor(12, pm10)])]);
    if (url.pathname.includes('/12/')) return page(utcHours(when, 51, allowSecond ? 16 : 15, pm10));
    return page([...valid, ...malformed]);
  });
  const issues = [];
  const opts = { onIssue: (code) => issues.push(code) };
  assert.equal((await aq.airQuality('Chennai', [when], opts)).size, 0);
  assert.deepEqual(issues, ['openaq-insufficient-hours']);
  allowSecond = true;
  assert.deepEqual([...(await aq.airQuality('Chennai', [when], opts))], [[when.end, 51]]);
});

test('conflicting repeats from one sensor do not replace a trustworthy hour', async () => {
  const valid = utcHours(when, 90, 16);
  const conflict = { ...valid[15], value: 140 };
  const aq = client(async (url) =>
    url.pathname.endsWith('/locations')
      ? page([location(1, [sensor(3)])])
      : page([...valid, conflict, valid[15]]),
  );
  assert.equal((await aq.airQuality('Delhi', [when])).size, 0);
});

test('an incomplete or capped discovery does not present partial station votes as a completed fetch', async () => {
  let calls = 0;
  const aq = client(async (url) => {
    assert.ok(url.pathname.endsWith('/locations'));
    calls++;
    return page([location(calls, [sensor(calls)])], calls, '21', 1);
  });
  const issues = [];
  assert.equal(
    (await aq.airQuality('Bengaluru', [when], { onIssue: (c) => issues.push(c) })).size,
    0,
  );
  assert.equal(calls, 20);
  assert.deepEqual(issues, ['openaq-pagination-limit']);
  const invalid = client(async () => page([], 1, 4));
  assert.equal(
    (await invalid.airQuality('Mumbai', [when], { onIssue: (c) => issues.push(c) })).size,
    0,
  );
  assert.equal(issues.at(-1), 'openaq-incomplete-pagination');
});

test('terminal 429 honors Retry-After across cities without exposing the error or credential', async () => {
  const clock = virtualClock();
  let calls = 0;
  const aq = client(async () => {
    if (++calls === 1)
      throw Object.assign(new Error(fixtureKey), { status: 429, retryAfterMs: 20_000 });
    return page([]);
  }, clock);
  const issues = [];
  const opts = { onIssue: (c) => issues.push(c) };
  await Promise.all([aq.airQuality('Mumbai', [when], opts), aq.airQuality('Delhi', [when], opts)]);
  assert.equal(calls, 1);
  assert.deepEqual(issues, ['openaq-rate-limited', 'openaq-rate-limited']);
  clock.move(19_999);
  await aq.airQuality('Chennai', [when], opts);
  assert.equal(calls, 1);
  clock.move(1);
  await aq.airQuality('Chennai', [when], opts);
  assert.equal(calls, 2);
  assert.equal(issues.at(-1), 'openaq-no-usable-sensors');
  assert.doesNotMatch(issues.join(' '), new RegExp(fixtureKey));
});

test('key missing makes no calls; caller cancellation is not reported as an outage', async () => {
  let calls = 0;
  const aq = client(
    async () => {
      calls++;
      return page([]);
    },
    { apiKey: '   ' },
  );
  const issues = [];
  const opts = { onIssue: (c) => issues.push(c) };
  assert.equal((await aq.airQuality('Delhi', [when], opts)).size, 0);
  assert.deepEqual(issues, ['openaq-key-missing']);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(aq.airQuality('Delhi', [when], { ...opts, signal: controller.signal }), {
    name: 'AbortError',
  });
  assert.equal(calls, 0);
  assert.equal(issues.length, 1);
});

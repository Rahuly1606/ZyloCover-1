import { screenedQuote } from '../src/services/pricingCatalogue.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { CITY_COORDS, CITIES } from '../src/domain/cities.js';
import { weeklyPlanFixtures, weeklyPricingSettings } from '../src/fixtures/weeklyPricing.js';
import { PricingHistory } from '../src/models/PricingHistory.js';
import {
  buildPricingBacktest,
  collectPricingHistory,
  loadPricingHistory,
  risksForPlan,
  savePricingHistory,
} from '../src/services/pricingHistory.js';
import { createJsonRequest } from '../src/weather/http.js';
import { createOpenMeteoClient } from '../src/weather/openMeteoClient.js';
import { DAY_MS, HOUR_MS, istDay, istDayStart } from '../src/weather/windows.js';

const settings = weeklyPricingSettings();
const plan = weeklyPlanFixtures().find((p) => p.code === 'standard');
const city = 'Mumbai';
const occupation = 'two_wheeler_delivery';

test('archive batches use real provider contracts, a five-year IST span, and plan tier assumptions only when evidence is short', async () => {
  const queried = [],
    notices = [];
  const fetchImpl = async (url, { headers }) => {
    assert.equal(headers, undefined);
    assert.equal(url.searchParams.get('timezone'), 'UTC');
    assert.equal(url.searchParams.get('latitude'), '19.08,28.61,12.97,13.08');
    const start = url.searchParams.get('start_date'),
      end = url.searchParams.get('end_date');
    const from = Date.parse(`${start}T00:00Z`),
      to = Date.parse(`${end}T00:00Z`);
    const isArchive = url.pathname === '/v1/archive';
    if (!isArchive) assert.ok(start >= '2022-08-01');
    queried.push({ isArchive, start, end });
    const time = Array.from({ length: (to - from) / HOUR_MS + 24 }, (_, i) =>
      new Date(from + i * HOUR_MS).toISOString().slice(0, 16),
    );
    const payload = CITIES.map((name, index) => ({
      latitude: CITY_COORDS[name].lat,
      longitude: CITY_COORDS[name].lon,
      location_id: index,
      utc_offset_seconds: 0,
      timezone: 'GMT',
      hourly_units: isArchive
        ? { precipitation: 'mm', temperature_2m: '°C' }
        : { pm2_5: 'µg/m³', pm10: 'µg/m³' },
      hourly: {
        time,
        ...(isArchive
          ? {
              precipitation: time.map(() => (name === 'Chennai' ? null : 5.5)),
              temperature_2m: time.map(() => 44.5),
            }
          : { pm2_5: time.map(() => 30), pm10: time.map(() => 50) }),
      },
    }));
    return new Response(JSON.stringify(payload));
  };
  const rows = await collectPricingHistory({
    settings,
    client: createOpenMeteoClient(createJsonRequest({ fetchImpl, retries: 0 })),
    nowMs: Date.parse('2026-12-11T14:00:00Z'),
    notify: (event) => notices.push(event),
  });
  assert.deepEqual(
    rows.map((r) => r.city),
    CITIES,
  );
  const captured = rows.find((x) => x.city === city);
  assert.deepEqual([captured.from, captured.to, captured.years], ['2021-12-04', '2026-12-04', 5]);
  assert.equal(captured.records.length, 1826);
  assert.equal(captured.validDays.rain, 1826);
  assert.equal(captured.validDays.heat, 1826);
  assert.ok(captured.validDays.aqi > 365 && captured.validDays.aqi < 1826);
  assert.deepEqual(captured.records[0], {
    day: '2021-12-04',
    rain: 132,
    heat: Array(8).fill(44.5),
    aqi: null,
  });
  assert.equal(queried[0].start, '2021-12-03');
  assert.ok(queried.every(({ start, end }) => Date.parse(end) - Date.parse(start) <= 183 * DAY_MS));
  assert.ok(notices.some((x) => x.city === 'Chennai' && x.peril === 'rain'));
  assert.ok(notices.some((x) => x.city === 'Mumbai' && x.peril === 'aqi'));
  const risk = risksForPlan(plan, city, settings, captured);
  assert.equal(risk.rain.avgTierMultiplierBps, 8000);
  assert.equal(risk.heat.avgTierMultiplierBps, 7500);
  assert.equal(risk.rain.triggerDaysPerYear, settings.calibration.averageYearDays);
  assert.equal(risk.rain.years, 5);
  assert.equal(risk.rain.source, 'open-meteo-archive');
  assert.ok(Math.abs(risk.rain.monthlyShares.reduce((a, b) => a + b, 0) - 1) < 1e-10);
  assert.equal(risk.aqi.source, 'assumption');
  assert.equal(risk.aqi.triggerDaysPerYear, 0.5);
  assert.equal(risk.aqi.calibratedAt, null);
  assert.equal(risksForPlan(plan, 'Chennai', settings, rows.at(-1)).rain.source, 'assumption');
});

test('isolated archive failures are recorded without turning missing windows into zeros', async () => {
  let archiveAttempts = 0;
  const notices = [];
  const client = {
    archive: async () => {
      archiveAttempts++;
      throw new Error('provider debug string should not leak');
    },
    air: async () => ({ malformed: true }),
  };
  const history = await collectPricingHistory({
    settings,
    client,
    notify: (x) => notices.push(x),
    nowMs: Date.parse('2026-12-11T14:00Z'),
    chunkDays: 366,
  });
  assert.equal(archiveAttempts, 5);
  assert.ok(history.every((x) => Object.values(x.validDays).every((n) => n === 0)));
  assert.ok(
    history.every((x) =>
      x.records.every(
        (row) => row.rain === null && row.aqi === null && row.heat.every((t) => t === null),
      ),
    ),
  );
  assert.ok(
    notices.some((x) => x.type === 'archive-provider-unavailable' && x.reason === 'PROVIDER_ERROR'),
  );
  assert.ok(notices.some((x) => x.endpoint === 'air' && x.reason === 'INVALID_RESPONSE'));
  assert.doesNotMatch(JSON.stringify(notices), /debug string/);
});

function twelveMonths() {
  const from = '2025-12-01',
    to = '2026-12-01';
  const days = (istDayStart(to) - istDayStart(from)) / DAY_MS;
  return {
    city,
    from,
    to,
    years: 1,
    records: Array.from({ length: days }, (_, i) => ({
      day: istDay(istDayStart(from) + i * DAY_MS),
      rain: 0,
      heat: Array(8).fill(25),
      aqi: 0,
    })),
  };
}
const choices = { plan, city, occupation, settings };

test('stress replay blocks loss-making quotes even with a passing modeled price', () => {
  const history = twelveMonths();
  const options = { city, occupation };
  const normal = screenedQuote(plan, settings, history, options, 1);
  assert.equal(normal.replayLossRatio, 0);
  assert.equal(normal.underpriced, false);
  for (const row of history.records) row.rain = 220;
  const stressed = screenedQuote(plan, settings, history, options, 1);
  assert.ok(stressed.replayLossRatio > 1);
  assert.equal(stressed.underpriced, true);
});
test('replay skips first waiting period and pays the first qualifying heat block per IST day', () => {
  const history = twelveMonths();
  history.records[0].rain = 205;
  history.records[2].heat.splice(0, 2, 44.5, 47);
  const result = buildPricingBacktest({ ...choices, history });
  assert.equal(result.available, true);
  assert.equal(result.partial, false);
  assert.equal(result.totalPaidPaise, 30_000);
  assert.equal(result.months[0].paidPaise, 30_000);
  assert.equal(result.months.length, 12);
  assert.equal(
    result.months.reduce((n, m) => n + m.paidPaise, 0),
    result.totalPaidPaise,
  );
});

test('week and year caps are enforced together and the budget resets at the next policy week', () => {
  const history = twelveMonths();
  history.records[2].heat.splice(0, 2, 44.5, 47);
  history.records[2].rain = 130;
  history.records[3].aqi = 462;
  history.records[4].rain = 207;
  history.records[5].heat[0] = 47;
  history.records[8].heat[0] = 47;
  const withAnnualCap = buildPricingBacktest({
    ...choices,
    plan: { ...plan, annualLimitPaise: 130_000 },
    history,
  });
  const base = buildPricingBacktest({ ...choices, history });
  assert.equal(withAnnualCap.totalPaidPaise, 130_000);
  assert.equal(base.totalPaidPaise, 160_000);
  assert.equal(withAnnualCap.netPaise, 130_000 - withAnnualCap.totalPremiumPaise);
});

test('claim-free discount is repriced weekly, final partial week is prorated, and sparse history is unavailable', () => {
  const history = twelveMonths();
  const full = buildPricingBacktest({ ...choices, history });
  assert.equal(full.totalPremiumPaise, 402_271);
  assert.equal(
    full.months.reduce((n, m) => n + m.premiumPaise, 0),
    402_271,
  );
  history.records[13].aqi = null;
  const partial = buildPricingBacktest({ ...choices, history });
  assert.equal(partial.available, true);
  assert.equal(partial.partial, true);
  assert.equal(partial.coverage.validDays.aqi, 364);
  assert.ok(partial.totalPremiumPaise > full.totalPremiumPaise);
  for (const row of history.records.slice(0, 90)) row.aqi = null;
  const missing = buildPricingBacktest({ ...choices, history });
  assert.equal(missing.available, false);
  assert.match(missing.reason, /not enough historical windows/);
  assert.equal(buildPricingBacktest({ ...choices, history: null }).available, false);
});

test('disposable Mongo holds a validated compact archive and a failed retry preserves prior evidence', async () => {
  const from = '2021-12-04',
    to = '2026-12-04';
  const first = istDayStart(from),
    days = (istDayStart(to) - first) / DAY_MS;
  const captured = {
    city,
    from,
    to,
    years: 5,
    calibratedAt: new Date('2026-12-11T14:00:00Z'),
    source: { rain: 'open-meteo-archive', heat: 'open-meteo-archive', aqi: 'open-meteo-cams' },
    validDays: { rain: days, heat: days, aqi: 0 },
    records: Array.from({ length: days }, (_, i) => ({
      day: istDay(first + i * DAY_MS),
      rain: 132,
      heat: Array(8).fill(44.5),
      aqi: null,
    })),
  };
  const rs = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    binary: { version: '7.0.24' },
    replSet: { count: 1 },
  });
  try {
    await connectDatabase(rs.getUri('zylo_archive_test'));
    assert.deepEqual(await savePricingHistory([captured]), [{ city, updated: true }]);
    assert.equal(await PricingHistory.countDocuments(), 1);
    const stored = await loadPricingHistory(city);
    assert.equal(stored.validDays.rain, captured.validDays.rain);
    assert.equal(stored.records[0].rain, 132);
    assert.equal(stored.records[0].aqi, null);
    const failed = { ...captured, validDays: { rain: 0, heat: 0, aqi: 0 }, records: [] };
    assert.deepEqual(await savePricingHistory([failed]), [{ city, updated: false }]);
    await assert.rejects(
      savePricingHistory([{ ...captured, validDays: { ...captured.validDays, rain: 1 } }]),
      /coverage must match/i,
    );
    assert.equal((await loadPricingHistory(city)).records.length, 1826);
  } finally {
    await disconnectDatabase();
    await rs.stop();
  }
});

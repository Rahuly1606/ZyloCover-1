import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CITIES, CITY_COORDS } from '../src/domain/cities.js';
import {
  createOpenMeteoClient,
  heatMin,
  parseOpenMeteoBatch,
  rainTotal,
} from '../src/weather/openMeteoClient.js';
import { completedWindows, HOUR_MS, sampleTimes } from '../src/weather/windows.js';

function batch({ dates, weather = true, air = false }) {
  return CITIES.map((city, i) => ({
    // Open-Meteo omits location_id=0 in real JSON responses.
    ...(i > 0 && { location_id: i }),
    latitude: CITY_COORDS[city].lat + 0.01,
    longitude: CITY_COORDS[city].lon - 0.01,
    timezone: 'GMT',
    utc_offset_seconds: 0,
    hourly_units: {
      time: 'iso8601',
      ...(weather && { precipitation: 'mm', temperature_2m: '°C' }),
      ...(air && { pm2_5: 'μg/m³', pm10: 'µg/m³' }),
    },
    hourly: {
      time: dates,
      ...(weather && {
        precipitation: dates.map(() => i + 0.1),
        temperature_2m: dates.map((_, h) => 32 + i + h / 10),
      }),
      ...(air && { pm2_5: dates.map(() => 50 + i), pm10: dates.map(() => 90 + i) }),
    },
  }));
}
const now = Date.parse('2026-12-11T19:00:00Z');
const day = completedWindows(now, 24, 1)[0];
const block = completedWindows(now, 3, 1)[0];
const label = (ms) => new Date(ms).toISOString().slice(0, 16);

test('one request per batch uses four corresponding coordinates and selected hours/units', async () => {
  const hours = sampleTimes(day).map(label);
  const calls = [];
  const ctl = new AbortController();
  const client = createOpenMeteoClient(async (url, options) => {
    calls.push([url, options]);
    return batch({
      dates: hours,
      air: url.pathname.includes('air-quality'),
      weather: !url.pathname.includes('air-quality'),
    });
  });
  const weather = await client.weather({ signal: ctl.signal });
  const weatherUrl = calls[0][0];
  assert.equal(weatherUrl.host, 'api.open-meteo.com');
  assert.equal(weatherUrl.pathname, '/v1/forecast');
  assert.equal(weatherUrl.searchParams.get('latitude'), '19.08,28.61,12.97,13.08');
  assert.equal(weatherUrl.searchParams.get('longitude'), '72.88,77.21,77.59,80.27');
  assert.equal(weatherUrl.searchParams.get('past_days'), '3');
  assert.equal(weatherUrl.searchParams.get('forecast_days'), '1');
  assert.equal(weatherUrl.searchParams.get('timezone'), 'UTC');
  assert.equal(weatherUrl.searchParams.get('temperature_unit'), 'celsius');
  assert.equal(weatherUrl.searchParams.get('precipitation_unit'), 'mm');
  assert.equal(calls[0][1].signal, ctl.signal);
  assert.deepEqual([...weather.keys()], CITIES);
  assert.equal(weather.get('Chennai').get(sampleTimes(day)[0]).precipitation, 3.1);
  const air = await client.air({ forecast_hours: 73 });
  const airUrl = calls[1][0];
  assert.equal(airUrl.pathname, '/v1/air-quality');
  assert.equal(airUrl.searchParams.get('forecast_hours'), '73');
  assert.equal(airUrl.searchParams.get('forecast_days'), null);
  assert.equal(airUrl.searchParams.get('past_days'), null);
  assert.equal(airUrl.searchParams.get('hourly'), 'pm2_5,pm10');
  assert.equal(air.get('Delhi').get(sampleTimes(day)[0]).pm10, 91);
  await client.archive({ start_date: '2021-12-01', end_date: '2026-12-11' });
  const history = calls[2][0];
  assert.equal(history.host, 'archive-api.open-meteo.com');
  assert.equal(history.searchParams.get('start_date'), '2021-12-01');
  assert.equal(history.searchParams.get('end_date'), '2026-12-11');
  assert.equal(calls.length, 3);
});

test('malformed cities and misaligned/repeated labels never shift data to another city or fill gaps', () => {
  const stamps = sampleTimes(day);
  const payload = batch({ dates: stamps.map(label) });
  payload[0].hourly.precipitation.pop(); // still usable for heat, conservatively not rain
  payload[1].location_id = 2;
  payload[2].utc_offset_seconds = 19_800;
  payload[3].hourly.time = [...payload[3].hourly.time];
  payload[3].hourly.time[1] = payload[3].hourly.time[0]; // repeated hour is not trustworthy
  payload[3].hourly.temperature_2m[2] = '34';
  const result = parseOpenMeteoBatch(payload, ['precipitation', 'temperature_2m']);
  assert.deepEqual([...result.keys()], ['Mumbai', 'Chennai']);
  assert.ok(!Object.hasOwn(result.get('Mumbai').get(stamps[0]), 'precipitation'));
  assert.ok(!result.get('Chennai').has(stamps[0]) && !result.get('Chennai').has(stamps[1]));
  assert.ok(!Object.hasOwn(result.get('Chennai').get(stamps[2]), 'temperature_2m'));
  assert.equal(result.get('Chennai').get(stamps[3]).temperature_2m, 35.3);
  assert.throws(() => parseOpenMeteoBatch(payload.slice(1), ['precipitation']), {
    code: 'INVALID_RESPONSE',
  });
});

test('UTC-labeled precipitation sums exactly 24 real bins and ignores neighboring labels', () => {
  const samples = sampleTimes(day);
  const series = new Map(samples.map((t) => [t, { precipitation: 1.111 }]));
  series.set(samples[0] - HOUR_MS, { precipitation: 999 });
  series.set(samples.at(-1) + HOUR_MS, { precipitation: 999 });
  assert.equal(rainTotal(series, day), 26.7);
  for (const invalid of [null, -1, Infinity, NaN, '1.111']) {
    series.get(samples[7]).precipitation = invalid;
    assert.equal(rainTotal(series, day), null);
  }
  series.delete(samples[7]);
  assert.equal(rainTotal(series, day), null);
  assert.equal(rainTotal(series, block), null);
});

test('heat uses the coolest of the three returned samples without rounding to a tier', () => {
  const stamps = sampleTimes(block);
  const series = new Map(stamps.map((t, i) => [t, { temperature_2m: [42.5, 41.99, 43.0][i] }]));
  assert.equal(heatMin(series, block), 41.99);
  series.get(stamps[1]).temperature_2m = null;
  assert.equal(heatMin(series, block), null);
  assert.equal(heatMin(series, day), null);
});

test('wrong measurement units, negative PM and malformed station rows do not become readings', () => {
  const stamp = sampleTimes(day)[0];
  const payload = batch({ dates: [label(stamp)], weather: false, air: true });
  payload[0].hourly_units.pm2_5 = 'mg/m³';
  payload[1].hourly.pm2_5[0] = -1;
  payload[2].hourly.pm2_5[0] = null;
  payload[2].hourly.pm10[0] = null;
  const result = parseOpenMeteoBatch(payload, ['pm2_5', 'pm10']);
  assert.deepEqual(result.get('Mumbai').get(stamp), { pm10: 90 });
  assert.deepEqual(result.get('Delhi').get(stamp), { pm10: 91 });
  assert.equal(result.has('Bengaluru'), false);
  assert.deepEqual(result.get('Chennai').get(stamp), { pm2_5: 53, pm10: 93 });
});

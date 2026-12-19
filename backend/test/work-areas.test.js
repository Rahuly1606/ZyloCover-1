import assert from 'node:assert/strict';
import test from 'node:test';
import { searchAreas, CITY_COORDS, workArea } from '../src/domain/cities.js';
import { createOpenMeteoClient } from '../src/weather/openMeteoClient.js';
import { createForecastService } from '../src/services/forecastService.js';
import { monitoredAreas } from '../src/services/workAreas.js';
import { startFixture } from '../test-support/fixture.js';
import { seedWeeklyPricing } from '../src/services/pricingCatalogue.js';
import { transaction } from '../src/utils/transaction.js';

test('all directory coordinates are usable, aliases resolve and arbitrary strings fail', () => {
  assert.ok(Object.keys(CITY_COORDS).length >= 7300);
  for (const [city, { lat, lon }] of Object.entries(CITY_COORDS)) {
    assert.equal(workArea.parse(city), city);
    assert.ok(lat > 5 && lat < 38 && lon > 65 && lon < 99, city);
  }
  assert.equal(searchAreas('gurgaon').areas[0].name, 'Gurugram');
  assert.equal(searchAreas('Rajahmundry').areas[0].name, 'Rajamahendravaram');
  assert.equal(workArea.safeParse('constructor').success, false);
  const names = new Set();
  for (let page = 1; page <= Math.ceil(searchAreas('').count / 40); page++)
    for (const item of searchAreas('', page).areas) names.add(item.name);
  assert.equal(names.size, Object.keys(CITY_COORDS).length);
});

test('parallel single-city forecasts send separate coordinates and share identical requests', async () => {
  const now = Date.UTC(2026, 1, 1);
  const seen = [];
  const client = createOpenMeteoClient(async (url) => {
    const latitude = Number(url.searchParams.get('latitude'));
    seen.push(latitude);
    return {
      latitude,
      longitude: Number(url.searchParams.get('longitude')),
      hourly_units: { temperature_2m: '\u00b0C', pm10: '\u03bcg/m\u00b3' },
      hourly: { time: ['2026-02-01T00:00'], temperature_2m: [latitude], pm10: [12] },
    };
  });
  const service = createForecastService({ now: () => now, client });
  const cities = ['Pune', 'Guwahati', 'Pune'];
  const rows = await Promise.all(cities.map((name) => service.getForecast(name)));
  assert.equal(seen.length, 4);
  for (const [i, row] of rows.entries())
    assert.equal(row.hours[0].temperatureC, CITY_COORDS[cities[i]].lat);
});

test('saved towns drive monitoring and provisional prices cannot be purchased', async (t) => {
  const f = await startFixture();
  t.after(() => f.close());
  await transaction(seedWeeklyPricing);
  const { agent } = await f.makeUser();
  const city = 'Warangal';
  const result = await agent.get('/api/v1/environment/areas?q=Warangal').expect(200);
  assert.equal(result.body.data.areas[0].name, city);
  await agent
    .patch('/api/v1/me/profile')
    .send({ city, occupation: 'delivery', platform: 'Demo' })
    .expect(200);
  assert.ok((await monitoredAreas()).includes(city));
  const plan = (await agent.get('/api/v1/pricing/plans').expect(200)).body.data.plans[0];
  const input = {
    city,
    planId: plan.id,
    occupation: 'two_wheeler_delivery',
    termWeeks: 1,
    declaredDailyEarningsPaise: 50000,
  };
  const { quote } = (await agent.post('/api/v1/pricing/quote').send(input).expect(200)).body.data;
  assert.equal(quote.needsCalibration, true);
  await agent
    .post('/api/v1/pricing/activate')
    .send({ ...input, version: plan.version, acceptedPaise: quote.finalWeeklyPaise })
    .expect(409);
});

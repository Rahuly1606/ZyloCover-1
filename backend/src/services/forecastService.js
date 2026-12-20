import { CITIES, isWorkArea } from '../domain/cities.js';
import { ApiError } from '../utils/api.js';
import { createJsonRequest } from '../weather/http.js';
import { createOpenMeteoClient } from '../weather/openMeteoClient.js';

const HOUR = 3_600_000;
const HOURS = 72;
const TTL = 30 * 60_000;
const UNAVAILABLE_RETRY_DELAY = 60_000;
const query = Object.freeze({ forecast_days: 4, timezone: 'UTC' });
const unavailable = () =>
  new ApiError(503, 'FORECAST_UNAVAILABLE', 'Forecast unavailable. Please try again later.');
const measured = (value, lower = -Infinity) =>
  Number.isFinite(value) && value >= lower ? value : null;
const hasWeather = (h) => h.precipitationMm !== null || h.temperatureC !== null;
const hasParticles = (h) => h.pm25 !== null || h.pm10 !== null;

function nextHours(entry, current, partial = false) {
  const start = Math.ceil(current / HOUR) * HOUR;
  const hours = Array.from({ length: HOURS }, (_, index) => {
    const time = start + index * HOUR;
    const weather = entry.weather.get(time);
    const air = entry.air.get(time);
    return {
      timestamp: new Date(time).toISOString(),
      precipitationMm: measured(weather?.precipitation, 0),
      temperatureC: measured(weather?.temperature_2m),
      pm25: measured(air?.pm2_5, 0),
      pm10: measured(air?.pm10, 0),
    };
  });
  // Only explicit partial requests may display a single provider feed.
  if (partial) return hours.some(hasWeather) || hours.some(hasParticles) ? hours : null;
  return hours.some(hasWeather) && hours.some(hasParticles) ? hours : null;
}

/** Forecasts are independent from observations. This service never imports
 *  the event/settlement pipeline and holds only in-memory provider responses. */
export function createForecastService({
  client = createOpenMeteoClient(createJsonRequest()),
  now = Date.now,
  deadlineMs = 12_000,
} = {}) {
  const cache = new Map();
  const retryAt = new Map();
  const inFlight = new Map();

  async function refresh(locations) {
    const controller = new AbortController();
    let timer;
    const expired = new Promise((resolve) => {
      // Keep a server request faster than the frontend's request timeout.
      timer = setTimeout(() => {
        controller.abort();
        resolve([]);
      }, deadlineMs);
    });
    const operations = Promise.allSettled([
      Promise.resolve().then(() => client.weather(query, { locations, signal: controller.signal })),
      Promise.resolve().then(() => client.air(query, { locations, signal: controller.signal })),
    ]);
    const [weather, air] = await Promise.race([operations, expired]).finally(() =>
      clearTimeout(timer),
    );
    const issued = now();
    for (const city of locations) {
      const weatherHours = weather?.status === 'fulfilled' && weather.value?.get?.(city);
      const airHours = air?.status === 'fulfilled' && air.value?.get?.(city);
      if (weatherHours instanceof Map || airHours instanceof Map) {
        const entry = {
          weather: weatherHours instanceof Map ? weatherHours : new Map(),
          air: airHours instanceof Map ? airHours : new Map(),
          issued,
        };
        if (nextHours(entry, issued, true)) {
          if (cache.size >= 256 && !cache.has(city)) cache.delete(cache.keys().next().value);
          cache.set(city, entry);
          if (nextHours(entry, issued)) retryAt.delete(city);
          else retryAt.set(city, issued + UNAVAILABLE_RETRY_DELAY);
          continue;
        }
      }
      // One unusable city never evicts fresh entries for other cities and
      // cannot force a new four-city batch on every browser retry.
      retryAt.set(city, issued + UNAVAILABLE_RETRY_DELAY);
    }
  }

  function available(city, partial) {
    const entry = cache.get(city);
    const current = now();
    if (!entry || current >= entry.issued + TTL) return null;
    const hours = nextHours(entry, current, partial);
    if (partial && !nextHours(entry, current) && current >= entry.issued + UNAVAILABLE_RETRY_DELAY)
      return null;
    if (!hours) return null;
    return {
      kind: 'forecast',
      provider: 'open-meteo',
      model: true,
      city,
      issuedAt: new Date(entry.issued).toISOString(),
      hours,
    };
  }

  async function getForecast(city, partial = false) {
    if (!isWorkArea(city)) throw new ApiError(400, 'INVALID_CITY', 'Choose a supported city.');
    const hit = available(city, partial);
    if (hit) return hit;
    if ((retryAt.get(city) ?? 0) > now()) throw unavailable();
    const batch = CITIES.includes(city) ? CITIES : [city];
    const key = batch[0];
    if (!inFlight.has(key))
      inFlight.set(
        key,
        refresh(batch).finally(() => inFlight.delete(key)),
      );
    await inFlight.get(key);
    const forecast = available(city, partial);
    if (!forecast) throw unavailable();
    return forecast;
  }
  return Object.freeze({ getForecast });
}

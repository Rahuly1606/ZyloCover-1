import { CITIES, CITY_COORDS } from '../domain/cities.js';
import { ProviderError } from './http.js';
import { HOUR_MS, parseUtcHour, sampleTimes } from './windows.js';

const WEATHER = 'https://api.open-meteo.com/v1/forecast';
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const WEATHER_FIELDS = ['precipitation', 'temperature_2m'];
const PM_FIELDS = ['pm2_5', 'pm10'];
const TIME_PARAMS = [
  'past_days',
  'forecast_days',
  'past_hours',
  'forecast_hours',
  'start_date',
  'end_date',
  'start_hour',
  'end_hour',
];
const UTC_ZONES = new Set(['UTC', 'GMT', 'Etc/UTC', 'Etc/GMT']);

function expectedUnit(field, unit) {
  if (typeof unit !== 'string') return false;
  if (field === 'temperature_2m') return unit === '°C';
  if (field === 'precipitation') return unit === 'mm';
  return ['μg/m3', 'ug/m3'].includes(unit.normalize('NFKC'));
}

function validValue(field, value) {
  if (!Number.isFinite(value)) return false;
  if (field === 'temperature_2m') return value >= -60 && value <= 65;
  return value >= 0;
}

function representsCity(result, city, index) {
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.error) return false;
  if (result.location_id !== undefined && result.location_id !== index) return false;
  if (result.latitude === undefined && result.longitude === undefined) return true;
  if (!Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) return false;
  // The provider reports a grid cell centre instead of exactly echoing our coordinate.
  // This is a broad sanity check, not a substitute for the provider's ordering contract.
  const { lat, lon } = CITY_COORDS[city];
  return Math.abs(lat - result.latitude) <= 2 && Math.abs(lon - result.longitude) <= 2;
}

export function parseOpenMeteoBatch(payload, fields, locations = CITIES) {
  if (locations.length === 1 && !Array.isArray(payload)) payload = [payload];
  if (!Array.isArray(payload) || payload.length !== locations.length) {
    // Without one response slot per request index there is no reliable match,
    // including because location_id=0 is often omitted.
    throw new ProviderError('INVALID_RESPONSE');
  }
  const cities = new Map();
  for (const [i, city] of locations.entries()) {
    const result = payload[i];
    if (
      !representsCity(result, city, i) ||
      (result.utc_offset_seconds !== undefined && result.utc_offset_seconds !== 0) ||
      (result.timezone !== undefined && !UTC_ZONES.has(result.timezone)) ||
      (result.hourly_units?.time !== undefined && result.hourly_units.time !== 'iso8601')
    )
      continue;
    const hourly = result.hourly;
    if (!Array.isArray(hourly?.time) || !hourly.time.length) continue;
    const usable = fields.filter(
      (field) =>
        Array.isArray(hourly[field]) &&
        hourly[field].length === hourly.time.length &&
        expectedUnit(field, result.hourly_units?.[field]),
    );
    if (!usable.length) continue;
    const series = new Map();
    const seen = new Set();
    for (const [idx, raw] of hourly.time.entries()) {
      const timestamp = parseUtcHour(raw);
      if (timestamp === null) continue;
      if (seen.has(timestamp)) {
        series.delete(timestamp); // even identical duplicates aren't evidence of two hours
        continue;
      }
      seen.add(timestamp);
      const row = {};
      for (const field of usable) {
        const value = hourly[field][idx];
        if (validValue(field, value)) row[field] = value;
      }
      if (Object.keys(row).length) series.set(timestamp, row);
    }
    if (series.size) cities.set(city, series);
  }
  return cities;
}

// params uses the provider's UTC query names; signal can be supplied here or
// as the second argument. Unit, timezone, locations, fields and hosts are fixed.
export function createOpenMeteoClient(request) {
  async function get(endpoint, fields, params = {}, options = {}) {
    const locations = options.locations ?? CITIES;
    const url = new URL(endpoint);
    const query = url.searchParams;
    query.set('latitude', locations.map((city) => CITY_COORDS[city].lat).join(','));
    query.set('longitude', locations.map((city) => CITY_COORDS[city].lon).join(','));
    query.set('hourly', fields.join(','));
    query.set('timezone', 'UTC');
    query.set('timeformat', 'iso8601');
    if (endpoint !== AIR) {
      query.set('temperature_unit', 'celsius');
      query.set('precipitation_unit', 'mm');
    }
    let explicitRange = false;
    for (const key of TIME_PARAMS) {
      if (params[key] !== undefined) {
        query.set(key, String(params[key]));
        explicitRange = true;
      }
    }
    if (!explicitRange && endpoint !== ARCHIVE) {
      query.set('past_days', '3');
      query.set('forecast_days', '1');
    }
    const parsed = await request(url, { signal: options.signal ?? params.signal });
    return parseOpenMeteoBatch(parsed, fields, locations);
  }
  return Object.freeze({
    weather: (params, options) => get(WEATHER, WEATHER_FIELDS, params, options),
    air: (params, options) => get(AIR, PM_FIELDS, params, options),
    archive: (params, options) => get(ARCHIVE, WEATHER_FIELDS, params, options),
  });
}

function completeSamples(series, window, field, expectedHours) {
  if (!series || window.end - window.start !== expectedHours * HOUR_MS) return null;
  const values = sampleTimes(window).map((ms) => series.get(ms)?.[field]);
  return values.length === expectedHours && values.every((value) => validValue(field, value))
    ? values
    : null;
}

// Open-Meteo defines precipitation at a timestamp as the preceding hour's
// sum. IST midnight falls at :30 UTC, but the requested provider bins end at
// :00 UTC. We use the 24 unmodified labels inside the IST day: the effective
// accumulation interval starts and ends 30 minutes early. These are model bins,
// not precise local-midnight station totals; calibration uses the same rule.
export function rainTotal(series, window) {
  const hours = completeSamples(series, window, 'precipitation', 24);
  if (!hours) return null;
  const sum = hours.reduce((acc, value) => acc + value, 0);
  if (!Number.isFinite(sum) || sum > 3000) return null;
  return Math.round((sum + Number.EPSILON * sum) * 10) / 10;
}

// Samples are instantaneous modeled temperatures, not continuous monitoring.
// A hot stretch crossing an IST block boundary may qualify in neither block.
export function heatMin(series, window) {
  const hours = completeSamples(series, window, 'temperature_2m', 3);
  return hours ? Math.min(...hours) : null;
}

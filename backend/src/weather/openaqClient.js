import { setTimeout as delay } from 'node:timers/promises';
import { CITY_COORDS } from '../domain/cities.js';
import { DAY_MS, HOUR_MS } from './windows.js';
import { computeCpcbAqi, meanValidPmHours, validPm } from './cpcbAqi.js';

const baseUrl = 'https://api.openaq.org/v3';
const pageSize = 100;
const pageLimit = 20;
const pmNames = new Map([
  [1, 'pm10'],
  [2, 'pm25'],
]);
const pause = (ms, signal) => delay(ms, undefined, { signal });

class DataIssue extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function parameterOf(parameter) {
  if (typeof parameter?.units !== 'string') return undefined;
  // Normalise equivalent micro signs, cubic exponent and spacing only.
  const unit = parameter.units.normalize('NFKC').replace(/[\s^]/gu, '').replaceAll('μ', 'u');
  return unit === 'ug/m3' ? pmNames.get(parameter.id) : undefined;
}
const validId = (n) => Number.isSafeInteger(n) && n > 0;

function utcTime(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|\+00:00)$/.test(value)
  )
    return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19)
    ? ms
    : NaN;
}
function hourReading(row, expected) {
  const from = utcTime(row?.period?.datetimeFrom?.utc);
  const to = utcTime(row?.period?.datetimeTo?.utc);
  if (
    row?.flagInfo?.hasFlags !== false ||
    !validPm(row?.value) ||
    parameterOf(row?.parameter) !== expected ||
    to - from !== HOUR_MS
  )
    return null;
  return { center: from + HOUR_MS / 2, to, value: row.value };
}

function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const i = Math.floor(values.length / 2);
  return values.length % 2 ? values[i] : values[i - 1] + (values[i] - values[i - 1]) / 2;
}
function windowSlots(window) {
  return {
    ...window,
    pm25: Array.from({ length: 24 }, () => new Map()),
    pm10: Array.from({ length: 24 }, () => new Map()),
  };
}
function record(slots, sensor, row) {
  const hour = hourReading(row, sensor.pollutant);
  if (!hour) return;
  for (const bin of slots) {
    // Use the center of the station's one-hour interval, so a UTC-aligned
    // interval can join an IST-aligned slot at most once. Never use an
    // interval that is not complete by the IST day end.
    if (hour.center < bin.start || hour.center >= bin.end || hour.to > bin.end) continue;
    const stations = bin[sensor.pollutant][Math.floor((hour.center - bin.start) / HOUR_MS)];
    if (!stations.has(sensor.stationId)) stations.set(sensor.stationId, new Map());
    const values = stations.get(sensor.stationId);
    // A conflicting repeated sensor value is unusable; repeats never add a vote.
    values.set(
      sensor.id,
      !values.has(sensor.id) || values.get(sensor.id) === hour.value ? hour.value : null,
    );
  }
}
function stationMedians(slots) {
  return slots.map((hour) =>
    median(
      [...hour.values()]
        .map((sensors) => median([...sensors.values()].filter(validPm)))
        .filter(validPm),
    ),
  );
}

// OpenAQ v3 paths and field names verified against:
// https://docs.openaq.org/api/operations/locations_get_v3_locations_get
// https://docs.openaq.org/api/operations/sensor_hourly_measurements_get_v3_sensors__sensors_id__hours_get
// https://docs.openaq.org/resources/locations (PM10=id 1; PM2.5=id 2)
// https://docs.openaq.org/using-the-api/pagination (limit/page, meta.found)
export function createOpenAqClient(
  request,
  { apiKey, radiusM = 25_000, now = Date.now, sleep = pause, minGapMs = 1100 } = {},
) {
  if (!Number.isSafeInteger(radiusM) || radiusM <= 0 || radiusM > 25_000)
    throw new Error('OpenAQ radius must be 1–25000 meters');
  if (!Number.isFinite(minGapMs) || minGapMs < 0) throw new Error('OpenAQ throttle is invalid');
  const cache = new Map();
  let queue = Promise.resolve();
  let nextRequestAt = -Infinity;
  let cooldownUntil = -Infinity;

  function get(url, signal) {
    // All discovery and hour calls from all cities share one serial throttle.
    const scheduled = queue.then(async () => {
      signal?.throwIfAborted();
      let t = now();
      if (t < cooldownUntil) throw new DataIssue('openaq-rate-limited');
      if (t < nextRequestAt) await sleep(nextRequestAt - t, signal);
      signal?.throwIfAborted();
      t = now();
      nextRequestAt = t + minGapMs;
      try {
        return await request(url, { headers: { 'X-API-Key': apiKey }, signal });
      } catch (error) {
        // The shared request client already honored Retry-After for its own
        // retries. A terminal 429 also cools down subsequent sensor calls.
        if (error?.status === 429) {
          const retryAfter = Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : 60_000;
          cooldownUntil = now() + Math.max(minGapMs, retryAfter);
          throw new DataIssue('openaq-rate-limited');
        }
        if ([401, 403].includes(error?.status)) throw new DataIssue('openaq-auth-unavailable');
        throw error;
      }
    });
    queue = scheduled.catch(() => {});
    return scheduled;
  }

  async function getPages(path, params, signal) {
    const all = [];
    for (let page = 1; page <= pageLimit; page++) {
      const url = new URL(`${baseUrl}${path}`);
      url.search = new URLSearchParams({ ...params, limit: String(pageSize), page: String(page) });
      const data = await get(url, signal);
      const limit = data?.meta?.limit ?? pageSize;
      if (
        !Array.isArray(data?.results) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > pageSize ||
        (data.meta?.page != null && data.meta.page !== page) ||
        data.results.length > limit
      )
        throw new DataIssue('openaq-invalid-pagination');
      const count = data.meta?.found;
      const n = typeof count === 'string' && /^\d+$/.test(count) ? Number(count) : count;
      // Some upstream pages have no exact total (null or a lower-bound string).
      const found = Number.isSafeInteger(n) && n >= 0 ? n : null;
      all.push(...data.results);
      if (found !== null) {
        if (all.length > found) throw new DataIssue('openaq-invalid-pagination');
        if (all.length === found) return all;
        if (data.results.length < limit) throw new DataIssue('openaq-incomplete-pagination');
      } else if (data.results.length < limit) return all;
    }
    // Refuse to label a capped response as a complete set of stations/hours.
    throw new DataIssue('openaq-pagination-limit');
  }

  async function stations(city, signal) {
    const saved = cache.get(city);
    if (saved && saved.expiresAt > now()) return saved.sensors;
    const { lat, lon } = CITY_COORDS[city];
    // Filter embedded sensor parameters locally so stations with just one PM
    // pollutant are included regardless of the provider's array filter mode.
    const rows = await getPages(
      '/locations',
      {
        coordinates: `${lat},${lon}`,
        radius: String(radiusM),
        iso: 'IN',
        mobile: 'false',
        order_by: 'id',
        sort_order: 'asc',
      },
      signal,
    );
    const found = new Map();
    const ambiguous = new Set();
    for (const location of rows) {
      if (location?.isMobile !== false || !validId(location.id) || !Array.isArray(location.sensors))
        continue;
      for (const sensor of location.sensors) {
        const pollutant = parameterOf(sensor?.parameter);
        if (!pollutant || !validId(sensor?.id)) continue;
        const prev = found.get(sensor.id);
        if (prev && (prev.stationId !== location.id || prev.pollutant !== pollutant))
          ambiguous.add(sensor.id);
        found.set(sensor.id, { id: sensor.id, stationId: location.id, pollutant });
      }
    }
    const sensors = [...found.values()].filter((s) => !ambiguous.has(s.id));
    cache.set(city, { expiresAt: now() + DAY_MS, sensors });
    return sensors;
  }

  return {
    async airQuality(city, windows, { signal, onIssue = () => {} } = {}) {
      signal?.throwIfAborted();
      if (typeof apiKey !== 'string' || !apiKey.trim()) {
        onIssue('openaq-key-missing');
        return new Map();
      }
      if (!Object.hasOwn(CITY_COORDS, city)) {
        onIssue('openaq-unknown-city');
        return new Map();
      }
      const bins = [
        ...new Map(
          windows
            .filter(
              (w) =>
                Number.isSafeInteger(w?.start) &&
                Number.isSafeInteger(w?.end) &&
                w.end - w.start === DAY_MS,
            )
            .map((w) => [w.end, windowSlots(w)]),
        ).values(),
      ].sort((a, b) => a.end - b.end);
      if (!bins.length) return new Map();

      let sensors;
      try {
        sensors = await stations(city, signal);
      } catch (e) {
        signal?.throwIfAborted();
        onIssue(e instanceof DataIssue ? e.code : 'openaq-stations-unavailable');
        return new Map();
      }
      if (!sensors.length) {
        onIssue('openaq-no-usable-sensors');
        return new Map();
      }
      // Widen the start by one hour for intervals centered on the first IST
      // slot; the actual interval center and end checks below are authoritative.
      const range = {
        datetime_from: new Date(bins[0].start - HOUR_MS).toISOString(),
        datetime_to: new Date(bins.at(-1).end).toISOString(),
      };
      for (const sensor of sensors) {
        try {
          const rows = await getPages(`/sensors/${sensor.id}/hours`, range, signal);
          for (const row of rows) record(bins, sensor, row);
        } catch (e) {
          signal?.throwIfAborted();
          const code = e instanceof DataIssue ? e.code : 'openaq-sensor-unavailable';
          onIssue(code);
          if (code === 'openaq-rate-limited' || code === 'openaq-auth-unavailable') break;
        }
      }
      const output = new Map();
      for (const bin of bins) {
        const value = computeCpcbAqi({
          pm25_24h: meanValidPmHours(stationMedians(bin.pm25)),
          pm10_24h: meanValidPmHours(stationMedians(bin.pm10)),
        });
        if (value !== null) output.set(bin.end, value);
        else onIssue('openaq-insufficient-hours', { timestamp: new Date(bin.end).toISOString() });
      }
      return output;
    },
  };
}

import cron from 'node-cron';
import { createProviderIngest } from '../services/events.js';
import { CITIES } from '../domain/cities.js';
import { databaseReady } from '../config/database.js';
import { readWeatherConfig } from '../config/weather.js';
import { log } from '../utils/log.js';
import { completedWindows } from '../weather/windows.js';
import { createJsonRequest, ProviderError } from '../weather/http.js';
import { createOpenMeteoClient, heatMin, rainTotal } from '../weather/openMeteoClient.js';
import { createOpenAqClient } from '../weather/openaqClient.js';
import { modelAqi } from '../weather/cpcbAqi.js';

const types = Object.freeze({
  rain: { unit: 'mm', aggregation: 'total' },
  heat: { unit: 'C', aggregation: 'sustained' },
  aqi: { unit: 'CPCB_AQI', aggregation: 'average24h' },
});
const LIMIT_PER_BATCH = 4;
const outcomes = () => ({
  created: 0,
  duplicate: 0,
  rejected: 0,
  conflict: 0,
  error: 0,
  skipped: 0,
});
const reasonCode = (err) => (err instanceof ProviderError ? err.code : 'INTERNAL_OR_STORE_ERROR');
function ingestError(err) {
  if (err?.code === 'EVENT_CONFLICT') return 'conflict';
  if (err?.code === 'OBSERVATION_REJECTED' || err?.name === 'ZodError') return 'rejected';
  return 'error';
}
function observation(type, city, value, window) {
  return {
    type,
    city,
    value,
    ...types[type],
    durationHours: window.hours,
    timestamp: new Date(window.end).toISOString(),
  };
}

export function createWeatherRunner(
  settings,
  {
    fetchImpl = globalThis.fetch,
    request = createJsonRequest({ fetchImpl, timeoutMs: settings.timeoutMs }),
    openMeteo = createOpenMeteoClient(request),
    openAq = createOpenAqClient(request, { apiKey: settings.openAqKey, radiusM: settings.radiusM }),
    ingestFactory = createProviderIngest,
    now = Date.now,
    logger = log,
  } = {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  // Source, actor and canonical conflict semantics remain exclusively in the existing ingestion hook.
  const providers = { 'open-meteo': ingestFactory('open-meteo'), openaq: ingestFactory('openaq') };
  let current;
  async function cycle() {
    const result = { status: 'completed', ...outcomes() };
    const started = now();
    const heat = completedWindows(started, 3, settings.backfillWindows);
    const daily = completedWindows(started, 24, settings.backfillWindows);
    const params = { past_days: Math.max(3, settings.backfillWindows + 1), forecast_days: 1 };
    const readings = [];
    function skip(type, city, window, reason) {
      result.skipped += 1;
      logger('weather.reading.skipped', {
        type,
        city,
        windowEnd: new Date(window.end).toISOString(),
        reason,
      });
    }
    const weather = Promise.allSettled([
      Promise.resolve().then(() => openMeteo.weather(params, { signal })),
    ]);
    // OpenAQ requests are intentionally serial across cities. Only fetch CAMS if a city/window needs it.
    const stations = new Map();
    for (const city of CITIES) {
      if (signal.aborted) break;
      try {
        stations.set(
          city,
          await openAq.airQuality(city, daily, {
            signal,
            onIssue: (reason) =>
              logger('weather.provider.notice', { provider: 'openaq', city, reason }),
          }),
        );
      } catch (err) {
        logger('weather.provider.unavailable', {
          provider: 'openaq',
          city,
          reason: reasonCode(err),
        });
      }
    }
    const needAir =
      !signal.aborted && CITIES.some((city) => daily.some((w) => !stations.get(city)?.has(w.end)));
    const air = needAir
      ? Promise.resolve().then(() => openMeteo.air(params, { signal }))
      : Promise.resolve(new Map());
    const [[weatherResult], [airResult]] = await Promise.all([weather, Promise.allSettled([air])]);
    const settled = [weatherResult, airResult];
    const [weatherRows, pmRows] = settled.map((outcome, i) => {
      if (outcome.status === 'fulfilled') return outcome.value;
      logger('weather.provider.unavailable', {
        provider: i === 0 ? 'open-meteo-weather' : 'open-meteo-cams',
        reason: reasonCode(outcome.reason),
      });
      return new Map();
    });
    if (signal.aborted) return { ...result, status: 'stopped' };
    function add(type, city, window, value, provider, missing) {
      if (!Number.isFinite(value)) return skip(type, city, window, missing);
      readings.push({ provider, payload: observation(type, city, value, window) });
    }
    for (const city of CITIES) {
      const w = weatherRows?.get(city);
      const pm = pmRows?.get(city);
      for (const bin of daily) {
        add('rain', city, bin, rainTotal(w, bin), 'open-meteo', 'missing-complete-rain-window');
        const aq = stations.get(city)?.get(bin.end);
        if (Number.isFinite(aq)) {
          add('aqi', city, bin, aq, 'openaq', 'missing-station-aqi');
        } else {
          add('aqi', city, bin, modelAqi(pm, bin), 'open-meteo', 'missing-valid-pm-hours');
        }
      }
      for (const bin of heat) {
        add('heat', city, bin, heatMin(w, bin), 'open-meteo', 'missing-complete-heat-window');
      }
    }
    readings.sort((a, b) => a.payload.timestamp.localeCompare(b.payload.timestamp));
    for (let i = 0; i < readings.length && !signal.aborted; i += LIMIT_PER_BATCH) {
      const batch = readings.slice(i, i + LIMIT_PER_BATCH);
      const writes = await Promise.allSettled(
        batch.map(async ({ provider, payload }) => providers[provider](payload)),
      );
      for (const [j, w] of writes.entries()) {
        if (w.status === 'fulfilled')
          result[w.value?.duplicate === true ? 'duplicate' : 'created'] += 1;
        else {
          const { provider, payload } = batch[j];
          const state = ingestError(w.reason);
          result[state] += 1;
          logger('weather.reading.failed', {
            provider,
            city: payload.city,
            type: payload.type,
            windowEnd: payload.timestamp,
            reason: state,
          });
        }
      }
    }
    return signal.aborted ? { ...result, status: 'stopped' } : result;
  }
  function emit(summary) {
    logger('weather.ingestion.summary', summary);
    return summary;
  }
  return Object.freeze({
    runOnce() {
      if (current || signal.aborted)
        return Promise.resolve(emit({ status: current ? 'overlap' : 'stopped', ...outcomes() }));
      current = Promise.resolve()
        .then(cycle)
        .catch(() => ({ status: 'failed', ...outcomes(), error: 1 }))
        .then(emit)
        .finally(() => {
          current = undefined;
        });
      return current;
    },
    stop() {
      controller.abort();
      return current ?? Promise.resolve();
    },
  });
}

let schedule;
export function startWeatherIngestion(settings = readWeatherConfig()) {
  if (!settings.enabled || !settings.leader || schedule || !databaseReady()) return false;
  const runner = createWeatherRunner(settings);
  const run = () => (databaseReady() ? runner.runOnce() : undefined);
  const task = cron.schedule(settings.expression, run, { timezone: 'Asia/Kolkata' });
  schedule = { runner, task };
  log('weather.ingestion.started');
  if (settings.runOnStart) void run();
  return true;
}
export async function stopWeatherIngestion() {
  const active = schedule;
  schedule = undefined;
  if (active) {
    active.task.destroy();
    await active.runner.stop();
  }
}

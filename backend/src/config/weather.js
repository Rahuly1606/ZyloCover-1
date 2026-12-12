import cron from 'node-cron';
import { z } from 'zod';

const bool = (fallback) =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((s) => s === 'true');
const integer = (lo, hi, fallback) =>
  z.string().regex(/^\d+$/).default(fallback).transform(Number).pipe(z.int().min(lo).max(hi));
const config = z.object({
  WEATHER_INGEST_ENABLED: bool('false'),
  WEATHER_INGEST_CRON: z
    .string()
    .max(100)
    .refine((s) => cron.validate(s))
    .default('10 * * * *'),
  WEATHER_INGEST_RUN_ON_START: bool('true'),
  WEATHER_INGEST_LEADER: bool('true'),
  WEATHER_BACKFILL_WINDOWS: integer(1, 14, '2'),
  WEATHER_HTTP_TIMEOUT_MS: integer(50, 60_000, '10000'),
  OPENAQ_API_KEY: z
    .string()
    .trim()
    .max(300)
    .refine((s) => !/[^\x21-\x7e]/.test(s))
    .default(''),
  OPENAQ_RADIUS_M: integer(1, 25_000, '25000'),
});

export function readWeatherConfig(env = process.env) {
  const result = config.safeParse(env);
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((issue) => issue.path[0]))];
    throw new Error(`Invalid environment fields: ${keys.join(', ')}`);
  }
  const p = result.data;
  return Object.freeze({
    enabled: p.WEATHER_INGEST_ENABLED,
    expression: p.WEATHER_INGEST_CRON,
    runOnStart: p.WEATHER_INGEST_RUN_ON_START,
    leader: p.WEATHER_INGEST_LEADER,
    backfillWindows: p.WEATHER_BACKFILL_WINDOWS,
    timeoutMs: p.WEATHER_HTTP_TIMEOUT_MS,
    openAqKey: p.OPENAQ_API_KEY,
    radiusM: p.OPENAQ_RADIUS_M,
  });
}

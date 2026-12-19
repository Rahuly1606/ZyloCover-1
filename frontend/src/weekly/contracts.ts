import { z } from 'zod';

import { api, apiPage, ApiProblem, type ApiOptions } from '../api';
import { inr } from '../cover/domain';

export const weeklyKey = ['weekly-pricing'] as const;
export const disclaimer =
  'Illustrative pricing for a technology prototype. Not insurance, not a licensed product. No real money is charged or paid.';
export const perils = ['rain', 'heat', 'aqi'] as const;
export const perilNames = { rain: 'Rain', heat: 'Heat', aqi: 'Air pollution' };
export const perilUnits = { rain: 'mm', heat: '°C', aqi: 'PM-only AQI' };
const peril = z.enum(perils);
const city = z.string().min(1);
const text = z.string().min(1);
const nn = z.number().nonnegative();
const integer = z.int().nonnegative();
const iso = z.iso.datetime({ offset: true });
const nullableDate = iso.nullish();
export const tierIds = ['T0', 'T1', 'T2', 'T3'] as const;
const tier = z.object({
  id: z.enum(tierIds),
  threshold: z.number(),
  multiplierBps: integer,
});
export const planSchema = z.object({
  id: text,
  code: text,
  name: text,
  recommended: z.boolean(),
  version: z.int().positive(),
  active: z.boolean(),
  termDays: z.int().positive(),
  autoRenew: z.boolean(),
  firstWaitHours: integer,
  dailyBenefitPaise: integer,
  weeklyLimitPaise: integer,
  annualLimitPaise: integer,
  minWeeklyPaise: integer,
  maxWeeklyPaise: integer,
  perils: z.partialRecord(peril, z.array(tier)),
  exclusions: z.array(z.string()),
  createdAt: nullableDate,
  recordedAt: nullableDate,
});
export const plansSchema = z.array(planSchema);
export const catalogSchema = z.object({
  mode: z.literal('preview'),
  plans: plansSchema,
  occupations: z.array(z.object({ value: text, label: text })),
  terms: z.array(z.union([z.literal(1), z.literal(4), z.literal(12)])),
});
const risk = z.object({
  type: peril,
  seasonFactor: nn,
  expectedLossPaise: nn,
  triggerDaysPerYear: nn,
  avgTierMultiplierBps: nn,
  source: text,
  years: nn.nullish(),
  calibratedAt: nullableDate,
  validDays: integer.nullish(),
});
const schedule = z.object({
  type: peril,
  tier: text,
  threshold: z.number(),
  upperExclusive: z.number().nullish(),
  multiplierBps: nn,
  amountPaise: integer,
});
export const quoteSchema = z.object({
  mode: z.literal('preview'),
  plan: planSchema,
  suggestion: z
    .object({ planId: text, planName: text, finalWeeklyPaise: integer })
    .nullable(),
  quote: z.object({
    effectiveDailyPaise: integer,
    finalWeeklyPaise: integer,
    annualAverageWeeklyPaise: nn,
    expectedWeeklyLossPaise: nn,
    technicalWeeklyPaise: nn,
    occupationFactorBps: nn,
    listWeeklyPaise: nn,
    clampApplied: z.enum(['min', 'max']).nullable(),
    needsCalibration: z.boolean().optional(),
    underpriced: z.boolean(),
    replayLossRatio: nn.nullable().optional(),
    expectedLossRatio: nn.nullable(),
    targetLossRatioBps: nn.optional(),
    affordabilityThresholdBps: nn.optional(),
    noClaimDiscountBps: nn,
    prepayDiscountBps: nn,
    premiumShareOfWeeklyEarnings: nn.nullable(),
    affordabilityWarning: z.boolean(),
    incomeReplacementRatio: nn.nullable(),
    benefitToPremiumRatio: nn.nullable(),
    weeklyLimitPaise: integer,
    annualLimitPaise: integer,
    schedule: z.array(schedule),
    perils: z.array(risk),
    month: z.int().min(1).max(12),
    termWeeks: z.int().positive(),
  }),
});
const historyCoverage = z.object({
  expectedDays: integer,
  validDays: z.partialRecord(peril, integer),
});
const monthly = z.object({
  month: text,
  paidPaise: integer,
  premiumPaise: integer,
});
export const backtestSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false), reason: text }),
  z.object({
    available: z.literal(true),
    partial: z.boolean(),
    from: text,
    to: text,
    label: text,
    totalPaidPaise: integer,
    totalPremiumPaise: integer,
    netPaise: z.int(),
    months: z.array(monthly).min(1),
    coverage: historyCoverage.optional(),
  }),
]);
export const watchSchema = z.object({
  areaPage: z.int().positive().optional(),
  areaPages: z.int().positive().optional(),
  rows: z.array(
    z.object({
      planId: text,
      planName: text,
      city,
      weeklyPremiumPaise: integer,
      expectedWeeklyLossPaise: nn,
      expectedLossRatio: nn.nullable(),
      underpriced: z.boolean(),
      replayLossRatio: nn.nullable().optional(),
      assumptionPerils: z.array(peril),
      riskSources: z.partialRecord(peril, text),
    }),
  ),
  calibration: z.array(
    z.object({
      city,
      calibratedAt: nullableDate,
      years: nn.nullish(),
      source: text,
      validDays: z
        .union([integer, z.partialRecord(peril, integer.nullable())])
        .nullish(),
    }),
  ),
});
export type Peril = z.infer<typeof peril>;
export type Plan = z.infer<typeof planSchema>;
export type Tier = z.infer<typeof tier>;
export type Catalog = z.infer<typeof catalogSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type Backtest = Extract<
  z.infer<typeof backtestSchema>,
  { available: true }
>;
export type Watch = z.infer<typeof watchSchema>;
export type PlanWrite = Omit<
  Plan,
  'id' | 'version' | 'active' | 'createdAt' | 'recordedAt'
>;
export interface Scenario {
  planId: string;
  city: string;
  occupation: string;
  termWeeks: number;
  claimFreeWeeks?: number;
  declaredDailyEarningsPaise?: number;
  declaredWeeklyEarningsPaise?: number;
}

export async function weeklyApi<T>(
  schema: z.ZodType<T>,
  url: string,
  opts?: ApiOptions,
): Promise<T> {
  const parsed = schema.safeParse(await api<unknown>(url, opts));
  if (!parsed.success)
    throw new ApiProblem(
      0,
      'UNREADABLE_WEEKLY_RESPONSE',
      'The service returned unreadable weekly pricing data. Try again.',
    );
  return parsed.data;
}
const ratioFormat = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 2,
});
export async function weeklyPage<T>(
  schema: z.ZodType<T>,
  url: string,
  opts?: ApiOptions,
) {
  const { data, meta } = await apiPage<unknown>(url, opts);
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new ApiProblem(
      0,
      'UNREADABLE_WEEKLY_RESPONSE',
      'The service returned unreadable weekly pricing data. Try again.',
    );
  return { data: parsed.data, meta };
}
const percentFormat = new Intl.NumberFormat('en-IN', {
  style: 'percent',
  maximumFractionDigits: 2,
});
export const displayNumber = (value: number) => ratioFormat.format(value);
export const asInr = (paise: number) => inr(Math.round(paise));
export const percent = (ratio: number | null) =>
  ratio === null ? 'Not available' : percentFormat.format(ratio);
export const multiplier = (bps: number) => `${displayNumber(bps / 10_000)}×`;
export const ratio = (n: number | null) =>
  n === null ? 'Not available' : `${displayNumber(n)}×`;
export function sourceName(source: string) {
  if (source === 'assumption') return 'Assumed (not calibrated)';
  if (source.includes('cams')) return 'Open-Meteo / CAMS model archive';
  if (source.includes('openaq')) return 'OpenAQ station archive';
  if (source.includes('open-meteo')) return 'Open-Meteo historical model';
  return source.replaceAll('-', ' ');
}

/** Convert user-entered decimal notation without floating-point money arithmetic. */
export function hundredths(text: string, label: string, optional = false) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (optional && !text.trim()) return undefined;
  if (!match) throw new Error(`Enter ${label} with up to two decimal places.`);
  const value =
    Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(value))
    throw new Error(`Enter a smaller value for ${label}.`);
  return value;
}

import { z } from 'zod';
import { CITIES } from '../domain/cities.js';
import { objectId } from './accounts.js';

export const PLAN_CODES = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
export const TIER_IDS = ['T0', 'T1', 'T2', 'T3'];
export const PERILS = ['rain', 'heat', 'aqi'];
export const TERM_WEEKS = [1, 4, 12];
export const OCCUPATION_NAMES = Object.freeze({
  two_wheeler_delivery: 'Two-wheeler delivery',
  cycle_courier: 'Cycle courier',
  four_wheeler_cab: 'Four-wheeler / cab',
});
export const WATCH_OCCUPATION = 'two_wheeler_delivery';
export const MONEY_LIMIT = 1_000_000_000;
const amount = z.int().min(1).max(MONEY_LIMIT);
const rupees = amount.multipleOf(100);
const limits = {
  rain: { min: 0, max: 3000 },
  heat: { min: -60, max: 65 },
  aqi: { min: 0, max: 500 },
};
function tierBands(peril) {
  const { min, max } = limits[peril];
  const threshold = (peril === 'aqi' ? z.int() : z.number()).min(min).max(max);
  return z
    .array(
      z.strictObject({
        id: z.enum(TIER_IDS),
        threshold,
        multiplierBps: z.int().min(1).max(10_000),
      }),
    )
    .min(1)
    .max(peril === 'aqi' ? 2 : 4)
    .superRefine((bands, ctx) => {
      const first = TIER_IDS.indexOf(bands[0]?.id);
      if (![0, 1].includes(first) || (peril === 'aqi' && first !== 1)) {
        ctx.addIssue({
          code: 'custom',
          path: [0, 'id'],
          message: 'Tiers must begin at T0 or T1. AQI begins at T1.',
        });
      }
      for (let i = 1; i < bands.length; i += 1) {
        if (
          TIER_IDS.indexOf(bands[i].id) !== first + i ||
          bands[i].threshold <= bands[i - 1].threshold ||
          bands[i].multiplierBps < bands[i - 1].multiplierBps
        )
          ctx.addIssue({
            code: 'custom',
            path: [i],
            message: 'Use contiguous tiers, increasing thresholds and nondecreasing multipliers.',
          });
      }
    });
}
export const previewPlanFields = z.strictObject({
  code: PLAN_CODES,
  name: z.string().trim().min(1).max(80),
  recommended: z.boolean(),
  termDays: z.literal(7),
  autoRenew: z.literal(true),
  firstWaitHours: z.int().min(0).max(167),
  dailyBenefitPaise: amount,
  weeklyLimitPaise: amount,
  annualLimitPaise: amount,
  minWeeklyPaise: rupees,
  maxWeeklyPaise: rupees,
  perils: z.strictObject(
    Object.fromEntries(PERILS.map((peril) => [peril, tierBands(peril).optional()])),
  ),
  exclusions: z.array(z.string().trim().min(1).max(160)).max(12),
});
export const planWrite = previewPlanFields.superRefine((plan, ctx) => {
  const issue = (field, message) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (!PERILS.some((peril) => plan.perils[peril])) issue('perils', 'Cover at least one peril.');
  if (plan.minWeeklyPaise > plan.maxWeeklyPaise)
    issue('maxWeeklyPaise', 'The price floor exceeds the ceiling.');
  if (plan.weeklyLimitPaise > plan.annualLimitPaise)
    issue('annualLimitPaise', 'The weekly cap exceeds the annual limit.');
});
export const planEdit = planWrite.safeExtend({ version: z.int().min(1).max(1_000_000_000) });
export const quoteInput = z.strictObject({
  planId: objectId,
  city: z.enum(CITIES),
  occupation: z.enum(Object.keys(OCCUPATION_NAMES)),
  termWeeks: z.union(TERM_WEEKS.map((weeks) => z.literal(weeks))),
  claimFreeWeeks: z.int().min(0).max(520).optional(),
  declaredDailyEarningsPaise: amount.nullish(),
  declaredWeeklyEarningsPaise: amount.nullish(),
});
export const catalogList = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

import { z } from 'zod';
import { CITIES, OCCUPATIONS } from '../models/User.js';

export const TYPES = Object.freeze(['rain', 'heat', 'aqi']);
export const STATUSES = Object.freeze(['DRAFT', 'ACTIVE', 'EXPIRED', 'CANCELLED']);
// Storage/precision safeguards, NOT benefit amounts or eligibility thresholds.
export const money = z.int().min(1).max(1_000_000_000);
const percent = z.int().min(1).max(1000);
const factors = (keys) => z.strictObject(Object.fromEntries(keys.map((key) => [key, percent])));
const unique = (items) => new Set(items).size === items.length;
function rule(min, max) {
  const measurement = z.number().min(min).max(max);
  return z
    .strictObject({
      threshold: measurement,
      durationHours: z.int().min(1).max(24),
      severe: measurement,
      extreme: measurement,
    })
    .refine((r) => r.threshold < r.severe && r.severe < r.extreme, 'Severity bands must increase');
}
export const termsInput = z
  .strictObject({
    basePremiumPaise: money,
    dailyBenefitPaise: money,
    perEventLimitPaise: money,
    annualLimitPaise: money,
    waitingHours: z.int().min(0),
    termDays: z.int().min(1).max(365),
    tierPercent: percent,
    occupationPercent: factors(OCCUPATIONS),
    cityPercent: z.strictObject(
      Object.fromEntries(
        CITIES.map((city) => [city, city === 'Chennai' ? percent.optional() : percent]),
      ),
    ),
    coveredTypes: z.array(z.enum(TYPES)).min(1).max(3).refine(unique),
    rules: z.strictObject({ rain: rule(0, 3000), heat: rule(-60, 65), aqi: rule(0, 500) }),
    severityPercent: factors(['moderate', 'severe', 'extreme']),
    excludedOccupations: z.array(z.enum(OCCUPATIONS)).max(3).refine(unique),
  })
  .superRefine((t, c) => {
    // Rainfall is a sum over one fixed measuring window. A 6-hour sum is not
    // comparable to a 24-hour threshold; temperature and AQI can use other durations.
    if (t.rules.rain.durationHours !== 24)
      c.addIssue({
        code: 'custom',
        path: ['rules', 'rain', 'durationHours'],
        message: 'Rainfall observations use 24-hour totals.',
      });
    if (t.waitingHours >= 24 * t.termDays)
      c.addIssue({
        code: 'custom',
        path: ['waitingHours'],
        message: 'Waiting period must end before the term',
      });
    if (t.perEventLimitPaise > t.annualLimitPaise)
      c.addIssue({
        code: 'custom',
        path: ['perEventLimitPaise'],
        message: 'Cannot exceed annual limit',
      });
    const m = t.severityPercent;
    if (m.moderate > m.severe || m.severe > m.extreme)
      c.addIssue({
        code: 'custom',
        path: ['severityPercent'],
        message: 'Multipliers must not decrease',
      });
  });
export function premiumBreakdown(t, { occupation, city }) {
  const occupationPercent = t.occupationPercent[occupation],
    cityPercent = t.cityPercent[city];
  // All four inputs are integers. Keep the three percent factors exact until
  // the last step, then round half up to one paise (never floor a rupee).
  const numerator = [t.basePremiumPaise, occupationPercent, cityPercent, t.tierPercent].reduce(
    (n, v) => n * BigInt(v),
    1n,
  );
  const premiumPaise = Number((numerator + 500_000n) / 1_000_000n);
  return {
    basePremiumPaise: t.basePremiumPaise,
    occupationPercent,
    cityPercent,
    tierPercent: t.tierPercent,
    premiumPaise,
  };
}

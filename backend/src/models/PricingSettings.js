import mongoose from 'mongoose';
import { z } from 'zod';
import { CITIES } from '../domain/cities.js';
import { ApiError } from '../utils/api.js';
import { OCCUPATION_NAMES, PERILS, TERM_WEEKS } from '../validation/pricing.js';

export const WEEKLY_PRICING_KEY = 'weekly-demo-v1';
const keys = Object.keys(OCCUPATION_NAMES);
const bps = z.int().min(0).max(9999);
const risk = z.strictObject({
  triggerDaysPerYear: z.number().min(0).max(366),
  avgTierMultiplierBps: z.int().min(0).max(10_000),
  monthlyShares: z
    .array(z.number().min(0).max(1))
    .length(12)
    .refine((shares) => Math.abs(shares.reduce((a, b) => a + b, 0) - 1) < 1e-8),
  source: z.literal('assumption'),
});
const fields = {
  key: z.literal(WEEKLY_PRICING_KEY),
  weeksPerYear: z.int().min(1).max(53),
  targetLossRatioBps: z.int().min(1).max(10_000),
  occupationFactorBps: z.strictObject(
    Object.fromEntries(keys.map((key) => [key, z.int().min(1).max(100_000)])),
  ),
  seasonMin: z.number().min(0).max(1),
  seasonMax: z.number().min(1).max(12),
  seasonPriorDays: z.number().min(0).max(366),
  claimFreeBlockWeeks: z.int().min(1).max(52),
  noClaimStepBps: bps,
  noClaimCapBps: bps,
  prepayDiscountBps: z.strictObject(Object.fromEntries(TERM_WEEKS.map((term) => [term, bps]))),
  incomeCapBps: z.int().min(1).max(10_000),
  affordabilityBps: z.int().min(1).max(10_000),
  calibration: z.strictObject({
    years: z.int().min(5).max(10),
    minCoverage: z.number().min(0.5).max(1),
    archiveLagDays: z.int().min(0).max(30),
    averageYearDays: z.number().min(365).max(366),
  }),
  fallback: z.strictObject(
    Object.fromEntries(
      CITIES.map((city) => [
        city,
        z.strictObject(Object.fromEntries(PERILS.map((peril) => [peril, risk]))),
      ]),
    ),
  ),
};
export const weeklyPricingSettingsSchema = z.strictObject(fields);
const { Schema } = mongoose;
const options = { _id: false, strict: 'throw', minimize: false };
const sub = (shape) => new Schema(shape, options);
const required = (type, extra) => ({ type, required: true, ...extra });
const numbers = (names) => Object.fromEntries(names.map((name) => [name, required(Number)]));
const fallbackPeril = sub({
  ...numbers(['triggerDaysPerYear', 'avgTierMultiplierBps']),
  monthlyShares: required([Number], { default: undefined }),
  source: required(String, { enum: ['assumption'] }),
});
const fallbackCity = sub(
  Object.fromEntries(PERILS.map((peril) => [peril, required(fallbackPeril)])),
);
const scalars = [
  'weeksPerYear',
  'targetLossRatioBps',
  'seasonMin',
  'seasonMax',
  'seasonPriorDays',
  'claimFreeBlockWeeks',
  'noClaimStepBps',
  'noClaimCapBps',
  'incomeCapBps',
  'affordabilityBps',
];
const schema = new Schema(
  {
    key: required(String, { immutable: true, enum: [WEEKLY_PRICING_KEY] }),
    ...numbers(scalars),
    occupationFactorBps: required(sub(numbers(keys))),
    prepayDiscountBps: required(sub(numbers(TERM_WEEKS))),
    calibration: required(
      sub(numbers(['years', 'minCoverage', 'archiveLagDays', 'averageYearDays'])),
    ),
    fallback: required(
      sub(Object.fromEntries(CITIES.map((city) => [city, required(fallbackCity)]))),
    ),
  },
  { strict: 'throw', versionKey: false, timestamps: true, minimize: false },
);
schema.index({ key: 1 }, { unique: true });
const pick = (object) => Object.fromEntries(Object.keys(fields).map((key) => [key, object[key]]));
schema.pre('validate', function () {
  if (!weeklyPricingSettingsSchema.safeParse(pick(this.toObject())).success)
    this.invalidate('key', 'Invalid stored weekly pricing settings.');
});
export const PricingSettings =
  mongoose.models.PricingSettings ?? mongoose.model('PricingSettings', schema);

export async function loadWeeklyPricingSettings({ allowMissing = false } = {}) {
  const record = await PricingSettings.findOne({ key: WEEKLY_PRICING_KEY }).lean();
  if (!record && allowMissing) return null;
  const settings = record ? weeklyPricingSettingsSchema.safeParse(pick(record)) : null;
  if (!settings?.success)
    throw new ApiError(
      503,
      'PRICING_SETTINGS_UNAVAILABLE',
      'Weekly preview pricing settings are unavailable.',
    );
  return settings.data;
}

import mongoose from 'mongoose';
import { termsInput } from '../domain/planTerms.js';
import { CITIES } from '../domain/cities.js';
const { Schema } = mongoose;
const sub = { _id: false, strict: 'throw', minimize: false };
const requiredNumber = { type: Number, required: true };
const numbers = (keys) => Object.fromEntries(keys.map((k) => [k, { ...requiredNumber }]));
const factors = (keys) => ({ type: new Schema(numbers(keys), sub), required: true });
const rule = factors(['threshold', 'durationHours', 'severe', 'extreme']);
const rules = new Schema({ rain: rule, heat: rule, aqi: rule }, sub);
export const termsSchema = new Schema(
  {
    ...numbers([
      'basePremiumPaise',
      'dailyBenefitPaise',
      'perEventLimitPaise',
      'annualLimitPaise',
      'waitingHours',
      'termDays',
      'tierPercent',
    ]),
    occupationPercent: factors(['delivery', 'courier', 'other']),
    cityPercent: {
      type: new Schema(
        { ...numbers(CITIES.filter((city) => city !== 'Chennai')), Chennai: Number },
        sub,
      ),
      required: true,
    },
    coveredTypes: { type: [String], required: true, default: undefined },
    rules: { type: rules, required: true },
    severityPercent: factors(['moderate', 'severe', 'extreme']),
    excludedOccupations: { type: [String], required: true, default: undefined },
  },
  sub,
);
export const validatedTerms = {
  type: termsSchema,
  required: true,
  validate: {
    validator: (v) => termsInput.safeParse(v?.toObject ? v.toObject() : v).success,
    message: 'Invalid illustrative plan terms',
  },
};
const planFields = {
  name: { type: String, trim: true, minlength: 1, maxlength: 80, required: true },
  version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  active: { type: Boolean, required: true },
  terms: validatedTerms,
};
const schema = new Schema(
  { ...planFields, seedKey: { type: String, immutable: true } },
  { timestamps: true, versionKey: false, strict: 'throw', minimize: false },
);
schema.index({ active: 1, 'terms.basePremiumPaise': 1, _id: 1 });
schema.index({ active: 1, name: 1, _id: 1 });
const revisions = new Schema(
  { planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true }, ...planFields },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    strict: 'throw',
    minimize: false,
  },
);
revisions.index({ planId: 1, version: -1 }, { unique: true });
export const Plan = mongoose.models.Plan ?? mongoose.model('Plan', schema);
export const PlanRevision =
  mongoose.models.PlanRevision ?? mongoose.model('PlanRevision', revisions);
export function planDTO(p) {
  return { id: String(p._id), name: p.name, version: p.version, active: p.active, terms: p.terms };
}

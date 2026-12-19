import { isWorkArea } from '../domain/cities.js';
import mongoose from 'mongoose';
import { STATUSES, termsInput } from '../domain/planTerms.js';
import { OCCUPATIONS } from './User.js';
import { weeklyTerms } from '../domain/weekly.js';
const { Schema } = mongoose;
const sub = { _id: false, strict: 'throw', minimize: false };
const snapshot = new Schema(
  {
    name: { type: String, required: true },
    version: { type: Number, required: true, min: 1 },
    terms: {
      type: Schema.Types.Mixed,
      required: true,
      validate: (v) => (v?.weekly ? weeklyTerms : termsInput).safeParse(v).success,
    },
  },
  sub,
);
const premium = new Schema(
  Object.fromEntries(
    ['basePremiumPaise', 'occupationPercent', 'cityPercent', 'tierPercent', 'premiumPaise'].map(
      (key) => [key, { type: Number, required: true, min: 0, validate: Number.isSafeInteger }],
    ),
  ),
  sub,
);
const balance = () => ({
  type: Number,
  required: true,
  default: 0,
  min: 0,
  validate: Number.isSafeInteger,
});
const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true, immutable: true },
    status: { type: String, enum: STATUSES, required: true, default: 'DRAFT' },
    coverageCity: { type: String, validate: isWorkArea, required: true, immutable: true },
    occupation: { type: String, enum: OCCUPATIONS, required: true, immutable: true },
    renewWeekly: Boolean,
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    snapshot: { type: snapshot, required: true, immutable: true },
    premium: { type: premium, required: true, immutable: true },
    paidPaise: balance(),
    reservedPaise: balance(),
  },
  { timestamps: true, strict: 'throw', versionKey: false, minimize: false },
);
schema.pre('validate', function () {
  if (this.status !== 'DRAFT' && (!this.startsAt || !this.endsAt || this.startsAt >= this.endsAt))
    this.invalidate('endsAt', 'A valid coverage interval is required');
  if (this.status === 'CANCELLED' && !this.cancelledAt)
    this.invalidate('cancelledAt', 'Cancellation time required');
});
// Enforces the non-stacking rule even when two concurrent transactions both
// see no active policy yet. Historical records remain freely queryable.
schema.index(
  { ownerId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'ACTIVE' },
    name: 'one_active_policy_per_worker',
  },
);
schema.index({ ownerId: 1, createdAt: -1, _id: -1 });
// Event sweeps scan policies recorded by a fixed cutoff, in stable batches.
schema.index({ createdAt: 1, _id: 1 });
schema.index({ coverageCity: 1, status: 1, startsAt: 1, endsAt: 1 });
export const Policy = mongoose.models.Policy ?? mongoose.model('Policy', schema);
export function policyDTO(p) {
  return {
    id: String(p._id),
    ownerId: String(p.ownerId),
    planId: String(p.planId),
    status: p.status,
    coverageCity: p.coverageCity,
    occupation: p.occupation,
    renewWeekly: p.renewWeekly,
    startsAt: p.startsAt,
    endsAt: p.endsAt,
    cancelledAt: p.cancelledAt,
    snapshot: p.snapshot,
    premium: p.premium,
    paidPaise: p.paidPaise,
    reservedPaise: p.reservedPaise,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

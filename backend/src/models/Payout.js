import mongoose from 'mongoose';
import { PAYOUT_STATES } from '../domain/payout.js';
const { Schema } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true, immutable: true });
const int = (required = true) => ({
  type: Number,
  required,
  min: 0,
  validate: Number.isSafeInteger,
});
const calc = new Schema(
  {
    ...Object.fromEntries(
      [
        'dailyBenefitPaise',
        'coveredDays',
        'uncappedPaise',
        'perEventLimitPaise',
        'perEventRemainingPaise',
        'annualLimitPaise',
        'paidThisPolicyYearPaise',
        'reservedThisPolicyYearPaise',
        'annualRemainingPaise',
        'amountPaise',
      ].map((k) => [k, int()]),
    ),
    severityPercent: { type: Number, required: true, min: 0, max: 1000 },
    dailyRemainingPaise: int(false),
    weeklyRemainingPaise: int(false),
    multiplierBps: int(false),
    tier: String,
    severity: { type: String, enum: ['moderate', 'severe', 'extreme'], required: true },
  },
  { _id: false, strict: 'throw' },
);
const schema = new Schema(
  {
    idempotencyKey: {
      type: String,
      required: true,
      immutable: true,
      match: /^[0-9a-f]{64}$/,
      unique: true,
    },
    weeklyDay: String,
    weeklyAt: Date,
    weeklyPeril: String,
    ownerId: ref('User'),
    policyId: ref('Policy'),
    eventId: ref('Event'),
    evaluationId: ref('Evaluation'),
    source: { type: String, enum: ['simulated', 'live'], required: true, immutable: true },
    simulated: {
      type: Boolean,
      required: true,
      immutable: true,
      validate: (v) => v === true,
    },
    status: { type: String, enum: PAYOUT_STATES, required: true },
    amountPaise: int(),
    calculation: { type: calc, default: null },
    reason: { type: String, required: true, maxlength: 1600 },
    reasonCode: { type: String, required: true, maxlength: 80 },
    attempts: { ...int(), default: 0 },
    cycleAttempts: { ...int(), default: 0 },
    nextRetryAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index(
  { ownerId: 1, weeklyDay: 1, weeklyPeril: 1 },
  { unique: true, partialFilterExpression: { weeklyDay: { $exists: true } } },
);
schema.index(
  { ownerId: 1, weeklyAt: 1 },
  { partialFilterExpression: { weeklyAt: { $exists: true } } },
);
schema.index({ policyId: 1, eventId: 1 }, { unique: true });
schema.index({ ownerId: 1, createdAt: -1, _id: -1 });
schema.index({ eventId: 1, status: 1 });
schema.index({ status: 1, nextRetryAt: 1, _id: 1 });
schema.index({ createdAt: -1, _id: -1 });
export const Payout = mongoose.models.Payout ?? mongoose.model('Payout', schema);

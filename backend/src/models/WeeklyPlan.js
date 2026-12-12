import mongoose from 'mongoose';
import { PERILS, TIER_IDS, planWrite, previewPlanFields } from '../validation/pricing.js';

const { Schema } = mongoose;
const nested = { _id: false, strict: 'throw' };
const required = (type, extra = {}) => ({ type, required: true, ...extra });
const tier = new Schema(
  {
    id: required(String, { enum: TIER_IDS }),
    threshold: required(Number),
    multiplierBps: required(Number),
  },
  nested,
);
const perils = new Schema(
  Object.fromEntries(PERILS.map((peril) => [peril, { type: [tier], default: undefined }])),
  nested,
);
const terms = {
  code: required(String, { immutable: true }),
  name: required(String),
  recommended: required(Boolean),
  termDays: required(Number),
  autoRenew: required(Boolean),
  firstWaitHours: required(Number),
  dailyBenefitPaise: required(Number),
  weeklyLimitPaise: required(Number),
  annualLimitPaise: required(Number),
  minWeeklyPaise: required(Number),
  maxWeeklyPaise: required(Number),
  perils: required(perils),
  exclusions: required([String], { default: undefined }),
};
const keys = Object.keys(previewPlanFields.shape);
export function pickWeeklyTerms(doc) {
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return Object.fromEntries(keys.map((key) => [key, p[key]]));
}
function validateTerms(schema) {
  schema.pre('validate', function () {
    if (!planWrite.safeParse(pickWeeklyTerms(this)).success)
      this.invalidate('perils', 'Invalid weekly preview plan terms.');
  });
}

const status = {
  version: required(Number, { min: 1, validate: Number.isSafeInteger }),
  active: required(Boolean),
};
const options = { strict: 'throw', versionKey: false, minimize: false };
const schema = new Schema({ ...terms, ...status }, { ...options, timestamps: true });
schema.index({ code: 1 }, { unique: true });
schema.index({ active: 1, code: 1 });
validateTerms(schema);
export const WeeklyPlan = mongoose.models.WeeklyPlan ?? mongoose.model('WeeklyPlan', schema);

const immutableTerms = Object.fromEntries(
  Object.entries({ ...terms, ...status }).map(([key, field]) => [
    key,
    { ...field, immutable: true },
  ]),
);
const revisions = new Schema(
  {
    planId: required(Schema.Types.ObjectId, { ref: 'WeeklyPlan', immutable: true }),
    ...immutableTerms,
  },
  { ...options, timestamps: { createdAt: true, updatedAt: false } },
);
validateTerms(revisions);
// The only application write path is an append in the same transaction as the
// catalog change; prevent future ODM callers from editing a saved snapshot.
revisions.pre('save', function () {
  if (!this.isNew) throw new Error('Weekly plan revisions are append-only.');
});
revisions.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'replaceOne',
    'findOneAndReplace',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ],
  function () {
    throw new Error('Weekly plan revisions are append-only.');
  },
);
revisions.index({ planId: 1, version: -1 }, { unique: true });
export const WeeklyPlanRevision =
  mongoose.models.WeeklyPlanRevision ?? mongoose.model('WeeklyPlanRevision', revisions);

export function weeklyPlanDTO(p) {
  return { id: String(p._id), ...pickWeeklyTerms(p), version: p.version, active: p.active };
}

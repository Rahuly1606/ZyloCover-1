import { isWorkArea } from '../domain/cities.js';
import mongoose from 'mongoose';
import { OUTCOMES } from '../domain/eligibility.js';
import { TYPES } from '../domain/planTerms.js';
import { SOURCES } from '../validation/events.js';
const { Schema } = mongoose;
const f = (type, extra = {}) => ({ type, required: true, immutable: true, ...extra });
const rule = new Schema(
  {
    code: f(String),
    label: f(String),
    passed: { type: Boolean, default: null },
    reason: f(String),
  },
  { _id: false, strict: 'throw' },
);
// Immutable as-of decision, never a mutable settlement/transfer state. Link a
// payout/manual case back to this id instead of rewriting the original result.
const schema = new Schema(
  {
    eventId: f(Schema.Types.ObjectId, { ref: 'Event' }),
    policyId: f(Schema.Types.ObjectId, { ref: 'Policy' }),
    ownerId: f(Schema.Types.ObjectId, { ref: 'User' }),
    policyName: f(String),
    planVersion: f(Number),
    ruleVersion: f(String),
    source: f(String, { enum: SOURCES }),
    eventType: f(String, { enum: TYPES }),
    city: f(String, { validate: isWorkArea }),
    windowEnd: f(Date),
    outcome: f(String, { enum: OUTCOMES }),
    ruleResults: f([rule], { validate: (xs) => xs.length === 7 }),
    reviewReasons: { type: [String], default: () => [], immutable: true },
    severity: {
      type: String,
      enum: ['moderate', 'severe', 'extreme', null],
      default: null,
      immutable: true,
    },
    coveredDays: f(Number, { min: 0, validate: Number.isSafeInteger }),
    annualRemainingPaise: { type: Number, default: null, immutable: true },
    perEventRemainingPaise: { type: Number, default: null, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', versionKey: false },
);
schema.index({ policyId: 1, eventId: 1 }, { unique: true, name: 'one_original_decision_per_pair' });
schema.index({ ownerId: 1, windowEnd: -1, _id: -1 });
schema.index({ eventId: 1, outcome: 1, _id: 1 });
schema.index({ eventId: 1, windowEnd: -1, _id: -1 });
export const Evaluation = mongoose.models.Evaluation ?? mongoose.model('Evaluation', schema);
export function evaluationDTO(e) {
  return {
    id: String(e._id),
    eventId: String(e.eventId),
    policyId: String(e.policyId),
    ownerId: String(e.ownerId),
    policyName: e.policyName,
    planVersion: e.planVersion,
    ruleVersion: e.ruleVersion,
    source: e.source,
    eventType: e.eventType,
    city: e.city,
    windowEnd: e.windowEnd,
    outcome: e.outcome,
    ruleResults: e.ruleResults.map(({ code, label, passed, reason }) => ({
      code,
      label,
      passed,
      reason,
    })),
    reviewReasons: e.reviewReasons,
    severity: e.severity,
    coveredDays: e.coveredDays,
    annualRemainingPaise: e.annualRemainingPaise,
    perEventRemainingPaise: e.perEventRemainingPaise,
    createdAt: e.createdAt,
  };
}

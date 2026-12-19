import { isWorkArea } from '../domain/cities.js';
import mongoose from 'mongoose';
import { TYPES } from '../domain/planTerms.js';
import { AGGREGATIONS, EVENT_STATES, SOURCES, UNITS } from '../validation/events.js';

const { Schema } = mongoose;
const options = { _id: false, strict: 'throw' };
const step = new Schema(
  {
    stage: { type: String, required: true, maxlength: 100 },
    message: { type: String, required: true, maxlength: 400 },
    at: { type: Date, required: true },
  },
  options,
);
const reason = new Schema(
  {
    field: { type: String, required: true },
    code: { type: String, required: true },
    message: { type: String, required: true },
  },
  options,
);
const field = (type, extra = {}) => ({ type, required: true, immutable: true, ...extra });
const schema = new Schema(
  {
    type: field(String, { enum: TYPES }),
    city: field(String, { validate: isWorkArea }),
    value: field(Number, { validate: Number.isFinite }),
    unit: field(String, { enum: UNITS }),
    durationHours: field(Number, { min: 1, max: 168, validate: Number.isSafeInteger }),
    aggregation: field(String, { enum: AGGREGATIONS }),
    windowStart: field(Date),
    windowEnd: field(Date),
    source: field(String, { enum: SOURCES }),
    providerId: { type: String, default: null, immutable: true, maxlength: 64 },
    // A rejected attempt must never squat on the key of a corrected reading.
    canonical: field(Boolean),
    rejectionFingerprint: { type: String, immutable: true },
    rejectionReasons: { type: [reason], required: true, default: () => [] },
    status: { type: String, required: true, enum: EVENT_STATES },
    verifiedAt: { type: Date, default: null },
    trace: { type: [step], required: true, default: () => [] },
    // Bounded, restartable scan progress. Individual decisions live separately.
    eligibilityProgress: {
      batch: { type: Number, default: 0 },
      lastCreatedAt: { type: Date, default: null },
      lastId: { type: Schema.Types.ObjectId, default: null },
      candidateCount: { type: Number, default: 0 },
      ELIGIBLE: { type: Number, default: 0 },
      INELIGIBLE: { type: Number, default: 0 },
      NEEDS_REVIEW: { type: Number, default: 0 },
      completedAt: { type: Date, default: null },
    },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index(
  { type: 1, city: 1, windowStart: 1, source: 1 },
  { unique: true, partialFilterExpression: { canonical: true }, name: 'verified_observation_key' },
);
schema.index(
  { rejectionFingerprint: 1 },
  {
    unique: true,
    partialFilterExpression: { rejectionFingerprint: { $type: 'string' } },
    name: 'rejected_observation_attempt',
  },
);
schema.index({ city: 1, windowEnd: -1, _id: -1 });
schema.index({ windowEnd: -1, _id: -1 });
schema.index({ status: 1, windowEnd: -1, _id: -1 });
export const Event = mongoose.models.Event ?? mongoose.model('Event', schema);
export function eventDTO(event, { worker = false } = {}) {
  // Whitelist response fields. Future policy-specific traces are operator-only.
  return {
    id: String(event._id),
    type: event.type,
    city: event.city,
    value: event.value,
    unit: event.unit,
    durationHours: event.durationHours,
    aggregation: event.aggregation,
    timestamp: event.windowEnd,
    windowStart: event.windowStart,
    windowEnd: event.windowEnd,
    source: event.source,
    providerId: event.providerId ?? null,
    status: event.status,
    verifiedAt: event.verifiedAt ?? null,
    trace: (worker
      ? event.trace.filter((t) => ['RECEIVED', 'VALIDATED', 'VERIFIED'].includes(t.stage))
      : event.trace
    ).map((t) => ({ stage: t.stage, message: t.message, at: t.at })),
    ...(worker
      ? {}
      : {
          rejectionReasons: event.rejectionReasons.map((r) => ({
            field: r.field,
            code: r.code,
            message: r.message,
          })),
        }),
  };
}

import mongoose from 'mongoose';
const { Schema } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true, immutable: true });
const schema = new Schema(
  {
    dedupeKey: { type: String, required: true, immutable: true, unique: true, maxlength: 150 },
    ownerId: ref('User'),
    policyId: ref('Policy'),
    eventId: ref('Event'),
    evaluationId: ref('Evaluation'),
    payoutId: { type: Schema.Types.ObjectId, ref: 'Payout', default: null, immutable: true },
    title: { type: String, required: true, immutable: true, maxlength: 140 },
    message: { type: String, required: true, immutable: true, maxlength: 2200 },
    source: { type: String, enum: ['live', 'simulated'], immutable: true, required: true },
    kind: {
      type: String,
      enum: ['NOT_PAID', 'PAID', 'REVIEW', 'FAILED'],
      required: true,
      immutable: true,
    },
    readAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index({ ownerId: 1, createdAt: -1, _id: -1 });
schema.index({ ownerId: 1, readAt: 1, createdAt: -1, _id: -1 });
schema.index({ eventId: 1 });
export const Notification = mongoose.models.Notification ?? mongoose.model('Notification', schema);

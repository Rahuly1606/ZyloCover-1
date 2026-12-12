import mongoose from 'mongoose';
const { Schema } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true, immutable: true });
const schema = new Schema(
  {
    payoutId: { ...ref('Payout'), unique: true },
    ownerId: ref('User'),
    policyId: ref('Policy'),
    eventId: ref('Event'),
    evaluationId: ref('Evaluation'),
    amountPaise: {
      type: Number,
      min: 1,
      validate: Number.isSafeInteger,
      required: true,
      immutable: true,
    },
    currency: { type: String, enum: ['INR'], immutable: true, required: true },
    type: {
      type: String,
      enum: ['SIMULATED_PAYOUT'],
      immutable: true,
      required: true,
    },
    source: { type: String, enum: ['live', 'simulated'], immutable: true, required: true },
    simulated: {
      type: Boolean,
      required: true,
      immutable: true,
      validate: (v) => v === true,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', versionKey: false },
);
schema.index({ ownerId: 1, createdAt: -1, _id: -1 });
schema.index({ eventId: 1 });
export const Transaction = mongoose.models.Transaction ?? mongoose.model('Transaction', schema);

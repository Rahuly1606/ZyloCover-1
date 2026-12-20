import mongoose from 'mongoose';
const schema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', immutable: true, required: true },
    category: { type: String, enum: ['Payout', 'Weather', 'Policy', 'Account'], required: true },
    question: { type: String, required: true, maxlength: 1000 },
    resolution: { type: String, default: null, maxlength: 1000 },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index({ ownerId: 1, createdAt: -1 });
schema.index({ createdAt: -1 });
export const Ticket = mongoose.models.Ticket ?? mongoose.model('Ticket', schema);

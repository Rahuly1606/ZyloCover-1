import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
    action: { type: String, required: true, trim: true, maxlength: 100, immutable: true },
    entityType: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
    entityId: { type: String, required: true, trim: true, maxlength: 150, immutable: true },
    details: { type: mongoose.Schema.Types.Mixed, default: () => ({}), immutable: true },
  },
  {
    strict: 'throw',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    minimize: false,
  },
);
schema.index({ createdAt: -1, _id: -1 });
schema.index({ entityType: 1, entityId: 1, createdAt: -1 });
schema.index({ actorId: 1, createdAt: -1 });
export const Audit = mongoose.models.Audit ?? mongoose.model('Audit', schema);

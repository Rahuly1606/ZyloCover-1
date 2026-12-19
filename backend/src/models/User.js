import { isWorkArea } from '../domain/cities.js';
import mongoose from 'mongoose';

import { CITIES } from '../domain/cities.js';
export { CITIES };
export const OCCUPATIONS = Object.freeze(['delivery', 'courier', 'other']);
const profile = new mongoose.Schema(
  {
    occupation: { type: String, enum: OCCUPATIONS, required: true },
    platform: { type: String, trim: true, minlength: 1, maxlength: 80, required: true },
    city: { type: String, validate: isWorkArea, required: true },
  },
  { _id: false, strict: 'throw' },
);
const schema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      unique: true,
    },
    passwordHash: { type: String, required: true, select: false },
    displayName: { type: String, required: true, trim: true, maxlength: 80 },
    role: { type: String, enum: ['worker', 'admin'], required: true, default: 'worker' },
    profile: { type: profile, default: null },
    disabled: { type: Boolean, default: false, required: true },
    weeklyRevision: { type: Number, select: false },
    authVersion: {
      type: Number,
      default: 0,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { timestamps: true, strict: 'throw', versionKey: false },
);
schema.index({ role: 1, createdAt: -1, _id: -1 });
schema.index({ role: 1, 'profile.city': 1, disabled: 1 });
export const User = mongoose.models.User ?? mongoose.model('User', schema);
export function publicUser(u) {
  return {
    id: String(u._id),
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    disabled: u.disabled,
    profile: u.profile
      ? { occupation: u.profile.occupation, platform: u.profile.platform, city: u.profile.city }
      : null,
  };
}

import { workArea } from '../domain/cities.js';
import { z } from 'zod';
import { OCCUPATIONS } from '../models/User.js';
export const empty = z.strictObject({});
export const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const email = z.string().trim().max(254).toLowerCase().pipe(z.email());
// bcrypt only uses the first 72 bytes (not characters).
const password = z
  .string()
  .min(1)
  .max(72)
  .refine((s) => Buffer.byteLength(s, 'utf8') <= 72, 'Password exceeds 72 bytes');
export const registerInput = z.strictObject({
  displayName: z.string().trim().min(1).max(80),
  email,
  password: password.refine((s) => s.length >= 12, 'Use at least 12 characters'),
});
export const passwordChange = z
  .strictObject({ current: password, replacement: registerInput.shape.password })
  .refine((v) => v.current !== v.replacement, 'Choose a different password');
export const loginInput = z.strictObject({ email, password });
export const profileInput = z.strictObject({
  occupation: z.enum(OCCUPATIONS),
  platform: z.string().trim().min(1).max(80),
  city: workArea,
});
export const workerStatusInput = z.strictObject({ disabled: z.boolean() });
export const pagination = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
export const workerQuery = z.strictObject({
  ...pagination,
  sort: z.enum(['newest', 'oldest', 'name', 'email']).default('newest'),
  city: workArea.optional(),
  disabled: z
    .enum(['true', 'false'])
    .transform((s) => s === 'true')
    .optional(),
  email: email.optional(),
});
export const auditQuery = z.strictObject({
  ...pagination,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  action: z.string().min(1).max(100).optional(),
  entityType: z.string().min(1).max(80).optional(),
  entityId: z.string().min(1).max(150).optional(),
  actorId: objectId.optional(),
});

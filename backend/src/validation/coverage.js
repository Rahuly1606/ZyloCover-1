import { z } from 'zod';
import { STATUSES, termsInput, TYPES } from '../domain/planTerms.js';
import { objectId, pagination } from './accounts.js';
const name = z.string().trim().min(1).max(80);
export const planWrite = z.strictObject({ name, terms: termsInput });
export const planEdit = planWrite.extend({ version: z.int().min(1) });
export const planList = z.strictObject({
  ...pagination,
  sort: z.enum(['premium', 'name', 'newest', 'oldest']).default('premium'),
  type: z.enum(TYPES).optional(),
});
export const adminPlanList = planList.extend({
  active: z
    .enum(['true', 'false'])
    .transform((x) => x === 'true')
    .optional(),
});
export const policyDraft = z.strictObject({ planId: objectId });
export const policyList = z.strictObject({
  ...pagination,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  status: z.enum(STATUSES).optional(),
});

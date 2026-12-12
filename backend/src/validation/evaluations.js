import { z } from 'zod';
import { OUTCOMES } from '../domain/eligibility.js';
import { pagination, objectId } from './accounts.js';
import { SOURCES } from './events.js';
const common = {
  ...pagination,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  outcome: z.enum(OUTCOMES).optional(),
  source: z.enum(SOURCES).optional(),
  policyId: objectId.optional(),
};
export const eventEvaluationQuery = z.strictObject(common);
export const workerEvaluationQuery = z.strictObject({ ...common, eventId: objectId.optional() });

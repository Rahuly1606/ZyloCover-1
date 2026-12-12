import { z } from 'zod';
import { PAYOUT_STATES } from '../domain/payout.js';
import { objectId, pagination } from './accounts.js';

const common = {
  ...pagination,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  eventId: objectId.optional(),
};
const payout = {
  ...common,
  policyId: objectId.optional(),
  status: z.enum(PAYOUT_STATES).optional(),
};
// Only the operator can select an account. Worker scope never comes from the query.
export const ownPayoutQuery = z.strictObject(payout);
export const adminPayoutQuery = z.strictObject({ ...payout, ownerId: objectId.optional() });
export const transactionQuery = z.strictObject({ ...common, payoutId: objectId.optional() });
export const notificationQuery = z.strictObject({
  ...common,
  unread: z
    .enum(['true', 'false'])
    .transform((s) => s === 'true')
    .optional(),
});

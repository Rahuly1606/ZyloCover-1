import { useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { z } from 'zod';
import type { User } from '../account/session';
import { apiPage } from '../api';
import { pageSize } from '../cover/domain';

export const statuses = [
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'UNDER_REVIEW',
] as const;
export type Status = (typeof statuses)[number];
export const statusText = {
  PENDING: 'Pending',
  PROCESSING: 'Processing',
  PAID: 'Paid (simulated)',
  FAILED: 'Failed',
  UNDER_REVIEW: 'Under review',
} as const;
const id = z.string().min(1),
  date = z.iso.datetime({ offset: true }),
  paise = z.int().nonnegative();
const payout = z.object({
  id,
  eventId: id,
  policyId: id,
  evaluationId: id,
  ownerId: id,
  status: z.enum(statuses),
  amountPaise: paise.nullable(),
  source: z.enum(['live', 'simulated']),
  createdAt: date,
  paidAt: date.nullish(),
  nextRetryAt: date.nullish(),
  reason: z.string().nullish(),
  attempts: z.int().nonnegative(),
  calculation: z.record(z.string(), z.unknown()).nullish(),
  simulated: z.literal(true),
});
const transaction = z.object({
  id,
  eventId: id,
  payoutId: id,
  policyId: id.optional(),
  source: z.enum(['live', 'simulated']).optional(),
  ownerId: id,
  amountPaise: paise,
  createdAt: date,
  simulated: z.literal(true),
});
const notification = z.object({
  id,
  eventId: id.nullish(),
  source: z.enum(['live', 'simulated']).optional(),
  title: z.string(),
  message: z.string(),
  readAt: date.nullable(),
  createdAt: date,
});
export const payoutList = z.array(payout),
  transactionList = z.array(transaction),
  notificationList = z.array(notification);
export type Payout = z.infer<typeof payout>;
export function explanationHref(eventId: string, policyId?: string) {
  const s = new URLSearchParams({ eventId });
  if (policyId) s.set('policyId', policyId);
  return `/worker/explanations?${s}`;
}
/** Cache keys include the principal; scope/ownership and all amounts come from the API. */
export function useRegister<T>(
  path: string,
  schema: z.ZodType<T[]>,
  page: number,
  extra: { limit?: number; status?: string; eventId?: string } = {},
) {
  const user = useOutletContext<User>();
  const params = { page, limit: pageSize, sort: 'newest', ...extra };
  return useQuery({
    queryKey: ['settlement', user.role, user.id, path, params],
    queryFn: async ({ signal }) => {
      const r = await apiPage<unknown>(path, { params, signal });
      const parsed = schema.safeParse(r.data);
      if (!parsed.success)
        throw new Error(
          'The service returned an unreadable record. Refresh to try again.',
        );
      return { items: parsed.data, meta: r.meta };
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: 'always',
    retry: false,
  });
}

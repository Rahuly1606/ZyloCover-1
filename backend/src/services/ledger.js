import mongoose from 'mongoose';
import { Payout } from '../models/Payout.js';
import { Transaction } from '../models/Transaction.js';
import { Notification } from '../models/Notification.js';
import { allow, missing, page } from './plans.js';
import { appendAudit } from './audit.js';
import { transaction } from '../utils/transaction.js';
import { ApiError } from '../utils/api.js';
import { retryPayout } from './settlement.js';

function check(actor, role) {
  allow(actor, role);
  if (!mongoose.isObjectIdOrHexString(actor._id)) {
    throw new ApiError(403, 'FORBIDDEN', 'An authenticated account is required.');
  }
}
const owner = (actor) => {
  check(actor, 'worker');
  return { ownerId: actor._id };
};
const order = ({ sort }) => {
  const dir = sort === 'oldest' ? 1 : -1;
  return { createdAt: dir, _id: dir };
};
const pick = (q, keys) =>
  Object.fromEntries(keys.filter((key) => q[key] !== undefined).map((key) => [key, q[key]]));
const payoutFilters = ['status', 'eventId', 'policyId'];
const id = (value) => (value == null ? null : String(value));

// A live observation may trigger a SIMULATED payout. Do not use its weather
// source as the money mode or expose internal failure logs or retry metadata.
export function payoutDTO(p) {
  return {
    id: id(p._id),
    eventId: id(p.eventId),
    policyId: id(p.policyId),
    evaluationId: id(p.evaluationId),
    ownerId: id(p.ownerId),
    status: p.status,
    amountPaise: p.amountPaise,
    reason: p.reason ?? null,
    attempts: p.attempts,
    reasonCode: p.reasonCode,
    nextRetryAt: p.nextRetryAt ?? null,
    source: p.source,
    createdAt: p.createdAt,
    paidAt: p.paidAt ?? null,
    calculation: p.calculation ?? null,
    simulated: true,
  };
}
const transactionDTO = (t) => ({
  id: id(t._id),
  eventId: id(t.eventId),
  payoutId: id(t.payoutId),
  ownerId: id(t.ownerId),
  amountPaise: t.amountPaise,
  source: t.source, // provenance of the observation, not the transaction mode
  policyId: id(t.policyId),
  createdAt: t.createdAt,
  simulated: true,
});
const notificationDTO = (n) => ({
  id: id(n._id),
  eventId: id(n.eventId),
  payoutId: id(n.payoutId),
  evaluationId: id(n.evaluationId),
  kind: n.kind,
  source: n.source,
  title: n.title,
  message: n.message,
  readAt: n.readAt ?? null,
  createdAt: n.createdAt,
});

export function listOwnPayouts(actor, q) {
  return page(Payout, { ...pick(q, payoutFilters), ...owner(actor) }, order(q), q, payoutDTO);
}
export function listAdminPayouts(actor, q) {
  check(actor, 'admin');
  return page(Payout, pick(q, [...payoutFilters, 'ownerId']), order(q), q, payoutDTO);
}
export function listOwnTransactions(actor, q) {
  return page(
    Transaction,
    { ...pick(q, ['eventId', 'payoutId']), ...owner(actor) },
    order(q),
    q,
    transactionDTO,
  );
}
export function listOwnNotifications(actor, q) {
  const filter = { ...pick(q, ['eventId']), ...owner(actor) };
  if (q.unread !== undefined) filter.readAt = q.unread ? null : { $ne: null };
  return page(Notification, filter, order(q), q, notificationDTO);
}
export async function markNotificationRead(actor, notificationId) {
  const scoped = { _id: notificationId, ...owner(actor) };
  return transaction(async (session) => {
    const updated = await Notification.findOneAndUpdate(
      { ...scoped, readAt: null },
      { $set: { readAt: new Date() } },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (updated) {
      await appendAudit(
        {
          actorId: actor._id,
          action: 'notification.read',
          entityType: 'notification',
          entityId: notificationId,
        },
        session,
      );
      return notificationDTO(updated);
    }
    // Same not-found response for another worker's ID and an unknown ID. A
    // replay by the owner returns the original timestamp and no second audit.
    const read = await Notification.findOne(scoped).session(session).lean();
    if (!read) throw missing('Notification');
    return notificationDTO(read);
  });
}
export async function retryFailedPayout(actor, payoutId) {
  check(actor, 'admin');
  return payoutDTO(await retryPayout(actor, payoutId));
}

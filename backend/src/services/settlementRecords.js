import { Notification } from '../models/Notification.js';
import { appendAudit } from './audit.js';
export const refs = (p) => ({
  ownerId: p.ownerId,
  eventId: p.eventId,
  policyId: p.policyId,
  evaluationId: p.evaluationId ?? p._id,
  source: p.source,
});
export const settledWithoutPayoutKey = (id) => `evaluation:${id}:not-paid`;
export async function notice(
  p,
  { dedupeKey, kind, title, message, payoutId = null },
  actorId,
  session,
) {
  const prior = await Notification.findOne({ dedupeKey }).session(session);
  if (prior) return prior;
  const n = await new Notification({ ...refs(p), dedupeKey, kind, title, message, payoutId }).save({
    session,
  });
  await appendAudit(
    {
      actorId,
      action: 'notification.created',
      entityType: 'notification',
      entityId: n._id,
      details: { eventId: String(p.eventId), evaluationId: String(n.evaluationId), kind },
    },
    session,
  );
  return n;
}
export async function stateAudit(p, from, actorId, session) {
  await appendAudit(
    {
      actorId,
      action: `payout.${p.status.toLowerCase()}`,
      entityType: 'payout',
      entityId: p._id,
      details: {
        eventId: String(p.eventId),
        policyId: String(p.policyId),
        evaluationId: String(p.evaluationId),
        from,
        to: p.status,
        amountPaise: p.amountPaise,
        reasonCode: p.reasonCode,
        attempts: p.attempts,
        simulated: true,
      },
    },
    session,
  );
}

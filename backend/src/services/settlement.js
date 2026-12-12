import { Event } from '../models/Event.js';
import { Evaluation } from '../models/Evaluation.js';
import { Payout } from '../models/Payout.js';
import { Transaction } from '../models/Transaction.js';
import { Notification } from '../models/Notification.js';
import { Audit } from '../models/Audit.js';
import { transaction } from '../utils/transaction.js';
import { ApiError } from '../utils/api.js';
import { allow, missing } from './plans.js';
import { appendAudit } from './audit.js';
import { advanceEvent } from './eventPipeline.js';
import { authorizeEvaluation } from './settlementAuthorization.js';
import { drivePayout } from './settlementPosting.js';
import { stateAudit } from './settlementRecords.js';
const batchSize = 32;
async function checkpoint(event, stage, message, actorId, session) {
  event.trace.push({ stage, message, at: new Date() });
  await appendAudit(
    {
      actorId,
      action: `event.${stage.toLowerCase()}`,
      entityType: 'event',
      entityId: event._id,
      details: { source: event.source },
    },
    session,
  );
}
// Only call this after the complete bounded decision scan, or when repairing a
// FAILED, previously finalized event after a manual retry. Summary stages are
// a historical receipt; a later recovery appends a status transition.
async function finishEvent(eventId, actorId, onlyPreviouslyFailed = false) {
  return transaction(async (session) => {
    const event = await Event.findById(eventId).session(session);
    if (
      event.status === 'PROCESSED' ||
      (onlyPreviouslyFailed &&
        (event.status !== 'FAILED' || !event.trace.some((t) => t.stage === 'PAYOUT_CALCULATION')))
    )
      return event.toObject();
    // Aggregate only authorizations tied to an original evaluation. A legacy
    // unlinked duplicate is not a newly created or payable settlement.
    const counts = await Payout.aggregate([
      { $match: { eventId: event._id, evaluationId: { $type: 'objectId' } } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]).session(session);
    const outcomes = Object.fromEntries(counts.map((x) => [x._id, x.n]));
    if (outcomes.PENDING || outcomes.PROCESSING) return event.toObject();
    const status = outcomes.FAILED ? 'FAILED' : 'PROCESSED';
    const say = `${outcomes.PAID ?? 0} simulated payout(s) posted; ${outcomes.UNDER_REVIEW ?? 0} held for review; ${outcomes.FAILED ?? 0} failed.`;
    if (!event.trace.some((t) => t.stage === 'PAYOUT_CALCULATION')) {
      const noPay = await Notification.countDocuments({ eventId, kind: 'NOT_PAID' }).session(
        session,
      );
      const ledger = await Transaction.countDocuments({ eventId }).session(session);
      const notes = await Notification.countDocuments({ eventId }).session(session);
      await checkpoint(
        event,
        'PAYOUT_CALCULATION',
        `${say} ${noPay} policy decision(s) did not authorize a payout.`,
        actorId,
        session,
      );
      await checkpoint(
        event,
        'TRANSACTIONS',
        `${ledger} simulated ledger credit(s) recorded.`,
        actorId,
        session,
      );
      await checkpoint(
        event,
        'NOTIFICATIONS',
        `${notes} worker notification(s) saved.`,
        actorId,
        session,
      );
      const written = await Audit.countDocuments({
        entityType: 'event',
        entityId: String(event._id),
      }).session(session);
      await checkpoint(
        event,
        'AUDIT_LOG',
        `${written} event-level audit entries preceded this checkpoint. Individual decisions and simulated credits have linked audit entries.`,
        actorId,
        session,
      );
    }
    if (status !== event.status) await advanceEvent(event, status, say, actorId, session);
    else if (event.isModified()) await event.save({ session });
    return event.toObject();
  });
}
export async function settleEvent(eventId, actorId = null, { advise } = {}) {
  const event = await Event.findById(eventId).lean();
  if (!event || !event.verifiedAt || !event.eligibilityProgress?.completedAt)
    throw new ApiError(409, 'NOT_EVALUATED', 'Verified eligibility records are required.');
  if (event.status === 'PROCESSED') return event;
  try {
    // No giant per-event array; a restart re-scans immutable evaluations.
    // Unique payout/notice keys turn already completed work into reads.
    let last = null;
    for (;;) {
      const batch = await Evaluation.find({ eventId, ...(last ? { _id: { $gt: last } } : {}) })
        .sort({ _id: 1 })
        .limit(batchSize)
        .lean();
      for (const evaluation of batch) {
        let reviewFlag = false;
        if (advise && evaluation.outcome === 'ELIGIBLE') {
          // Integration hook: no use of amount, approved/denied, or arbitrary text.
          // The integration is responsible for storing model versions and unavailability.
          try {
            reviewFlag = (await advise({ event, evaluation }))?.reviewFlag === true;
          } catch {
            /* advisory outage is not an eligibility rule */
          }
        }
        const p = await authorizeEvaluation(evaluation._id, actorId, { reviewFlag });
        if (p) await drivePayout(p._id, actorId);
      }
      if (batch.length < batchSize) break;
      last = batch.at(-1)._id;
    }
    return await finishEvent(eventId, actorId);
  } catch (err) {
    // If the DB itself is down, the previously verified receipt remains the
    // recovery point. Never report PROCESSED merely because an exception occurred.
    try {
      await transaction(async (session) => {
        const e = await Event.findOne({ _id: eventId, status: 'VERIFIED' }).session(session);
        if (e)
          await advanceEvent(
            e,
            'FAILED',
            'Settlement was interrupted. Reprocess the event to resume its saved work.',
            actorId,
            session,
          );
      });
    } catch {
      /* DB outage */
    }
    throw err;
  }
}
export async function retryPayout(actor, payoutId) {
  allow(actor, 'admin');
  const p = await transaction(async (session) => {
    const p = await Payout.findById(payoutId).session(session);
    if (!p) throw missing('Payout');
    if (p.status === 'PAID') return p;
    if (p.status !== 'FAILED' || p.nextRetryAt || !p.calculation || p.amountPaise < 1)
      throw new ApiError(
        409,
        'NOT_RETRYABLE',
        'Only a failed simulated payout with exhausted automatic retries can be retried.',
      );
    p.status = 'PENDING';
    p.cycleAttempts = 0;
    p.nextRetryAt = null;
    p.reasonCode = 'MANUAL_RETRY';
    p.reason = 'An operator requested another posting attempt for the original reservation.';
    await p.save({ session });
    await appendAudit(
      {
        actorId: actor._id,
        action: 'payout.retry_requested',
        entityType: 'payout',
        entityId: p._id,
        details: { eventId: String(p.eventId), priorAttempts: p.attempts },
      },
      session,
    );
    await stateAudit(p, 'FAILED', actor._id, session);
    return p;
  });
  const result = await drivePayout(p._id, actor._id);
  await finishEvent(p.eventId, actor._id, true);
  return result;
}

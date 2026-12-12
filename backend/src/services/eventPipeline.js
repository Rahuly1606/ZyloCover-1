import { settleEvent } from './settlement.js';
import { appendAudit } from './audit.js';
import { runEligibility } from './eligibility.js';

const nextStates = {
  RECEIVED: ['VALIDATED', 'REJECTED'],
  VALIDATED: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['PROCESSED', 'FAILED'],
  FAILED: ['PROCESSED'],
  PROCESSED: [],
  REJECTED: [],
};
async function persistStage(event, from, to, message, actorId, session) {
  const at = new Date();
  event.status = to;
  if (to === 'VERIFIED') event.verifiedAt = at;
  event.trace.push({ stage: to, at, message });
  await event.save({ session });
  await appendAudit(
    {
      actorId,
      action: `event.${to.toLowerCase()}`,
      entityType: 'event',
      entityId: event._id,
      details: {
        from,
        to,
        source: event.source,
        type: event.type,
        city: event.city,
        ...(event.providerId ? { providerId: event.providerId } : {}),
        ...(to === 'REJECTED' ? { reasons: event.rejectionReasons.map((v) => v.code) } : {}),
      },
    },
    session,
  );
}
// All calls require the writer's transaction session. Duplicate requests must
// not append new transitions to a previously committed receipt.
export async function recordReceipt(event, actorId, session) {
  if (!session?.inTransaction() || !event.isNew)
    throw new Error('A new event and transaction are required');
  return persistStage(
    event,
    null,
    'RECEIVED',
    event.source === 'simulated'
      ? 'Received an operator simulation.'
      : 'Received a provider observation.',
    actorId,
    session,
  );
}
export async function advanceEvent(event, to, message, actorId, session) {
  if (!session?.inTransaction() || !nextStates[event.status]?.includes(to))
    throw new Error('Invalid event transition');
  return persistStage(event, event.status, to, message, actorId, session);
}
// Post-commit join point shared by simulator and provider ingestion, including
// identical replays. Do not mark an event PROCESSED until actual processing
// commits. Durable VERIFIED records can be resumed after a process interruption.
export async function afterVerified(eventId, actorId = null) {
  await runEligibility(eventId, actorId);
  return afterEligibility(eventId, actorId);
}
// Phase 8 can pass an advisory-only flag lookup as {advise}; model calls are never
// made inside a transaction. Core processing has no AI dependency.
export async function afterEligibility(eventId, actorId = null, options = {}) {
  return settleEvent(eventId, actorId, options);
}

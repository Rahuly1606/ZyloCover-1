import mongoose from 'mongoose';
import { evaluatePolicy } from '../domain/eligibility.js';
import { Event } from '../models/Event.js';
import { Policy } from '../models/Policy.js';
import { Evaluation, evaluationDTO } from '../models/Evaluation.js';
import { appendAudit } from './audit.js';
import { allow, missing, page } from './plans.js';
import { ApiError } from '../utils/api.js';
import { transaction } from '../utils/transaction.js';

// Operational batch size only; this isn't a business threshold or a policy cap.
const BATCH_SIZE = 32;
async function loadFacts(event, policyIds, session) {
  // Reading an absent collection returns no records; never create a placeholder
  // authorization. The settlement collection uses BSON ObjectIds for both refs.
  const payouts = await mongoose.connection.db
    .collection('payouts')
    .find(
      { eventId: event._id, policyId: { $in: policyIds } },
      { session, projection: { policyId: 1, amountPaise: 1, status: 1 } },
    )
    .toArray();
  const byPolicy = new Map(payouts.map((p) => [String(p.policyId), p]));
  const otherSourceWindow = Boolean(
    await Event.exists({
      _id: { $ne: event._id },
      canonical: true,
      verifiedAt: { $ne: null },
      source: { $ne: event.source },
      type: event.type,
      city: event.city,
      windowStart: event.windowStart,
      windowEnd: event.windowEnd,
    }).session(session),
  );
  return (id) => {
    const previous = byPolicy.get(String(id));
    // For a previous failure, its reservation disposition may need inspection.
    // The separate duplicate rule unconditionally blocks a second authorization.
    return {
      hasPayout: Boolean(previous),
      pairUsedPaise: previous ? (previous.status === 'FAILED' ? null : previous.amountPaise) : 0,
      otherSourceWindow,
    };
  };
}
export async function loadEligibilityFacts(event, policyId, session = null) {
  return (await loadFacts(event, [policyId], session))(policyId);
}
async function logCheckpoint(event, stage, message, actorId, session, details = {}) {
  event.trace.push({ stage, message, at: new Date() });
  await appendAudit(
    {
      actorId,
      action: `event.${stage.toLowerCase()}`,
      entityType: 'event',
      entityId: event._id,
      details: { ...details, source: event.source },
    },
    session,
  );
}
async function batch(eventId, actorId) {
  return transaction(async (session) => {
    // First write locks this event. Concurrent/replayed invocations either
    // continue the winner's committed cursor or observe a completed sweep.
    const event = await Event.findOneAndUpdate(
      {
        _id: eventId,
        canonical: true,
        verifiedAt: { $ne: null },
        status: { $in: ['VERIFIED', 'FAILED', 'PROCESSED'] },
        'eligibilityProgress.completedAt': null,
      },
      { $inc: { 'eligibilityProgress.batch': 1 } },
      { session, returnDocument: 'after' },
    );
    if (!event) {
      const done = await Event.exists({
        _id: eventId,
        canonical: true,
        verifiedAt: { $ne: null },
        'eligibilityProgress.completedAt': { $ne: null },
      }).session(session);
      if (done) return true;
      throw new ApiError(409, 'NOT_VERIFIED', 'A verified observation is required.');
    }
    const progress = event.eligibilityProgress;
    const scope = { createdAt: { $lte: event.verifiedAt } };
    if (progress.batch === 1) {
      progress.candidateCount = await Policy.countDocuments(scope).session(session);
      await logCheckpoint(
        event,
        'POLICIES_FOUND',
        `${progress.candidateCount} policy record(s) existed by observation acceptance; each is checked, including policies outside the area.`,
        actorId,
        session,
        { candidateCount: progress.candidateCount },
      );
    }
    const after = progress.lastId
      ? {
          $or: [
            { createdAt: { $gt: progress.lastCreatedAt } },
            { createdAt: progress.lastCreatedAt, _id: { $gt: progress.lastId } },
          ],
        }
      : {};
    const policies = await Policy.find({ ...scope, ...after })
      .sort({ createdAt: 1, _id: 1 })
      .limit(BATCH_SIZE)
      .session(session)
      .lean();
    if (policies.length) {
      const ids = policies.map((p) => p._id);
      const facts = await loadFacts(event, ids, session);
      // Cursor and all decisions/audits commit together; on a retry no original
      // decision can be overwritten, even if the ledger has changed since.
      for (const p of policies) {
        const result = evaluatePolicy(event, p, facts(p._id));
        const evaluation = await new Evaluation({
          eventId: event._id,
          policyId: p._id,
          ownerId: p.ownerId,
          policyName: p.snapshot.name,
          planVersion: p.snapshot.version,
          source: event.source,
          eventType: event.type,
          city: event.city,
          windowEnd: event.windowEnd,
          ...result,
        }).save({ session });
        await appendAudit(
          {
            actorId,
            action: 'evaluation.recorded',
            entityType: 'evaluation',
            entityId: evaluation._id,
            details: {
              eventId: String(eventId),
              policyId: String(p._id),
              ruleVersion: result.ruleVersion,
              outcome: result.outcome,
            },
          },
          session,
        );
        event.set('eligibilityProgress.' + result.outcome, (progress[result.outcome] ?? 0) + 1);
      }
      progress.lastCreatedAt = policies.at(-1).createdAt;
      progress.lastId = policies.at(-1)._id;
    }
    const complete = policies.length < BATCH_SIZE;
    if (complete) {
      progress.completedAt = new Date();
      const counts = {
        ELIGIBLE: progress.ELIGIBLE,
        INELIGIBLE: progress.INELIGIBLE,
        NEEDS_REVIEW: progress.NEEDS_REVIEW,
      };
      await logCheckpoint(
        event,
        'ELIGIBILITY_EVALUATED',
        `Saved all seven rules per policy: ${counts.ELIGIBLE} eligible, ${counts.INELIGIBLE} ineligible, ${counts.NEEDS_REVIEW} needing review.`,
        actorId,
        session,
        counts,
      );
    }
    await event.save({ session });
    return complete;
  });
}
export async function runEligibility(eventId, actorId = null) {
  let complete = false;
  while (!complete) complete = await batch(eventId, actorId);
}
function list(scope, q) {
  const { page: pageNumber, limit, sort, outcome, source, policyId, eventId } = q;
  const d = sort === 'oldest' ? 1 : -1;
  return page(
    Evaluation,
    {
      ...(outcome ? { outcome } : {}),
      ...(source ? { source } : {}),
      ...(policyId ? { policyId } : {}),
      ...(eventId ? { eventId } : {}),
      ...scope,
    },
    { windowEnd: d, _id: d },
    { page: pageNumber, limit },
    evaluationDTO,
  );
}
export function listOwnEvaluations(actor, query) {
  allow(actor, 'worker');
  return list({ ownerId: actor._id }, query);
}
export async function listEventEvaluations(actor, eventId, query) {
  allow(actor, 'admin');
  if (!(await Event.exists({ _id: eventId }))) throw missing('Observation');
  return list({ eventId }, query);
}

import { istDay } from '../weather/windows.js';
import { User } from '../models/User.js';
import { weeklyCalculation } from '../domain/weekly.js';
import { Event } from '../models/Event.js';
import { Policy } from '../models/Policy.js';
import { Evaluation } from '../models/Evaluation.js';
import { Payout } from '../models/Payout.js';
import { Notification } from '../models/Notification.js';
import { evaluatePolicy } from '../domain/eligibility.js';
import { calculatePayout, payoutKey } from '../domain/payout.js';
import { transaction } from '../utils/transaction.js';
import { loadEligibilityFacts } from './eligibility.js';
import { appendAudit } from './audit.js';
import { refs, notice, stateAudit, settledWithoutPayoutKey } from './settlementRecords.js';

async function notPaid(e, reason, actorId, session) {
  await notice(
    e,
    {
      dedupeKey: settledWithoutPayoutKey(e._id),
      kind: 'NOT_PAID',
      title: 'No simulated payout for this observation',
      message: reason,
    },
    actorId,
    session,
  );
  await appendAudit(
    {
      actorId,
      action: 'settlement.not_authorized',
      entityType: 'evaluation',
      entityId: e._id,
      details: { eventId: String(e.eventId), reason },
    },
    session,
  );
  return null;
}
// An optional *stored advisory flag* can only add a review hold. External calls
// belong outside this transaction; no amount, clearance or denial is accepted from it.
export async function authorizeEvaluation(
  evaluationId,
  actorId = null,
  { reviewFlag = false } = {},
) {
  const run = () =>
    transaction(async (session) => {
      const e = await Evaluation.findById(evaluationId).session(session).lean();
      if (!e) throw new Error('Evaluation record is missing');
      if (await Notification.exists({ dedupeKey: settledWithoutPayoutKey(e._id) }).session(session))
        return null;
      if (e.outcome === 'INELIGIBLE')
        return notPaid(
          e,
          e.ruleResults
            .filter((r) => r.passed === false)
            .map((r) => r.reason)
            .join(' '),
          actorId,
          session,
        );
      const key = payoutKey(e.policyId, e.eventId),
        existing = await Payout.findOne({ idempotencyKey: key }).session(session);
      if (existing) {
        // An incomplete historic authorization is never permission to create/credit it anew.
        if (String(existing.evaluationId) !== String(e._id))
          return notPaid(
            e,
            'A payout record already exists for this policy and event. No second credit was authorized.',
            actorId,
            session,
          );
        return existing;
      }
      const event = await Event.findById(e.eventId).session(session).lean();
      const policy = await Policy.findOne({ _id: e.policyId, ownerId: e.ownerId }).session(session);
      if (!event || !policy) throw new Error('Settlement evidence is missing');
      const checked = evaluatePolicy(
        event,
        policy,
        await loadEligibilityFacts(event, policy._id, session),
      );
      if (checked.outcome === 'INELIGIBLE')
        return notPaid(
          e,
          'Checked again before authorization: ' +
            checked.ruleResults
              .filter((r) => r.passed === false)
              .map((r) => r.reason)
              .join(' '),
          actorId,
          session,
        );
      const ruleHold = e.outcome === 'NEEDS_REVIEW' || checked.outcome === 'NEEDS_REVIEW';
      const held = ruleHold || reviewFlag === true;
      const weekly = policy.snapshot.terms.weekly;
      let calculation = null;
      if (!held && weekly) {
        // Serialize across weeks, including delayed settlements of expired policies.
        const lock = await User.updateOne(
          { _id: e.ownerId },
          { $inc: { weeklyRevision: 1 } },
          { session },
        );
        if (!lock.matchedCount) throw new Error('Missing weekly owner');
        const at = +event.windowEnd - 1,
          radius = 367 * 86400000;
        const history = await Payout.find({
          ownerId: e.ownerId,
          amountPaise: { $gt: 0 },
          weeklyAt: { $gte: new Date(at - radius), $lte: new Date(at + radius) },
        })
          .session(session)
          .lean();
        calculation = weeklyCalculation(policy, checked, event, history);
      } else if (!held) calculation = calculatePayout(policy, checked);
      if (!held && !calculation.amountPaise)
        return notPaid(
          e,
          weekly
            ? 'No payable balance after daily, peril, event, weekly and rolling annual limits.'
            : 'The illustrated benefit rounds to zero paise under the saved plan.',
          actorId,
          session,
        );
      const reason = held
        ? ruleHold
          ? Array.from(new Set([...e.reviewReasons, ...checked.reviewReasons])).join(' ') ||
            'The saved evidence needs a human check.'
          : 'An advisory signal needs a human check. It has not denied a payout.'
        : 'Deterministic checks passed; the simulated benefit is reserved.';
      const p = await new Payout({
        ...refs(e),
        simulated: true,
        idempotencyKey: key,
        status: 'PENDING',
        ...(weekly && !held
          ? {
              weeklyDay: istDay(+event.windowEnd - 1),
              weeklyAt: new Date(+event.windowEnd - 1),
              weeklyPeril: event.type,
            }
          : {}),
        calculation,
        amountPaise: calculation?.amountPaise ?? 0,
        reason,
        reasonCode: held ? (ruleHold ? 'RULE_REVIEW' : 'ADVISORY_REVIEW') : 'RULES_PASSED',
      }).save({ session });
      await stateAudit(p, null, actorId, session);
      if (held) {
        p.status = 'UNDER_REVIEW';
        await p.save({ session });
        await stateAudit(p, 'PENDING', actorId, session);
        await notice(
          p,
          {
            dedupeKey: `payout:${p._id}:review`,
            kind: 'REVIEW',
            title: 'An operator will check this observation',
            message: reason + ' No money has moved.',
            payoutId: p._id,
          },
          actorId,
          session,
        );
      } else {
        // This write conflicts with all other reservations/credits on this policy.
        // On a write conflict the driver restarts with fresh ledger balances.
        policy.reservedPaise += p.amountPaise;
        await policy.save({ session });
      }
      return p;
    });
  try {
    return await run();
  } catch (err) {
    // Concurrent inserts of a unique pair/notification can be E11000 rather
    // than TransientTransactionError. Repeat only to observe the committed winner.
    if (err.code !== 11000) throw err;
    return run();
  }
}

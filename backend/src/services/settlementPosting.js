import { setTimeout as delay } from 'node:timers/promises';
import { Payout } from '../models/Payout.js';
import { Policy } from '../models/Policy.js';
import { Transaction } from '../models/Transaction.js';
import { transaction } from '../utils/transaction.js';
import { appendAudit } from './audit.js';
import { refs, notice, stateAudit } from './settlementRecords.js';
// Operational retry policy, not a coverage threshold. No external transfer is attempted.
export const MAX_CYCLE_ATTEMPTS = 3;
const BACKOFF_MS = 100;
const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
// PROCESSING, ledger credit, balance move, worker notice, and PAID are one
// database transaction. A crash never leaves an exposed PROCESSING lease; the
// previously committed PENDING reservation is the durable restart point.
async function startAttempt(prior, actorId, session) {
  const p = await Payout.findOneAndUpdate(
    {
      _id: prior._id,
      status: prior.status,
      attempts: prior.attempts,
      cycleAttempts: prior.cycleAttempts,
    },
    {
      $set: {
        status: 'PROCESSING',
        nextRetryAt: null,
        reasonCode: 'POSTING',
        reason: 'Recording a simulated ledger credit.',
      },
      $inc: { attempts: 1, cycleAttempts: 1 },
    },
    { session, returnDocument: 'after', runValidators: true },
  );
  if (p) await stateAudit(p, prior.status, actorId, session);
  return p;
}
async function post(prior, actorId) {
  return transaction(async (session) => {
    const p = await startAttempt(prior, actorId, session);
    if (!p) return;
    if (
      !p.calculation ||
      !Number.isSafeInteger(p.amountPaise) ||
      p.amountPaise < 1 ||
      p.calculation.amountPaise !== p.amountPaise
    )
      throw new Error('Invalid retained reservation');
    const update = await Policy.updateOne(
      {
        _id: p.policyId,
        ownerId: p.ownerId,
        reservedPaise: { $gte: p.amountPaise },
        $expr: {
          $lte: [{ $add: ['$paidPaise', '$reservedPaise'] }, '$snapshot.terms.annualLimitPaise'],
        },
      },
      { $inc: { paidPaise: p.amountPaise, reservedPaise: -p.amountPaise } },
      { session },
    );
    if (update.modifiedCount !== 1) throw new Error('Reservation invariant failed');
    const tx = await new Transaction({
      ...refs(p),
      simulated: true,
      currency: 'INR',
      type: 'SIMULATED_PAYOUT',
      payoutId: p._id,
      amountPaise: p.amountPaise,
    }).save({ session });
    await appendAudit(
      {
        actorId,
        action: 'transaction.recorded',
        entityType: 'transaction',
        entityId: tx._id,
        details: {
          eventId: String(p.eventId),
          payoutId: String(p._id),
          amountPaise: p.amountPaise,
          simulated: true,
        },
      },
      session,
    );
    p.status = 'PAID';
    p.reasonCode = 'SIMULATED_CREDIT';
    p.paidAt = new Date();
    p.reason = 'A simulated INR credit was recorded. No real funds were transferred.';
    await p.save({ session });
    await stateAudit(p, 'PROCESSING', actorId, session);
    await notice(
      p,
      {
        dedupeKey: `payout:${p._id}:paid`,
        kind: 'PAID',
        title: 'Simulated payout recorded',
        message: `${fmt.format(p.amountPaise / 100)} was added to your simulated transaction history. No real money was transferred.`,
        payoutId: p._id,
      },
      actorId,
      session,
    );
  });
}
async function recordFailure(prior, actorId) {
  // Recheck the same version/status. A concurrent success or a successful but
  // ambiguously acknowledged commit can never be overwritten by a failure.
  await transaction(async (session) => {
    const p = await startAttempt(prior, actorId, session);
    if (!p) return;
    const exhausted = p.cycleAttempts >= MAX_CYCLE_ATTEMPTS;
    p.status = 'FAILED';
    p.reasonCode = exhausted ? 'RETRIES_EXHAUSTED' : 'RETRY_SCHEDULED';
    p.reason = exhausted
      ? 'Simulated ledger posting failed after bounded retries. The reservation is held for an operator retry. No credit was posted.'
      : 'Simulated ledger posting did not complete. A bounded retry is scheduled.';
    p.nextRetryAt = exhausted
      ? null
      : new Date(Date.now() + BACKOFF_MS * 2 ** (p.cycleAttempts - 1));
    await p.save({ session });
    await stateAudit(p, 'PROCESSING', actorId, session);
    if (exhausted)
      await notice(
        p,
        {
          dedupeKey: `payout:${p._id}:failed:${p.attempts}`,
          kind: 'FAILED',
          title: 'Simulated payout needs an operator retry',
          message: p.reason,
          payoutId: p._id,
        },
        actorId,
        session,
      );
  });
}
export async function drivePayout(payoutId, actorId = null) {
  for (;;) {
    const p = await Payout.findById(payoutId);
    if (
      !p ||
      p.status === 'PAID' ||
      p.status === 'UNDER_REVIEW' ||
      (p.status === 'FAILED' && !p.nextRetryAt)
    )
      return p;
    if (!['PENDING', 'FAILED'].includes(p.status) || p.cycleAttempts >= MAX_CYCLE_ATTEMPTS)
      throw new Error('Unrecoverable posting state');
    if (p.nextRetryAt && +p.nextRetryAt > Date.now()) await delay(+p.nextRetryAt - Date.now());
    try {
      await post(p, actorId);
    } catch {
      await recordFailure(p, actorId);
    }
  }
}

import { createHash } from 'node:crypto';

export const PAYOUT_STATES = ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'UNDER_REVIEW'];
export function payoutKey(policyId, eventId) {
  const ids = [policyId, eventId].map((id) => String(id).toLowerCase());
  if (!ids.every((id) => /^[a-f0-9]{24}$/.test(id))) throw new Error('Invalid settlement identity');
  return createHash('sha256').update(ids.join(':')).digest('hex');
}

// No clock, AI, float money or client-provided amount. Inputs come from the
// immutable snapshot and a fresh seven-rule evaluation inside the reservation transaction.
export function calculatePayout(policy, decision) {
  if (decision.outcome !== 'ELIGIBLE') throw new Error('Only an eligible record can be priced');
  const t = policy.snapshot.terms,
    { severity, coveredDays, annualRemainingPaise, perEventRemainingPaise } = decision;
  const severityPercent = t.severityPercent[severity];
  const numbers = [
    t.dailyBenefitPaise,
    severityPercent,
    coveredDays,
    annualRemainingPaise,
    perEventRemainingPaise,
    policy.paidPaise,
    policy.reservedPaise,
    t.annualLimitPaise,
    t.perEventLimitPaise,
  ];
  if (!numbers.every((n) => Number.isSafeInteger(n) && n >= 0))
    throw new Error('Incomplete settlement inputs');
  if (!coveredDays || !severityPercent) throw new Error('Invalid simulated benefit basis');
  const uncapped =
    (BigInt(t.dailyBenefitPaise) * BigInt(severityPercent) * BigInt(coveredDays) + 50n) / 100n;
  if (uncapped > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Benefit exceeds supported range');
  const uncappedPaise = Number(uncapped);
  return {
    dailyBenefitPaise: t.dailyBenefitPaise,
    severity,
    severityPercent,
    coveredDays,
    uncappedPaise,
    perEventLimitPaise: t.perEventLimitPaise,
    perEventRemainingPaise,
    annualLimitPaise: t.annualLimitPaise,
    paidThisPolicyYearPaise: policy.paidPaise,
    reservedThisPolicyYearPaise: policy.reservedPaise,
    annualRemainingPaise,
    amountPaise: Math.min(uncappedPaise, perEventRemainingPaise, annualRemainingPaise),
  };
}

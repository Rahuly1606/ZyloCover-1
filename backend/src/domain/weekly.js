import { z } from 'zod';
import { money, TYPES } from './planTerms.js';
import { planWrite } from '../validation/pricing.js';
import { lookupTier, scaledBenefit } from '../services/pricingService.js';
import { istDay } from '../weather/windows.js';
import { previousYearInstant } from '../services/pricingHistory.js';

export const weeklyTerms = z
  .strictObject({
    weekly: planWrite,
    dailyBenefitPaise: money,
    perEventLimitPaise: money,
    annualLimitPaise: money,
    waitingHours: z.int().min(1).max(167),
    termDays: z.literal(7),
    coveredTypes: z.array(z.enum(TYPES)),
    excludedOccupations: z.tuple([]),
    incomePaise: money,
    expectedLossPaise: z.int().nonnegative(),
    targetBps: z.int().positive(),
    sources: z.record(z.string(), z.string()),
    incomeCapBps: z.int().min(1).max(7000),
  })
  .refine((t) => {
    const effective = Math.min(
      t.weekly.dailyBenefitPaise,
      Number((BigInt(t.incomePaise) * BigInt(t.incomeCapBps)) / 10000n),
    );
    return (
      t.dailyBenefitPaise === effective &&
      t.perEventLimitPaise === Math.min(effective, t.weekly.weeklyLimitPaise) &&
      t.annualLimitPaise === t.weekly.annualLimitPaise &&
      t.waitingHours === t.weekly.firstWaitHours &&
      t.coveredTypes.length === Object.keys(t.weekly.perils).length &&
      Object.keys(t.weekly.perils).every((k) => t.coveredTypes.includes(k))
    );
  }, 'Weekly policy terms do not match the saved plan and protected income');

// A delayed observation must fit every rolling window it would enter,
// including windows ending at payments already reserved for later events.
export function weeklyBalances(policy, at, history, annualAvailable, peril = null) {
  const t = policy.snapshot.terms,
    daily = t.dailyBenefitPaise;
  const sameDay = history.filter((p) => istDay(+p.weeklyAt) === istDay(at));
  const sum = (rows) => rows.reduce((n, p) => n + p.amountPaise, 0);
  const dailyRemainingPaise = sameDay.some((p) => p.weeklyPeril === peril)
    ? 0
    : Math.max(0, daily - sum(sameDay));
  const week = 7 * 86400000;
  const weekIndex = (time) => Math.floor((time - +policy.startsAt) / week);
  const usedInWeek = sum(
    history.filter(
      (p) => String(p.policyId) === String(policy._id) && weekIndex(+p.weeklyAt) === weekIndex(at),
    ),
  );
  const weeklyRemainingPaise = Math.max(0, t.weekly.weeklyLimitPaise - usedInWeek);
  let annualRemainingPaise = annualAvailable;
  for (const end of [
    at,
    ...new Set(
      history.map((p) => +p.weeklyAt).filter((x) => x > at && previousYearInstant(x) < at),
    ),
  ]) {
    const start = previousYearInstant(end);
    const used = sum(history.filter((p) => +p.weeklyAt > start && +p.weeklyAt <= end));
    const windowCap = Math.min(
      t.annualLimitPaise,
      ...history
        .filter((p) => +p.weeklyAt === end)
        .map((p) => p.calculation?.annualLimitPaise ?? t.annualLimitPaise),
    );
    annualRemainingPaise = Math.max(0, Math.min(annualRemainingPaise, windowCap - used));
  }

  return { dailyRemainingPaise, weeklyRemainingPaise, annualRemainingPaise };
}
export function weeklyCalculation(policy, decision, event, history) {
  const t = policy.snapshot.terms,
    daily = t.dailyBenefitPaise;
  const band = lookupTier(t.weekly, event.type, event.value);
  if (!band || decision.outcome !== 'ELIGIBLE') throw new Error('Missing eligible weekly tier');
  const at = +event.windowEnd - 1;
  const { dailyRemainingPaise, weeklyRemainingPaise, annualRemainingPaise } = weeklyBalances(
    policy,
    at,
    history,
    decision.annualRemainingPaise,
    event.type,
  );
  const uncappedPaise = scaledBenefit(daily, band.multiplierBps);
  const amountPaise = Math.min(
    uncappedPaise,
    dailyRemainingPaise,
    decision.perEventRemainingPaise,
    weeklyRemainingPaise,
    annualRemainingPaise,
  );
  return {
    dailyBenefitPaise: daily,
    severity: decision.severity,
    tier: band.id,
    multiplierBps: band.multiplierBps,
    severityPercent: band.multiplierBps / 100,
    coveredDays: 1,
    uncappedPaise,
    perEventLimitPaise: t.perEventLimitPaise,
    perEventRemainingPaise: decision.perEventRemainingPaise,
    annualLimitPaise: t.annualLimitPaise,
    paidThisPolicyYearPaise: policy.paidPaise,
    reservedThisPolicyYearPaise: policy.reservedPaise,
    dailyRemainingPaise,
    weeklyRemainingPaise,
    annualRemainingPaise,
    amountPaise,
  };
}

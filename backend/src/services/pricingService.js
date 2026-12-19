import { HOUR_MS } from '../weather/windows.js';

const BPS = 10_000;
const PAISE_PER_RUPEE = 100;
const MONTHS_PER_YEAR = 12;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function integer(value, field, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new TypeError(`Invalid ${field}.`);
  return value;
}

function finite(value, field, min = 0, max = Number.MAX_VALUE) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new TypeError(`Invalid ${field}.`);
  return value;
}

function fraction(bps, field, min = 0) {
  return finite(integer(bps, field, min), field, min, BPS) / BPS;
}

function effectiveDaily(plan, settings, earnings) {
  const daily = integer(plan.dailyBenefitPaise, 'daily benefit');
  if (earnings == null) return daily;
  integer(earnings, 'declared daily earnings');
  fraction(settings.incomeCapBps, 'income cap');
  // Floor the cap to the nearest paise; fractional paise cannot exceed the cap.
  const incomeLimit = Number((BigInt(earnings) * BigInt(settings.incomeCapBps)) / BigInt(BPS));
  return Math.min(daily, incomeLimit);
}

export function scaledBenefit(daily, multiplierBps) {
  integer(multiplierBps, 'tier multiplier');
  const amount = (BigInt(daily) * BigInt(multiplierBps) + BigInt(BPS / 2)) / BigInt(BPS);
  return integer(Number(amount), 'tier benefit');
}

/** `value` is an upstream validated observation or historical aggregate. */
export function lookupTier(plan, type, value) {
  if (!Number.isFinite(value)) return null;
  const bands = plan.perils[type];
  if (!Array.isArray(bands)) return null;
  let matched = null;
  for (const band of bands) {
    if (value >= band.threshold && (!matched || band.threshold > matched.threshold)) matched = band;
  }
  return matched;
}

function timeOf(value) {
  const time =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'string' && value.endsWith('Z')
        ? Date.parse(value)
        : value;
  if (!Number.isSafeInteger(time)) throw new TypeError('Invalid observation window end.');
  return time;
}

/** A hypothetical payment calculation: no observation, decision or ledger writes. */
export function calculatePreviewBenefit({
  plan,
  settings,
  event,
  policyStartMs,
  paidTodayPaise = 0,
  paidThisWeekPaise = 0,
  paidRollingYearPaise = 0,
  alreadyPaidPerilDay = false,
  declaredDailyEarningsPaise = null,
}) {
  const daily = effectiveDaily(plan, settings, declaredDailyEarningsPaise);
  const band = lookupTier(plan, event.type, event.value);
  const end = timeOf(event.timestamp);
  if (!Number.isSafeInteger(policyStartMs)) throw new TypeError('Invalid policy start.');
  const response = (code, amountPaise = 0) => ({
    eligibility: amountPaise > 0 ? 'ELIGIBLE' : 'INELIGIBLE',
    code,
    tier: band?.id ?? null,
    multiplierBps: band?.multiplierBps ?? null,
    amountPaise,
    effectiveDailyPaise: daily,
  });
  const bands = plan.perils[event.type];
  if (!Array.isArray(bands) || !bands.length) return response('PERIL_NOT_COVERED');
  if (!band) return response('BELOW_THRESHOLD');
  if (end < policyStartMs) return response('POLICY_NOT_STARTED');
  if (
    end -
      integer(event.durationHours ?? (event.type === 'heat' ? 3 : 24), 'duration', 1) * HOUR_MS <
    policyStartMs + integer(plan.firstWaitHours, 'waiting hours') * HOUR_MS
  )
    return response('WAITING_PERIOD');
  if (typeof alreadyPaidPerilDay !== 'boolean')
    throw new TypeError('Invalid paid-peril indicator.');
  if (alreadyPaidPerilDay) return response('ALREADY_PAID_PERIL_DAY');
  const weekly =
    integer(plan.weeklyLimitPaise, 'weekly limit') -
    integer(paidThisWeekPaise, 'weekly paid amount');
  const annual =
    integer(plan.annualLimitPaise, 'annual limit') -
    integer(paidRollingYearPaise, 'rolling annual paid amount');
  if (weekly <= 0) return response('WEEKLY_LIMIT');
  if (annual <= 0) return response('ANNUAL_LIMIT');
  const remainingDaily = daily - integer(paidTodayPaise, 'daily paid amount');
  if (remainingDaily <= 0) return response('DAILY_LIMIT');
  const amount = Math.min(scaledBenefit(daily, band.multiplierBps), remainingDaily, weekly, annual);
  return amount > 0 ? response('PAYABLE', amount) : response('NO_BENEFIT');
}

function weeklyRisks(plan, settings, riskByPeril, city, daily) {
  const fallback = settings.fallback?.[city];
  return Object.entries(plan.perils)
    .filter(([, bands]) => bands?.length)
    .map(([type]) => {
      const risk = riskByPeril?.[type] ?? fallback?.[type];
      if (!risk) throw new TypeError(`Missing ${type} pricing assumptions.`);
      const {
        triggerDaysPerYear,
        avgTierMultiplierBps,
        monthlyShares,
        source,
        calibratedAt,
        years,
        validDays,
      } = risk;
      finite(triggerDaysPerYear, 'annual trigger days');
      finite(avgTierMultiplierBps, 'average multiplier', 0, BPS);
      if (!Array.isArray(monthlyShares) || monthlyShares.length !== MONTHS_PER_YEAR)
        throw new TypeError('Invalid monthly shares.');
      monthlyShares.forEach((share) => finite(share, 'monthly share', 0, 1));
      if (typeof source !== 'string' || !source) throw new TypeError('Missing pricing provenance.');
      return {
        type,
        triggerDaysPerYear,
        avgTierMultiplierBps,
        monthlyShares,
        source,
        calibratedAt,
        years,
        validDays,
        annualLoss: triggerDaysPerYear * (avgTierMultiplierBps / BPS) * daily,
      };
    });
}

/** Amounts for display are rounded to paise. Pricing, comparisons and ratios
 * retain precision until the final weekly price is rounded to whole rupees. */
export function calculateWeeklyQuote({
  plan,
  settings,
  riskByPeril,
  city,
  occupation,
  month,
  termWeeks = 1,
  claimFreeWeeks = 0,
  declaredDailyEarningsPaise = null,
  declaredWeeklyEarningsPaise = null,
}) {
  finite(integer(month, 'month', 1), 'month', 1, MONTHS_PER_YEAR);
  const weeksInYear = integer(settings.weeksPerYear, 'weeks per year', 1);
  const target = fraction(settings.targetLossRatioBps, 'target loss ratio', 1);
  const occupationFactorBps = integer(
    settings.occupationFactorBps[occupation],
    'occupation factor',
    1,
  );
  const minimum = integer(plan.minWeeklyPaise, 'minimum weekly premium');
  const maximum = integer(plan.maxWeeklyPaise, 'maximum weekly premium', minimum);
  const weeklyLimitPaise = integer(plan.weeklyLimitPaise, 'weekly limit');
  const annualLimitPaise = integer(plan.annualLimitPaise, 'annual limit');
  const seasonMin = finite(settings.seasonMin, 'minimum season factor');
  const seasonMax = finite(settings.seasonMax, 'maximum season factor', seasonMin);
  fraction(settings.affordabilityBps, 'affordability threshold');
  fraction(settings.noClaimStepBps, 'claim-free discount step');
  fraction(settings.noClaimCapBps, 'claim-free discount cap');
  const blocks = Math.floor(
    integer(claimFreeWeeks, 'claim-free weeks') /
      integer(settings.claimFreeBlockWeeks, 'claim-free block length', 1),
  );
  const noClaimDiscountBps = Math.min(blocks * settings.noClaimStepBps, settings.noClaimCapBps);
  const prepayDiscountBps = settings.prepayDiscountBps[integer(termWeeks, 'prepaid weeks', 1)];
  const prepay = fraction(prepayDiscountBps, 'prepayment discount');
  const discounts = (1 - noClaimDiscountBps / BPS) * (1 - prepay);
  const daily = effectiveDaily(plan, settings, declaredDailyEarningsPaise);
  const risks = weeklyRisks(plan, settings, riskByPeril, city, daily);
  if (declaredWeeklyEarningsPaise != null)
    integer(declaredWeeklyEarningsPaise, 'declared weekly earnings');

  function forMonth(index) {
    const perils = risks.map(({ monthlyShares, annualLoss, ...risk }) => {
      const seasonFactorBeforeClamp = monthlyShares[index] * MONTHS_PER_YEAR;
      const seasonFactor = clamp(seasonFactorBeforeClamp, seasonMin, seasonMax);
      const exact = (annualLoss / weeksInYear) * seasonFactor;
      return {
        ...risk,
        seasonFactor,
        seasonFactorBeforeClamp,
        expectedAnnualLossPaise: Math.round(annualLoss),
        expectedLossPaise: Math.round(exact),
        expectedLossExactPaise: exact,
      };
    });
    const expected = perils.reduce((sum, row) => sum + row.expectedLossExactPaise, 0);
    const technical = finite(expected / target, 'technical premium', 0, Number.MAX_SAFE_INTEGER);
    const adjusted = finite(
      technical * (occupationFactorBps / BPS),
      'adjusted premium',
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const list = clamp(adjusted, minimum, maximum);
    const discounted = list * discounts;
    const finalWeeklyPaise = Math.round(discounted / PAISE_PER_RUPEE) * PAISE_PER_RUPEE;
    return { perils, expected, technical, adjusted, list, discounted, finalWeeklyPaise };
  }

  const monthly = Array.from({ length: MONTHS_PER_YEAR }, (_, index) => forMonth(index));
  const { perils, expected, technical, adjusted, list, discounted, finalWeeklyPaise } =
    monthly[month - 1];
  const yearlyAverage = monthly.reduce((sum, m) => sum + m.finalWeeklyPaise, 0) / MONTHS_PER_YEAR;
  const schedule = Object.entries(plan.perils).flatMap(([type, bands]) =>
    (bands ?? []).map((band, i) => ({
      type,
      tier: band.id,
      threshold: band.threshold,
      upperExclusive: bands[i + 1]?.threshold ?? null,
      multiplierBps: band.multiplierBps,
      amountPaise: Math.min(
        scaledBenefit(daily, band.multiplierBps),
        weeklyLimitPaise,
        annualLimitPaise,
      ),
    })),
  );
  return {
    effectiveDailyPaise: daily,
    finalWeeklyPaise,
    annualAverageWeeklyPaise: Math.round(yearlyAverage),
    expectedWeeklyLossPaise: Math.round(expected),
    expectedWeeklyLossExactPaise: expected,
    technicalWeeklyPaise: Math.round(technical),
    technicalWeeklyExactPaise: technical,
    occupationFactorBps,
    occupationAdjustedWeeklyPaise: Math.round(adjusted),
    listWeeklyPaise: Math.round(list),
    discountedWeeklyExactPaise: discounted,
    clampApplied: adjusted < minimum ? 'min' : adjusted > maximum ? 'max' : null,
    underpriced: finalWeeklyPaise <= 0 || expected > finalWeeklyPaise * target,
    expectedLossRatio: finalWeeklyPaise > 0 ? expected / finalWeeklyPaise : null,
    targetLossRatioBps: settings.targetLossRatioBps,
    noClaimDiscountBps,
    prepayDiscountBps,
    premiumShareOfWeeklyEarnings:
      declaredWeeklyEarningsPaise > 0 ? finalWeeklyPaise / declaredWeeklyEarningsPaise : null,
    affordabilityWarning:
      declaredWeeklyEarningsPaise != null &&
      BigInt(finalWeeklyPaise) * BigInt(BPS) >
        BigInt(declaredWeeklyEarningsPaise) * BigInt(settings.affordabilityBps),
    affordabilityThresholdBps: settings.affordabilityBps,
    incomeReplacementRatio:
      declaredDailyEarningsPaise > 0 ? daily / declaredDailyEarningsPaise : null,
    benefitToPremiumRatio:
      yearlyAverage > 0 ? annualLimitPaise / (yearlyAverage * weeksInYear) : null,
    weeklyLimitPaise,
    annualLimitPaise,
    schedule,
    perils,
    month,
    termWeeks,
  };
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyPlanFixtures, weeklyPricingSettings } from '../src/fixtures/weeklyPricing.js';
import {
  calculatePreviewBenefit,
  calculateWeeklyQuote,
  lookupTier,
} from '../src/services/pricingService.js';
import { HOUR_MS } from '../src/weather/windows.js';

const [lite, standard, plus] = weeklyPlanFixtures();
const settings = weeklyPricingSettings();
const ts = Date.parse('2026-01-09T18:30:00.000Z');
const work = { city: 'Mumbai', occupation: 'two_wheeler_delivery', month: 7 };

function benefit(plan, type, value, overrides = {}) {
  return calculatePreviewBenefit({
    plan,
    settings,
    event: { type, value, timestamp: new Date(ts).toISOString() },
    policyStartMs: ts - 96 * HOUR_MS,
    ...overrides,
  });
}
function quote(overrides = {}) {
  return calculateWeeklyQuote({ plan: standard, settings, ...work, ...overrides });
}
function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  for (const value of Object.values(obj)) deepFreeze(value);
  return Object.freeze(obj);
}

const equalPayout = (actual, tier, multiplierBps, amountPaise) => {
  assert.equal(actual.eligibility, 'ELIGIBLE');
  assert.equal(actual.tier, tier);
  assert.equal(actual.multiplierBps, multiplierBps);
  assert.equal(actual.amountPaise, amountPaise);
};

test('fixture 1: Standard 130 mm rain = T2 / 80% / ₹320', () => {
  equalPayout(benefit(standard, 'rain', 130), 'T2', 8000, 32_000);
});
test('fixture 2: Standard AQI 462 = T2 / 100% / ₹400', () => {
  equalPayout(benefit(standard, 'aqi', 462), 'T2', 10_000, 40_000);
});
test('fixture 3: Lite excludes AQI, even at 500', () => {
  const result = benefit(lite, 'aqi', 500);
  assert.equal(result.eligibility, 'INELIGIBLE');
  assert.equal(result.code, 'PERIL_NOT_COVERED');
  assert.equal(result.amountPaise, 0);
});
test('fixture 4: Plus 55 mm = T0 / 40% / ₹240; Standard has no trigger', () => {
  equalPayout(benefit(plus, 'rain', 55), 'T0', 4000, 24_000);
  const result = benefit(standard, 'rain', 55);
  assert.equal(result.eligibility, 'INELIGIBLE');
  assert.equal(result.code, 'BELOW_THRESHOLD');
  assert.equal(result.amountPaise, 0);
});
test('fixture 5: Standard T3 rain with ₹1,000 already paid this week pays ₹200', () => {
  equalPayout(
    benefit(standard, 'rain', 204.5, { paidThisWeekPaise: 100_000 }),
    'T3',
    10_000,
    20_000,
  );
});
test('fixture 6: with ₹100 rolling annual allowance remaining, payout is ₹100', () => {
  equalPayout(
    benefit(standard, 'rain', 210, { paidRollingYearPaise: 1_190_000 }),
    'T3',
    10_000,
    10_000,
  );
  assert.equal(
    benefit(standard, 'rain', 210, { paidRollingYearPaise: 1_200_000 }).code,
    'ANNUAL_LIMIT',
  );
  assert.equal(benefit(standard, 'rain', 210, { paidThisWeekPaise: 120_000 }).code, 'WEEKLY_LIMIT');
});
test('fixture 7: 24 hours from activation does not meet Standard 48-hour waiting period', () => {
  const denied = benefit(standard, 'rain', 210, { policyStartMs: ts - 24 * HOUR_MS });
  assert.equal(denied.eligibility, 'INELIGIBLE');
  assert.equal(denied.code, 'WAITING_PERIOD');
  assert.equal(
    benefit(standard, 'rain', 210, { policyStartMs: ts - 72 * HOUR_MS + 1 }).code,
    'WAITING_PERIOD',
  );
  equalPayout(
    benefit(standard, 'rain', 210, { policyStartMs: ts - 72 * HOUR_MS }),
    'T3',
    10_000,
    40_000,
  );
});
test('fixture 8: Plus T3 with ₹500 daily earnings pays ₹350 after the income cap', () => {
  const result = benefit(plus, 'heat', 46, { declaredDailyEarningsPaise: 50_000 });
  equalPayout(result, 'T3', 10_000, 35_000);
  assert.equal(result.effectiveDailyPaise, 35_000);
  assert.equal(
    benefit(plus, 'heat', 46, { declaredDailyEarningsPaise: 50_001 }).amountPaise,
    35_000,
  );
  const paidSchedule = quote({ plan: plus, declaredDailyEarningsPaise: 50_000 });
  assert.equal(paidSchedule.incomeReplacementRatio, 0.7);
  assert.equal(
    paidSchedule.schedule.find((s) => s.type === 'heat' && s.tier === 'T3').amountPaise,
    35_000,
  );
});
test('fixture 9: the hypothetical formula rejects a second heat block when the replay has paid that peril and day', () => {
  const sameDay = ['2026-01-09T12:30:00.000Z', '2026-01-09T15:30:00.000Z'];
  let paid = false;
  const decisions = sameDay.map((timestamp) => {
    const result = benefit(standard, 'heat', 46, {
      event: { type: 'heat', value: 46, timestamp },
      alreadyPaidPerilDay: paid,
    });
    paid ||= result.amountPaise > 0;
    return result;
  });
  assert.deepEqual(
    decisions.map((d) => d.amountPaise),
    [40_000, 0],
  );
  assert.equal(decisions[1].code, 'ALREADY_PAID_PERIL_DAY');
});
test('fixture 10: Mumbai ₹3,000 expected annual loss leads to ₹57.69 weekly, ₹88.76 technical, rounded ₹89', () => {
  const result = quote();
  assert.deepEqual(
    result.perils.map((p) => p.expectedAnnualLossPaise),
    [270_000, 14_000, 16_000],
  );
  assert.equal(
    result.perils.reduce((n, p) => n + p.expectedAnnualLossPaise, 0),
    300_000,
  );
  assert.equal(
    result.perils.every((p) => p.source === 'assumption' && p.seasonFactor === 1),
    true,
  );
  assert.ok(Math.abs(result.expectedWeeklyLossExactPaise - 300_000 / 52) < 1e-9);
  assert.ok(Math.abs(result.technicalWeeklyExactPaise - 300_000 / 52 / 0.65) < 1e-9);
  assert.equal(result.expectedWeeklyLossPaise, 5769);
  assert.equal(result.technicalWeeklyPaise, 8876);
  assert.equal(result.finalWeeklyPaise, 8900);
  assert.equal(result.annualAverageWeeklyPaise, 8900);
  assert.equal(result.clampApplied, null);
  assert.equal(result.underpriced, false);
  assert.equal(result.expectedLossRatio, result.expectedWeeklyLossExactPaise / 8900);
  assert.equal(result.benefitToPremiumRatio, 1_200_000 / (8900 * 52));
});
test('fixture 11: price clamps, cap on claim-free discount, prepayment, rounding, affordability', () => {
  const high = quote({ city: 'Delhi' });
  assert.equal(high.underpriced, true);
  assert.equal(high.clampApplied, 'max');
  assert.equal(high.finalWeeklyPaise, 9900);
  const low = quote({ city: 'Bengaluru' });
  assert.equal(low.clampApplied, 'min');
  assert.equal(low.underpriced, false);
  assert.equal(low.finalWeeklyPaise, 3900);
  assert.equal(quote({ claimFreeWeeks: 3 }).noClaimDiscountBps, 0);
  assert.equal(quote({ claimFreeWeeks: 4 }).noClaimDiscountBps, 500);
  assert.equal(quote({ termWeeks: 4 }).prepayDiscountBps, 500);
  const stacked = quote({ termWeeks: 12, claimFreeWeeks: 52 });
  assert.equal(stacked.prepayDiscountBps, 1000);
  assert.equal(stacked.noClaimDiscountBps, 1500);
  assert.equal(stacked.finalWeeklyPaise, 6800);
  assert.equal(stacked.underpriced, true);
  assert.equal(
    quote({ plan: { ...standard, minWeeklyPaise: 4450 }, city: 'Bengaluru' }).finalWeeklyPaise,
    4500,
  );
  const lowIncome = quote({ declaredWeeklyEarningsPaise: 250_000 });
  assert.equal(lowIncome.premiumShareOfWeeklyEarnings, 0.0356);
  assert.equal(lowIncome.affordabilityWarning, true);
  assert.equal(quote({ declaredWeeklyEarningsPaise: 300_000 }).affordabilityWarning, false);
  assert.equal(quote().premiumShareOfWeeklyEarnings, null);
  assert.equal(quote().affordabilityWarning, false);
});
test('fixture 12: pure repeatable quotes respond to plan and settings data without mutating them', () => {
  const frozenPlan = deepFreeze(structuredClone(standard));
  const frozenSettings = deepFreeze(structuredClone(settings));
  const args = { plan: frozenPlan, settings: frozenSettings };
  assert.deepEqual(quote(args), quote(args));
  assert.equal(
    quote({ ...args, settings: { ...frozenSettings, targetLossRatioBps: 5000 } }).finalWeeklyPaise,
    9900,
  );
  assert.equal(
    quote({ ...args, plan: { ...frozenPlan, maxWeeklyPaise: 8100 } }).finalWeeklyPaise,
    8100,
  );
  assert.equal(quote({ occupation: 'four_wheeler_cab' }).finalWeeklyPaise, 8000);
  assert.equal(quote({ occupation: 'cycle_courier' }).finalWeeklyPaise, 9800);
  assert.equal(
    quote({ settings: { ...settings, incomeCapBps: 5000 }, declaredDailyEarningsPaise: 50_000 })
      .effectiveDailyPaise,
    25_000,
  );
});
test('peril-local tier boundaries and a twelve-month seasonal quote use the stored inputs', () => {
  for (const [plan, type, value, id] of [
    [standard, 'rain', 64.4, undefined],
    [standard, 'rain', 64.5, 'T1'],
    [standard, 'rain', 115.4, 'T1'],
    [standard, 'rain', 115.5, 'T2'],
    [standard, 'rain', 204.4, 'T2'],
    [standard, 'rain', 204.5, 'T3'],
    [standard, 'heat', 43.9, 'T1'],
    [standard, 'heat', 44, 'T2'],
    [standard, 'heat', 45.9, 'T2'],
    [standard, 'heat', 46, 'T3'],
    [plus, 'heat', 41, 'T0'],
    [plus, 'heat', 42, 'T1'],
    [plus, 'aqi', 400, undefined],
    [plus, 'aqi', 401, 'T1'],
    [plus, 'aqi', 450, 'T1'],
    [plus, 'aqi', 451, 'T2'],
  ])
    assert.equal(lookupTier(plan, type, value)?.id, id, `${plan.code}/${type}/${value}`);
  const rain = {
    ...settings.fallback.Mumbai.rain,
    monthlyShares: [1, ...Array(11).fill(0)],
    source: 'open-meteo-archive',
    years: 5,
    calibratedAt: '2026-01-09',
  };
  const options = { riskByPeril: { rain }, month: 1 };
  const inSeason = quote(options);
  const outside = quote({ ...options, month: 2 });
  assert.equal(inSeason.perils[0].seasonFactor, settings.seasonMax);
  assert.equal(outside.perils[0].seasonFactor, settings.seasonMin);
  assert.equal(inSeason.perils[0].source, 'open-meteo-archive');
  assert.equal(inSeason.perils[0].years, 5);
  assert.equal(inSeason.perils[1].source, 'assumption');
  assert.equal(
    inSeason.annualAverageWeeklyPaise,
    Math.round((inSeason.finalWeeklyPaise + 11 * outside.finalWeeklyPaise) / 12),
  );
});
test('seeded fixture objects are independent; zero observed income never yields a nonfinite ratio', () => {
  const changed = weeklyPlanFixtures();
  changed[0].perils.rain[0].threshold = -1;
  assert.equal(changed[1].perils.rain[0].threshold, 64.5);
  assert.equal(weeklyPlanFixtures()[0].perils.rain[0].threshold, 64.5);
  const preview = quote({ declaredDailyEarningsPaise: 0, declaredWeeklyEarningsPaise: 0 });
  assert.equal(preview.effectiveDailyPaise, 0);
  assert.equal(preview.incomeReplacementRatio, null);
  assert.equal(preview.premiumShareOfWeeklyEarnings, null);
  assert.equal(preview.affordabilityWarning, true);
  const zero = quote({ plan: { ...standard, minWeeklyPaise: 0, maxWeeklyPaise: 0 } });
  assert.equal(zero.expectedLossRatio, null);
  assert.equal(zero.benefitToPremiumRatio, null);
  assert.throws(() => quote({ month: 0 }), /Invalid month/);
  assert.throws(
    () => quote({ declaredDailyEarningsPaise: NaN }),
    /Invalid declared daily earnings/,
  );
});

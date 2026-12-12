import { CITIES } from '../domain/cities.js';

// Illustrative, not actuarially certified. These are inputs for the independent
// weekly preview catalogue, not terms applied to existing policies or payouts.
const paise = (rupees) => rupees * 100;
const tier = (id, threshold, multiplierBps) => ({ id, threshold, multiplierBps });
const rain = () => [tier('T1', 64.5, 6000), tier('T2', 115.5, 8000), tier('T3', 204.5, 10_000)];
const heat = () => [tier('T1', 42, 5000), tier('T2', 44, 7500), tier('T3', 46, 10_000)];
const aqi = () => [tier('T1', 401, 6000), tier('T2', 451, 10_000)];

export function weeklyPlanFixtures() {
  const plan = (
    code,
    name,
    daily,
    wait,
    weekly,
    annual,
    min,
    max,
    perils,
    recommended = false,
  ) => ({
    code,
    name,
    recommended,
    termDays: 7,
    autoRenew: true,
    firstWaitHours: wait,
    dailyBenefitPaise: paise(daily),
    weeklyLimitPaise: paise(weekly),
    annualLimitPaise: paise(annual),
    minWeeklyPaise: paise(min),
    maxWeeklyPaise: paise(max),
    perils,
    exclusions: [
      'Perils not listed in the plan and readings below its trigger thresholds.',
      'Forecasts, unverified readings, and events during the first waiting period.',
      'Additional payouts for the same peril on the same IST day.',
      'Amounts beyond the weekly or rolling annual benefit limit.',
    ],
  });
  return [
    plan('lite', 'Lite', 250, 72, 500, 5000, 19, 49, { rain: rain(), heat: heat() }),
    plan(
      'standard',
      'Standard',
      400,
      48,
      1200,
      12_000,
      39,
      99,
      { rain: rain(), heat: heat(), aqi: aqi() },
      true,
    ),
    plan('plus', 'Plus', 600, 24, 3000, 24_000, 69, 179, {
      rain: [tier('T0', 50, 4000), ...rain()],
      heat: [tier('T0', 41, 4000), ...heat()],
      aqi: aqi(),
    }),
  ];
}

// User-supplied rough trigger frequencies, not observations. Use the same
// unsourced estimates for all tiers of plan when archive calibration is absent;
// in particular, they do not estimate extra Plus T0 days. Multipliers in the
// example pricing fixture and uniform seasonality are also assumptions.
const fallbackDays = {
  Mumbai: { rain: 9, heat: 0.5, aqi: 0.5 },
  Delhi: { rain: 2, heat: 12, aqi: 8 },
  Bengaluru: { rain: 3, heat: 0, aqi: 0 },
  Chennai: { rain: 6, heat: 3, aqi: 0 },
};
const assumedTierMultiplierBps = { rain: 7500, heat: 7000, aqi: 8000 };

export function weeklyPricingSettings() {
  return {
    key: 'weekly-demo-v1',
    weeksPerYear: 52,
    targetLossRatioBps: 6500,
    occupationFactorBps: {
      two_wheeler_delivery: 10_000,
      cycle_courier: 11_000,
      four_wheeler_cab: 9000,
    },
    seasonMin: 0.3,
    seasonMax: 2.5,
    seasonPriorDays: 6,
    claimFreeBlockWeeks: 4,
    noClaimStepBps: 500,
    noClaimCapBps: 1500,
    prepayDiscountBps: { 1: 0, 4: 500, 12: 1000 },
    incomeCapBps: 7000,
    affordabilityBps: 300,
    calibration: { years: 5, minCoverage: 0.95, archiveLagDays: 7, averageYearDays: 365.2425 },
    fallback: Object.fromEntries(
      CITIES.map((city) => [
        city,
        Object.fromEntries(
          Object.entries(fallbackDays[city]).map(([type, triggerDaysPerYear]) => [
            type,
            {
              triggerDaysPerYear,
              avgTierMultiplierBps: assumedTierMultiplierBps[type],
              monthlyShares: Array(12).fill(1 / 12),
              source: 'assumption',
            },
          ]),
        ),
      ]),
    ),
  };
}

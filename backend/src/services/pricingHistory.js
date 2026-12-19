import { CITIES, isWorkArea } from '../domain/cities.js';
import { PricingHistory } from '../models/PricingHistory.js';
import { calculatePreviewBenefit, calculateWeeklyQuote, lookupTier } from './pricingService.js';
import { modelAqi } from '../weather/cpcbAqi.js';
import { createJsonRequest, ProviderError } from '../weather/http.js';
import { createOpenMeteoClient, heatMin, rainTotal } from '../weather/openMeteoClient.js';
import { DAY_MS, HOUR_MS, istDay, istDayStart, windowForEnd } from '../weather/windows.js';

const TYPES = ['rain', 'heat', 'aqi'];
const SOURCE = Object.freeze({
  rain: 'open-meteo-archive',
  heat: 'open-meteo-archive',
  aqi: 'open-meteo-cams',
});
// CAMS global coverage advertised from August 2022, not five years for India in 2026.
// Coverage is measured from non-null rows, not inferred from that advertised start.
const CAMS_FIRST_MONTH = '2022-08-01';
const HALF_YEAR_CHUNK = 183;
const HEAT_HOURS = 3;
export const BACKTEST_LABEL = 'Hypothetical, based on historical weather, simulated';
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const noData = (reason, coverage) => ({ available: false, reason, ...(coverage && { coverage }) });

// Calendar arithmetic with explicit clamping for e.g. a Feb 29 start date.
function shiftMonth(day, count) {
  const [year, month, date] = day.split('-').map(Number);
  const base = new Date(Date.UTC(year, month - 1 + count, 1));
  const daysInMonth = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0),
  ).getUTCDate();
  base.setUTCDate(Math.min(date, daysInMonth));
  return base.toISOString().slice(0, 10);
}
const monthOf = (day) => Number(day.slice(5, 7));
const covers = (plan, type) => Array.isArray(plan.perils?.[type]) && plan.perils[type].length > 0;
const complete = (row, type) =>
  type === 'heat'
    ? row.heat?.length === 24 / HEAT_HOURS && row.heat.every(Number.isFinite)
    : Number.isFinite(row[type]);
const countDays = (rows, type) => rows.reduce((n, row) => n + Number(complete(row, type)), 0);

async function collectRange(client, endpoint, query, signal, notify, locations) {
  try {
    const rows = await client[endpoint](query, { signal, locations });
    if (!(rows instanceof Map)) throw new ProviderError('INVALID_RESPONSE');
    return rows;
  } catch (error) {
    if (signal?.aborted) throw error;
    notify({
      type: 'archive-provider-unavailable',
      endpoint,
      ...query,
      reason: error instanceof ProviderError ? error.code : 'PROVIDER_ERROR',
    });
    return new Map();
  }
}

/** Fetch, validate and aggregate source data without touching a database or an Event. */
export async function collectPricingHistory({
  settings,
  client = createOpenMeteoClient(createJsonRequest()),
  nowMs = Date.now(),
  signal,
  notify = () => {},
  locations = CITIES,
  chunkDays = HALF_YEAR_CHUNK,
}) {
  const { years, archiveLagDays } = settings.calibration;
  if (
    !Number.isInteger(years) ||
    years < 5 ||
    years > 10 ||
    !Number.isInteger(archiveLagDays) ||
    archiveLagDays < 0 ||
    archiveLagDays > 30
  )
    throw new TypeError('Invalid calibration years or archive lag.');
  if (!Number.isInteger(chunkDays) || chunkDays < 1 || chunkDays > 366)
    throw new TypeError('Invalid archive chunk size.');
  const end = istDayStart(istDay(nowMs)) - archiveLagDays * DAY_MS;
  const to = istDay(end),
    from = shiftMonth(to, -12 * years),
    start = istDayStart(from);
  const collected = locations.map((city) => ({
    city,
    from,
    to,
    years,
    source: SOURCE,
    calibratedAt: new Date(nowMs),
    records: [],
  }));
  for (let lo = start; lo < end; lo += chunkDays * DAY_MS) {
    if (signal?.aborted) throw new Error('Calibration cancelled.');
    const hi = Math.min(lo + chunkDays * DAY_MS, end);
    // The first requested UTC date is the day before the first IST civil date.
    const query = { start_date: utcDay(lo), end_date: utcDay(hi) };
    const archive = await collectRange(client, 'archive', query, signal, notify, locations);
    const air =
      query.end_date >= CAMS_FIRST_MONTH
        ? await collectRange(
            client,
            'air',
            {
              ...query,
              start_date: query.start_date < CAMS_FIRST_MONTH ? CAMS_FIRST_MONTH : query.start_date,
            },
            signal,
            notify,
            locations,
          )
        : new Map();
    for (const entry of collected) {
      const weather = archive.get(entry.city),
        particles = air.get(entry.city);
      const startIndex = entry.records.length;
      for (let cursor = lo; cursor < hi; cursor += DAY_MS) {
        const daily = windowForEnd(cursor + DAY_MS, 24);
        const heat = Array.from({ length: 24 / HEAT_HOURS }, (_, i) =>
          heatMin(weather, windowForEnd(cursor + (i + 1) * HEAT_HOURS * HOUR_MS, HEAT_HOURS)),
        );
        entry.records.push({
          day: istDay(cursor),
          rain: rainTotal(weather, daily),
          heat,
          aqi: modelAqi(particles, daily),
        });
      }
      const added = entry.records.slice(startIndex);
      for (const peril of TYPES) {
        const skippedDays = added.length - countDays(added, peril);
        if (skippedDays)
          notify({
            type: 'archive-missing-days',
            city: entry.city,
            peril,
            from: istDay(lo),
            to: istDay(hi),
            skippedDays,
          });
      }
    }
  }
  for (const entry of collected)
    entry.validDays = Object.fromEntries(
      TYPES.map((type) => [type, countDays(entry.records, type)]),
    );
  return collected;
}

export async function loadPricingHistory(city) {
  if (!isWorkArea(city)) throw new TypeError('Unsupported archive city.');
  return PricingHistory.findOne({ city }).lean();
}

export async function savePricingHistory(entries) {
  const saved = [];
  for (const entry of entries) {
    if (!Object.values(entry.validDays).some((n) => n > 0)) {
      saved.push({ city: entry.city, updated: false });
      continue;
    }
    // Validate dates and observed counts before the atomic per-city replacement.
    const snapshot = new PricingHistory(entry);
    await snapshot.validate();
    const replacement = snapshot.toObject();
    delete replacement._id;
    await PricingHistory.replaceOne({ city: entry.city }, replacement, {
      upsert: true,
      runValidators: true,
    });
    saved.push({ city: entry.city, updated: true });
  }
  return saved;
}

function datedRows(history, from, to) {
  const distinct = new Map();
  for (const row of history?.records ?? []) {
    if (row?.day >= from && row.day < to && !distinct.has(row.day)) distinct.set(row.day, row);
  }
  return [...distinct.values()];
}

function firstTier(plan, type, row) {
  if (type !== 'heat') return lookupTier(plan, type, row[type]);
  for (const value of row.heat) {
    const tier = lookupTier(plan, type, value);
    if (tier) return tier;
  }
  return null;
}

/** Apply each plan's own bands to the persisted city/peril windows. */
export function risksForPlan(plan, city, settings, history) {
  const minimumYears = settings.calibration.years;
  const minCoverage = settings.calibration.minCoverage;
  const from = history?.to && shiftMonth(history.to, -12 * minimumYears);
  const span = from ? (istDayStart(history.to) - istDayStart(from)) / DAY_MS : 0;
  const historyRows = from && history.city === city ? datedRows(history, from, history.to) : [];
  return Object.fromEntries(
    TYPES.filter((type) => covers(plan, type)).map((type) => {
      const observed = historyRows.filter((row) => complete(row, type));
      const coverage = span ? observed.length / span : 0;
      const observedYears = observed.length / settings.calibration.averageYearDays;
      if (
        !history ||
        history.from > from ||
        history.years < minimumYears ||
        coverage < minCoverage
      ) {
        // For an uncalibrated location show a clearly provisional stress estimate.
        const assumption = settings.fallback[city]?.[type] ?? {
          triggerDaysPerYear: Math.max(
            ...Object.values(settings.fallback).map((x) => x[type].triggerDaysPerYear),
          ),
          avgTierMultiplierBps: Math.max(...plan.perils[type].map((b) => b.multiplierBps)),
          monthlyShares: Array(12).fill(1 / 12),
        };
        return [
          type,
          {
            ...assumption,
            source: 'assumption',
            years: 0,
            calibratedAt: null,
            validDays: observed.length,
            coverage,
            observedYears,
          },
        ];
      }
      const months = Array(12).fill(0);
      let hitCount = 0,
        bandSum = 0;
      for (const row of observed) {
        const tier = firstTier(plan, type, row);
        if (!tier) continue;
        hitCount++;
        bandSum += tier.multiplierBps;
        months[monthOf(row.day) - 1]++;
      }
      const prior = settings.seasonPriorDays;
      const monthlyShares =
        hitCount + prior > 0
          ? months.map((n) => (n + prior / 12) / (hitCount + prior))
          : months.map(() => 1 / 12);
      return [
        type,
        {
          triggerDaysPerYear: hitCount / observedYears,
          avgTierMultiplierBps: hitCount ? Math.round(bandSum / hitCount) : 0,
          monthlyShares,
          source: SOURCE[type],
          years: minimumYears,
          calibratedAt: history.calibratedAt,
          validDays: observed.length,
          coverage,
          observedYears,
        },
      ];
    }),
  );
}

const BACKTEST_MONTHS = 12;
function forDay(row) {
  if (!row) return [];
  const day = istDayStart(row.day);
  const close = day + DAY_MS;
  const heat = (row.heat ?? []).flatMap((value, i) =>
    Number.isFinite(value)
      ? [{ type: 'heat', value, when: day + (i + 1) * HEAT_HOURS * HOUR_MS }]
      : [],
  );
  // Keep an explicit, deterministic tie order: closing heat block, then rain,
  // then PM-AQI at midnight. This can affect which peril consumes a shared cap.
  if (Number.isFinite(row.rain)) heat.push({ type: 'rain', value: row.rain, when: close });
  if (Number.isFinite(row.aqi)) heat.push({ type: 'aqi', value: row.aqi, when: close });
  return heat;
}

export function previousYearInstant(ms) {
  const day = istDay(ms);
  const timeOfDay = ms - istDayStart(day);
  return istDayStart(shiftMonth(day, -BACKTEST_MONTHS)) + timeOfDay;
}

/** Non-mutating preview; uses the same proposed engine as the benefit calculator. */
export function buildPricingBacktest({
  plan,
  city,
  settings,
  history,
  riskByPeril = risksForPlan(plan, city, settings, history),
  occupation,
  termWeeks = 1,
  claimFreeWeeks = 0,
  declaredDailyEarningsPaise = null,
  declaredWeeklyEarningsPaise = null,
}) {
  const to = history?.to;
  if (!to || history.city !== city)
    return noData('No historical observations are stored for this city.');
  const from = shiftMonth(to, -BACKTEST_MONTHS);
  const policyStartMs = istDayStart(from),
    end = istDayStart(to);
  const expectedDays = (end - policyStartMs) / DAY_MS;
  const rows = datedRows(history, from, to);
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const types = TYPES.filter((type) => covers(plan, type));
  const validDays = Object.fromEntries(types.map((type) => [type, countDays(rows, type)]));
  const coverage = { expectedDays, validDays };
  if (
    !types.length ||
    Object.values(validDays).some((n) => n / expectedDays < settings.calibration.minCoverage)
  )
    return noData(
      'There are not enough historical windows for every peril in this plan.',
      coverage,
    );
  const partial = Object.values(validDays).some((n) => n < expectedDays);
  const months = new Map();
  function monthly(day) {
    const month = day.slice(0, 7);
    if (!months.has(month)) months.set(month, { month, paidPaise: 0, premiumPaise: 0 });
    return months.get(month);
  }

  let totalPaidPaise = 0,
    totalPremiumPaise = 0;
  let paidRollingYearPaise = 0,
    expired = 0;
  const ledger = [];
  const weekMs = plan.termDays * DAY_MS;
  for (let weekStart = policyStartMs; weekStart < end; weekStart += weekMs) {
    const weekEnd = Math.min(weekStart + weekMs, end),
      firstDay = istDay(weekStart);
    const quote = calculateWeeklyQuote({
      plan,
      settings,
      city,
      occupation,
      termWeeks,
      claimFreeWeeks,
      declaredDailyEarningsPaise,
      declaredWeeklyEarningsPaise,
      riskByPeril,
      month: monthOf(firstDay),
    });
    const weeklyPaise = quote.finalWeeklyPaise;
    if (!Number.isSafeInteger(weeklyPaise) || weeklyPaise < 0)
      throw new TypeError('Invalid weekly premium for replay.');
    // Hypothetical charge booked at the week's start. Only the final partial
    // week is prorated by days in the requested 12-month interval.
    const premiumPaise = Math.round((weeklyPaise * (weekEnd - weekStart)) / weekMs);
    monthly(firstDay).premiumPaise += premiumPaise;
    totalPremiumPaise += premiumPaise;
    let paidThisWeekPaise = 0,
      completeWeek = true;
    for (let dayStart = weekStart; dayStart < weekEnd; dayStart += DAY_MS) {
      const day = istDay(dayStart),
        row = byDay.get(day);
      const paidToday = new Set();
      let paidTodayPaise = 0;
      const bucket = monthly(day);
      if (!row || types.some((type) => !complete(row, type))) completeWeek = false;
      for (const { type, value, when } of forDay(row)) {
        if (!types.includes(type) || paidToday.has(type)) continue;
        // A midnight close is counted in the IST date whose window just ended.
        const attributedTime = when - 1;
        const cutoff = previousYearInstant(attributedTime);
        while (expired < ledger.length && ledger[expired].when <= cutoff) {
          paidRollingYearPaise -= ledger[expired].amountPaise;
          expired++;
        }
        const result = calculatePreviewBenefit({
          plan,
          settings,
          paidTodayPaise,
          event: {
            type,
            value,
            durationHours: type === 'heat' ? HEAT_HOURS : 24,
            timestamp: new Date(when).toISOString(),
          },
          policyStartMs,
          paidThisWeekPaise,
          paidRollingYearPaise,
          alreadyPaidPerilDay: paidToday.has(type),
          declaredDailyEarningsPaise,
        });
        const amountPaise = result.amountPaise;
        if (!(amountPaise > 0)) continue;
        paidToday.add(type);
        paidTodayPaise += amountPaise;
        ledger.push({ when: attributedTime, amountPaise });
        paidThisWeekPaise += amountPaise;
        paidRollingYearPaise += amountPaise;
        totalPaidPaise += amountPaise;
        bucket.paidPaise += amountPaise;
      }
    }
    // Never grant a new claim-free week for an incomplete set of readings.
    claimFreeWeeks =
      paidThisWeekPaise === 0 && completeWeek && weekEnd - weekStart === weekMs
        ? claimFreeWeeks + 1
        : 0;
  }
  return {
    available: true,
    partial,
    from,
    to,
    label: BACKTEST_LABEL,
    totalPaidPaise,
    totalPremiumPaise,
    netPaise: totalPaidPaise - totalPremiumPaise,
    months: [...months.values()],
    coverage,
  };
}

import { User } from '../models/User.js';
import { monitoredAreas } from './workAreas.js';
import { Policy, policyDTO } from '../models/Policy.js';

import { expireOwnIfDue } from './policies.js';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { CITIES } from '../domain/cities.js';
import { weeklyPlanFixtures, weeklyPricingSettings } from '../fixtures/weeklyPricing.js';
import {
  PricingSettings,
  loadWeeklyPricingSettings,
  weeklyPricingSettingsSchema,
} from '../models/PricingSettings.js';
import {
  WeeklyPlan,
  WeeklyPlanRevision,
  pickWeeklyTerms,
  weeklyPlanDTO,
} from '../models/WeeklyPlan.js';
import { ApiError } from '../utils/api.js';
import { transaction } from '../utils/transaction.js';
import { OCCUPATION_NAMES, TERM_WEEKS, WATCH_OCCUPATION } from '../validation/pricing.js';
import { istDay } from '../weather/windows.js';
import { appendAudit } from './audit.js';
import { allow, missing, page, needProfile } from './plans.js';
import { buildPricingBacktest, loadPricingHistory, risksForPlan } from './pricingHistory.js';
import { calculateWeeklyQuote } from './pricingService.js';

const notice =
  'Illustrative pricing for a technology prototype. Not insurance, not a licensed product. No real money is charged or paid. Illustrative, not actuarially certified.';
const currentMonth = (now = Date.now()) => Number(istDay(now).slice(5, 7));
const planNotFound = () => missing('Available weekly preview plan');
const fixedId = (label) =>
  new mongoose.Types.ObjectId(
    createHash('sha256').update(`zylocover:weekly-preview:v1:${label}`).digest('hex').slice(0, 24),
  );

async function recordVersion(p, actorId, action, session) {
  await new WeeklyPlanRevision({
    ...pickWeeklyTerms(p),
    planId: p._id,
    active: p.active,
    version: p.version,
  }).save({ session });
  await appendAudit(
    {
      actorId,
      action,
      entityType: 'weeklyPlan',
      entityId: p._id,
      details: { code: p.code, version: p.version, active: p.active, previewOnly: true },
    },
    session,
  );
}

export const initWeeklyPricing = () =>
  Promise.all([WeeklyPlan.init(), WeeklyPlanRevision.init(), PricingSettings.init()]);
export async function seedWeeklyPricing(session) {
  const data = weeklyPricingSettingsSchema.parse(weeklyPricingSettings());
  const settingsId = fixedId(`settings:${data.key}`);
  const settings = await PricingSettings.findOne({ $or: [{ _id: settingsId }, { key: data.key }] })
    .session(session)
    .lean();
  if (settings && (!settings._id.equals(settingsId) || settings.key !== data.key))
    throw new Error('Reserved preview settings identity is already in use.');
  if (!settings) await new PricingSettings({ ...data, _id: settingsId }).save({ session });
  for (const terms of weeklyPlanFixtures()) {
    const id = fixedId(`plan:${terms.code}`);
    const existing = await WeeklyPlan.findOne({ $or: [{ _id: id }, { code: terms.code }] })
      .session(session)
      .lean();
    if (existing && (!existing._id.equals(id) || existing.code !== terms.code))
      throw new Error('Reserved weekly preview plan identity is already in use.');
    if (existing) continue;
    const plan = await new WeeklyPlan({ ...terms, _id: id, version: 1, active: true }).save({
      session,
    });
    await recordVersion(plan, null, 'weeklyPlan.seeded', session);
  }
}

export async function listWeeklyPlans(actor, query, asAdmin = false) {
  allow(actor, ...(asAdmin ? ['admin'] : ['worker', 'admin']));
  const listed = await page(
    WeeklyPlan,
    asAdmin ? {} : { active: true },
    { code: 1 },
    query,
    weeklyPlanDTO,
  );
  if (asAdmin) return listed;
  const settings = await loadWeeklyPricingSettings({ allowMissing: true });
  return {
    data: {
      mode: 'preview',
      plans: listed.data,
      occupations: Object.entries(OCCUPATION_NAMES)
        .filter(([key]) => settings && Object.hasOwn(settings.occupationFactorBps, key))
        .map(([value, label]) => ({ value, label })),
      terms: TERM_WEEKS.filter(
        (weeks) => settings && Object.hasOwn(settings.prepayDiscountBps, weeks),
      ),
      notice,
    },
    meta: listed.meta,
  };
}

export async function createWeeklyPlan(actor, terms) {
  allow(actor, 'admin');
  return transaction(async (session) => {
    const plan = await new WeeklyPlan({ ...terms, active: true, version: 1 }).save({ session });
    await recordVersion(plan, actor._id, 'weeklyPlan.created', session);
    return weeklyPlanDTO(plan);
  });
}

export async function changeWeeklyPlan(actor, id, edit) {
  allow(actor, 'admin');
  return transaction(async (session) => {
    const plan = await WeeklyPlan.findById(id).session(session);
    if (!plan) throw planNotFound();
    if (!plan.active) {
      if (edit)
        throw new ApiError(409, 'PLAN_ARCHIVED', 'Archived weekly preview plans cannot be edited.');
      return weeklyPlanDTO(plan);
    }
    if (edit) {
      if (plan.version !== edit.version)
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          'The weekly preview plan changed. Reload before saving.',
        );
      if (plan.code !== edit.code)
        throw new ApiError(409, 'PLAN_CODE_IMMUTABLE', 'A published plan code cannot be changed.');
      plan.set(pickWeeklyTerms(edit));
    } else {
      plan.active = false;
    }
    plan.version += 1;
    await plan.save({ session });
    await recordVersion(
      plan,
      actor._id,
      edit ? 'weeklyPlan.revised' : 'weeklyPlan.archived',
      session,
    );
    return weeklyPlanDTO(plan);
  });
}

export async function listWeeklyRevisions(actor, id, query) {
  allow(actor, 'admin');
  if (!(await WeeklyPlan.exists({ _id: id }))) throw planNotFound();
  return page(
    WeeklyPlanRevision,
    { planId: id },
    { version: -1 },
    query,
    ({ _id, planId, createdAt, ...record }) => ({
      ...weeklyPlanDTO({ ...record, _id: planId }),
      revisionId: String(_id),
      recordedAt: createdAt,
    }),
  );
}

async function previewContext(actor, input) {
  allow(actor, 'worker', 'admin');
  const { planId, ...options } = input;
  const plan = await WeeklyPlan.findOne({ _id: planId, active: true }).lean();
  if (!plan) throw planNotFound();
  const [settings, history] = await Promise.all([
    loadWeeklyPricingSettings(),
    loadPricingHistory(options.city),
  ]);
  return { plan: weeklyPlanDTO(plan), settings, history, options };
}

export function screenedQuote(plan, settings, history, options, month) {
  const inputs = {
    ...options,
    plan,
    settings,
    month,
    riskByPeril: risksForPlan(plan, options.city, settings, history),
  };
  const quote = calculateWeeklyQuote(inputs);
  const stress = buildPricingBacktest({ ...inputs, history });
  const replayLossRatio =
    stress.available && stress.totalPremiumPaise > 0
      ? stress.totalPaidPaise / stress.totalPremiumPaise
      : null;
  return {
    ...quote,
    needsCalibration:
      !CITIES.includes(options.city) &&
      quote.perils.some((p) => p.type !== 'aqi' && p.source === 'assumption'),
    incomeCapBps: settings.incomeCapBps,
    replayLossRatio,
    underpriced: quote.underpriced || replayLossRatio > 1,
  };
}

export async function priceQuote(actor, input) {
  const { plan, settings, history, options } = await previewContext(actor, input);
  const month = currentMonth();
  const quote = screenedQuote(plan, settings, history, options, month);
  let suggestion = null;
  if (quote.affordabilityWarning) {
    // Sorted stable tie-break; this streams only when the worker entered earnings
    // and a warning applies. No personal inputs or estimates are written to DB.
    const alternatives = WeeklyPlan.find({
      active: true,
      code: { $ne: plan.code },
      minWeeklyPaise: { $lte: plan.maxWeeklyPaise },
    })
      .sort({ code: 1 })
      .lean()
      .cursor();
    for await (const other of alternatives) {
      const price = screenedQuote(other, settings, history, options, month).finalWeeklyPaise;
      if (price < quote.finalWeeklyPaise && (!suggestion || price < suggestion.finalWeeklyPaise))
        suggestion = { planId: String(other._id), planName: other.name, finalWeeklyPaise: price };
    }
  }
  return { mode: 'preview', plan, quote, suggestion, notice };
}

export async function priceBacktest(actor, input) {
  const { plan, settings, history, options } = await previewContext(actor, input);
  return buildPricingBacktest({
    ...options,
    plan,
    settings,
    history,
    riskByPeril: risksForPlan(plan, options.city, settings, history),
  });
}

export async function lossRatioWatch(actor, query) {
  allow(actor, 'admin');
  const { data: plans, meta } = await page(
    WeeklyPlan,
    { active: true },
    { code: 1 },
    query,
    weeklyPlanDTO,
  );
  // Bound history reads and replay CPU even with thousands of active work areas.
  const monitored = await monitoredAreas();
  const areaPage = query.areaPage ?? 1;
  const areaPages = Math.ceil(monitored.length / 8);
  const locations = monitored.slice((areaPage - 1) * 8, areaPage * 8);
  const [settings, histories] = await Promise.all([
    loadWeeklyPricingSettings({ allowMissing: true }),
    Promise.all(locations.map(loadPricingHistory)),
  ]);
  const month = currentMonth();
  const rows = settings
    ? plans.flatMap((plan) =>
        locations.map((city, i) => {
          const quote = screenedQuote(
            plan,
            settings,
            histories[i],
            { city, occupation: WATCH_OCCUPATION, termWeeks: 1 },
            month,
          );
          return {
            planId: plan.id,
            planName: plan.name,
            city,
            weeklyPremiumPaise: quote.finalWeeklyPaise,
            expectedWeeklyLossPaise: quote.expectedWeeklyLossPaise,
            expectedLossRatio: quote.expectedLossRatio,
            underpriced: quote.underpriced,
            replayLossRatio: quote.replayLossRatio,
            assumptionPerils: quote.perils
              .filter(({ source }) => source === 'assumption')
              .map(({ type }) => type),
            riskSources: Object.fromEntries(quote.perils.map(({ type, source }) => [type, source])),
          };
        }),
      )
    : [];
  const calibration = locations.map((city, i) => {
    const h = histories[i];
    return {
      city,
      calibratedAt: h?.calibratedAt ?? null,
      years: h?.years ?? 0,
      source: h ? 'open-meteo-historical' : 'assumption',
      validDays: h?.validDays ?? null,
    };
  });
  return {
    data: {
      rows,
      calibration,
      areaPage,
      areaPages,
      month,
      occupation: WATCH_OCCUPATION,
      mode: 'preview',
      notice,
    },
    meta,
  };
}

// Each policy is a single, explicitly purchased week. Keep premium debits
// separate from the immutable payout-credit ledger.
export const PremiumDebit = mongoose.model(
  'PremiumDebit',
  new mongoose.Schema(
    {
      policyId: { type: mongoose.Schema.Types.ObjectId, required: true },
      weekStart: { type: Date, required: true },
      ownerId: { type: mongoose.Schema.Types.ObjectId, required: true },
      amountPaise: { type: Number, min: 1, required: true, validate: Number.isSafeInteger },
    },
    { timestamps: true },
  ).index({ policyId: 1, weekStart: 1 }, { unique: true }),
);
export async function activateWeek(
  actor,
  { version, acceptedPaise, renewWeekly = false, ...input },
) {
  const profile = needProfile(actor);
  const occupation = {
    delivery: 'two_wheeler_delivery',
    courier: 'cycle_courier',
    other: 'four_wheeler_cab',
  }[profile.occupation];
  if (
    profile.city !== input.city ||
    occupation !== input.occupation ||
    input.termWeeks !== 1 ||
    input.claimFreeWeeks ||
    !input.declaredDailyEarningsPaise
  )
    throw new ApiError(
      409,
      'PROFILE_MISMATCH',
      'Use your profile city and matching occupation, daily earnings and one week without discounts.',
    );
  const { plan, quote: q } = await priceQuote(actor, input);
  if (
    version !== plan.version ||
    acceptedPaise !== q.finalWeeklyPaise ||
    q.needsCalibration ||
    q.underpriced ||
    !q.effectiveDailyPaise ||
    q.incomeCapBps > 7000 ||
    !plan.firstWaitHours
  )
    throw new ApiError(
      409,
      'QUOTE_INVALID',
      'Recalculate the quote. Coverage requires a positive wait, benefit and a premium meeting the target loss ratio.',
    );
  await expireOwnIfDue(actor, new Date());
  try {
    return await transaction(async (session) => {
      const now = new Date();
      if (
        q.month !== currentMonth(+now) ||
        !(await WeeklyPlan.exists({ _id: plan.id, version, active: true }).session(session))
      )
        throw new ApiError(409, 'STALE', 'Recalculate this quote.');
      const terms = {
        weekly: pickWeeklyTerms(plan),
        dailyBenefitPaise: q.effectiveDailyPaise,
        perEventLimitPaise: Math.min(q.effectiveDailyPaise, plan.weeklyLimitPaise),
        annualLimitPaise: plan.annualLimitPaise,
        waitingHours: plan.firstWaitHours,
        termDays: 7,
        coveredTypes: q.perils.map((p) => p.type),
        excludedOccupations: [],
        incomePaise: input.declaredDailyEarningsPaise,
        incomeCapBps: q.incomeCapBps,
        expectedLossPaise: q.expectedWeeklyLossPaise,
        targetBps: q.targetLossRatioBps,
        sources: Object.fromEntries(q.perils.map((p) => [p.type, p.source])),
      };
      const policy = await new Policy({
        ownerId: actor._id,
        planId: plan.id,
        status: 'ACTIVE',
        renewWeekly,
        coverageCity: profile.city,
        occupation: profile.occupation,
        startsAt: now,
        endsAt: new Date(+now + 7 * 86400000),
        snapshot: { name: plan.name, version, terms },
        premium: {
          basePremiumPaise: acceptedPaise,
          premiumPaise: acceptedPaise,
          occupationPercent: 100,
          cityPercent: 100,
          tierPercent: 100,
        },
      }).save({ session });
      await new PremiumDebit({
        ownerId: actor._id,
        policyId: policy._id,
        weekStart: now,
        amountPaise: acceptedPaise,
      }).save({ session });
      await appendAudit(
        {
          actorId: actor._id,
          entityType: 'policy',
          entityId: String(policy._id),
          action: 'policy.weekly_activated',
          details: { version, renewWeekly, simulatedDebitPaise: acceptedPaise },
        },
        session,
      );
      return policyDTO(policy);
    });
  } catch (error) {
    if (error.code === 11000)
      throw new ApiError(409, 'ACTIVE_POLICY_EXISTS', 'An active policy already exists.');
    throw error;
  }
}

export async function exposure() {
  return Policy.aggregate([
    { $match: { status: 'ACTIVE', endsAt: { $gt: new Date() } } },
    {
      $group: {
        _id: '$coverageCity',
        workers: { $sum: 1 },
        maxEventPaise: {
          $sum: {
            $max: [
              0,
              {
                $min: [
                  '$snapshot.terms.perEventLimitPaise',
                  {
                    $subtract: [
                      '$snapshot.terms.annualLimitPaise',
                      { $add: ['$paidPaise', '$reservedPaise'] },
                    ],
                  },
                ],
              },
            ],
          },
        },
        reservedPaise: { $sum: '$reservedPaise' },
      },
    },
  ]);
}

const week = 7 * 86400000;
export async function stopRenewal(actor, id) {
  allow(actor, 'worker');
  return transaction(async (session) => {
    const p = await Policy.findOneAndUpdate(
      { _id: id, ownerId: actor._id, status: 'ACTIVE', renewWeekly: true },
      { $set: { renewWeekly: false } },
      { session, returnDocument: 'after' },
    );
    if (!p) throw missing('Renewing policy');
    await appendAudit(
      {
        actorId: actor._id,
        entityType: 'policy',
        entityId: String(id),
        action: 'policy.renewal_stopped',
        details: {},
      },
      session,
    );
    return policyDTO(p);
  });
}

// Confirm the next week before the current term closes. Never backdate a missed purchase.
export async function renewDueWeeks(now = new Date()) {
  const due = Policy.find({
    status: 'ACTIVE',
    renewWeekly: true,
    endsAt: { $gt: now, $lte: new Date(+now + 300000) },
  })
    .lean()
    .cursor();
  for await (const p of due) {
    const terms = p.snapshot.terms;
    const actor = await User.findOne({ _id: p.ownerId, role: 'worker', disabled: false }).lean();
    const plan = await WeeklyPlan.findOne({
      _id: p.planId,
      version: p.snapshot.version,
      active: true,
    }).lean();
    let eligible = false;
    if (
      plan &&
      actor?.profile?.city === p.coverageCity &&
      actor.profile.occupation === p.occupation &&
      +p.endsAt - +p.startsAt < 52 * week
    ) {
      const q = screenedQuote(
        weeklyPlanDTO(plan),
        await loadWeeklyPricingSettings(),
        await loadPricingHistory(p.coverageCity),
        {
          city: p.coverageCity,
          occupation: {
            delivery: 'two_wheeler_delivery',
            courier: 'cycle_courier',
            other: 'four_wheeler_cab',
          }[p.occupation],
          declaredDailyEarningsPaise: terms.incomePaise,
        },
        currentMonth(+p.endsAt),
      );
      eligible =
        !q.needsCalibration &&
        !q.underpriced &&
        q.finalWeeklyPaise === p.premium.premiumPaise &&
        q.incomeCapBps === terms.incomeCapBps &&
        q.effectiveDailyPaise === terms.dailyBenefitPaise;
    }
    await transaction(async (session) => {
      const next = new Date(+p.endsAt + week);
      const changed = await Policy.updateOne(
        { _id: p._id, endsAt: p.endsAt, status: 'ACTIVE', renewWeekly: true },
        {
          $set: eligible
            ? { endsAt: next, renewWeekly: +next - +p.startsAt < 52 * week }
            : { renewWeekly: false },
        },
        { session },
      );
      if (!changed.modifiedCount) return;
      if (eligible)
        await new PremiumDebit({
          ownerId: p.ownerId,
          policyId: p._id,
          weekStart: p.endsAt,
          amountPaise: p.premium.premiumPaise,
        }).save({ session });
      await appendAudit(
        {
          actorId: null,
          entityType: 'policy',
          entityId: String(p._id),
          action: eligible ? 'policy.weekly_renewed' : 'policy.renewal_stopped',
          details: { weekStart: p.endsAt },
        },
        session,
      );
    });
  }
}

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
import { allow, missing, page } from './plans.js';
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

const forPlan = (plan, settings, history, options, month) =>
  calculateWeeklyQuote({
    ...options,
    plan,
    settings,
    month,
    riskByPeril: risksForPlan(plan, options.city, settings, history),
  });

export async function priceQuote(actor, input) {
  const { plan, settings, history, options } = await previewContext(actor, input);
  const month = currentMonth();
  const quote = forPlan(plan, settings, history, options, month);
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
      const price = forPlan(other, settings, history, options, month).finalWeeklyPaise;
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
  const [settings, histories] = await Promise.all([
    loadWeeklyPricingSettings({ allowMissing: true }),
    Promise.all(CITIES.map(loadPricingHistory)),
  ]);
  const month = currentMonth();
  const rows = settings
    ? plans.flatMap((plan) =>
        CITIES.map((city, i) => {
          const quote = forPlan(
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
            assumptionPerils: quote.perils
              .filter(({ source }) => source === 'assumption')
              .map(({ type }) => type),
            riskSources: Object.fromEntries(quote.perils.map(({ type, source }) => [type, source])),
          };
        }),
      )
    : [];
  const calibration = CITIES.map((city, i) => {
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
    data: { rows, calibration, month, occupation: WATCH_OCCUPATION, mode: 'preview', notice },
    meta,
  };
}

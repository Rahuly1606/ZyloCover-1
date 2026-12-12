import { transaction } from '../utils/transaction.js';
import { Plan, PlanRevision, planDTO } from '../models/Plan.js';
import { premiumBreakdown } from '../domain/planTerms.js';
import { ApiError } from '../utils/api.js';
import { appendAudit } from './audit.js';
export function allow(actor, ...roles) {
  if (!actor || actor.disabled || !roles.includes(actor.role))
    throw new ApiError(403, 'FORBIDDEN', 'This action is not available for this account.');
}
export function needProfile(actor) {
  allow(actor, 'worker');
  if (!actor.profile)
    throw new ApiError(409, 'PROFILE_REQUIRED', 'Complete your work profile first.');
  return actor.profile;
}
export function missing(what) {
  return new ApiError(404, 'NOT_FOUND', `${what} not found.`);
}
export async function page(Model, filter, order, { page, limit }, map) {
  const [items, total] = await Promise.all([
    Model.find(filter)
      .sort(order)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Model.countDocuments(filter),
  ]);
  return { data: items.map(map), meta: { page, limit, total } };
}
export function listPlans(actor, query, includeArchived = false) {
  allow(actor, ...(includeArchived ? ['admin'] : ['worker', 'admin']));
  const filter = {};
  if (!includeArchived) filter.active = true;
  else if (query.active !== undefined) filter.active = query.active;
  if (query.type) filter['terms.coveredTypes'] = query.type;
  const orders = {
    premium: { 'terms.basePremiumPaise': 1, _id: 1 },
    name: { name: 1, _id: 1 },
    newest: { createdAt: -1, _id: -1 },
    oldest: { createdAt: 1, _id: 1 },
  };
  return page(Plan, filter, orders[query.sort], query, planDTO);
}
export async function getPlan(actor, id, includeArchived = false) {
  allow(actor, ...(includeArchived ? ['admin'] : ['worker', 'admin']));
  const p = await Plan.findOne({ _id: id, ...(includeArchived ? {} : { active: true }) }).lean();
  if (!p) throw missing('Plan');
  return planDTO(p);
}
// Old immutable snapshots may predate Chennai. Never invent a premium for them.
export function quoteLegacyPlan(terms, profile) {
  if (!Number.isSafeInteger(terms.cityPercent?.[profile.city]))
    throw new ApiError(
      409,
      'CITY_PRICE_UNAVAILABLE',
      'This legacy plan has no price for your city.',
    );
  return premiumBreakdown(terms, profile);
}
export async function estimate(actor, id) {
  const profile = needProfile(actor);
  const p = await getPlan(actor, id);
  return quoteLegacyPlan(p.terms, profile);
}
export async function recordPlanVersion(plan, actorId, action, session) {
  const terms = plan.terms.toObject ? plan.terms.toObject() : plan.terms;
  await new PlanRevision({
    planId: plan._id,
    name: plan.name,
    version: plan.version,
    active: plan.active,
    terms,
  }).save({ session });
  await appendAudit(
    {
      actorId,
      action,
      entityType: 'plan',
      entityId: plan._id,
      details: { version: plan.version, active: plan.active },
    },
    session,
  );
}
export async function createPlan(actor, body) {
  allow(actor, 'admin');
  return transaction(async (session) => {
    const p = await new Plan({ ...body, active: true, version: 1 }).save({ session });
    await recordPlanVersion(p, actor._id, 'plan.created', session);
    return planDTO(p);
  });
}
export async function changePlan(actor, id, edit) {
  allow(actor, 'admin');
  return transaction(async (session) => {
    const p = await Plan.findById(id).session(session);
    if (!p) throw missing('Plan');
    if (!edit && !p.active) return planDTO(p);
    if (edit && !p.active)
      throw new ApiError(
        409,
        'PLAN_ARCHIVED',
        'Archived plans cannot be edited. Create a new offering.',
      );
    if (edit && p.version !== edit.version)
      throw new ApiError(409, 'VERSION_CONFLICT', 'The plan changed. Reload before saving.');
    if (edit) {
      p.name = edit.name;
      p.terms = edit.terms;
    } else {
      p.active = false;
    }
    p.version += 1;
    await p.save({ session });
    await recordPlanVersion(p, actor._id, edit ? 'plan.revised' : 'plan.archived', session);
    return planDTO(p);
  });
}
export async function listRevisions(actor, id, query) {
  allow(actor, 'admin');
  if (!(await Plan.exists({ _id: id }))) throw missing('Plan');
  return page(PlanRevision, { planId: id }, { version: -1 }, query, (r) => ({
    ...planDTO({ ...r, _id: r.planId }),
    recordedAt: r.createdAt,
  }));
}

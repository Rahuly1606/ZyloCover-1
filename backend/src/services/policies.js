import { transaction } from '../utils/transaction.js';
import { Policy, policyDTO } from '../models/Policy.js';
import { Plan } from '../models/Plan.js';
import { ApiError } from '../utils/api.js';
import { allow, missing, needProfile, page, quoteLegacyPlan } from './plans.js';
import { appendAudit } from './audit.js';
const DAY_MS = 86_400_000;
const record = (id, ownerId, action, details, session) =>
  appendAudit({ actorId: ownerId, action, entityType: 'policy', entityId: id, details }, session);
export function draftFields(actor, plan) {
  const { city, occupation } = needProfile(actor);
  const terms = plan.terms.toObject ? plan.terms.toObject() : plan.terms;
  return {
    ownerId: actor._id,
    planId: plan._id,
    coverageCity: city,
    occupation,
    status: 'DRAFT',
    snapshot: { name: plan.name, version: plan.version, terms },
    premium: quoteLegacyPlan(terms, actor.profile),
  };
}
export async function draftPolicy(actor, planId) {
  needProfile(actor);
  return transaction(async (session) => {
    const plan = await Plan.findOne({ _id: planId, active: true }).session(session);
    if (!plan) throw missing('Available plan');
    const p = await new Policy(draftFields(actor, plan)).save({ session });
    await record(
      p._id,
      actor._id,
      'policy.drafted',
      { planId: String(planId), version: p.snapshot.version },
      session,
    );
    return policyDTO(p);
  });
}
export async function expireOwnIfDue(actor, now) {
  // Only one ACTIVE slot exists. Release any elapsed one and record its expiry
  // in a separate committed transaction before reusing the unique-index key.
  const scope = { ownerId: actor._id, status: 'ACTIVE', endsAt: { $lte: now } };
  if (!(await Policy.exists(scope))) return;
  await transaction(async (session) => {
    const p = await Policy.findOneAndUpdate(
      scope,
      { $set: { status: 'EXPIRED' } },
      { session, returnDocument: 'after' },
    );
    if (p) await record(p._id, null, 'policy.expired', { effectiveAt: p.endsAt }, session);
  });
}
export async function listPolicies(actor, q) {
  allow(actor, 'worker');
  await expireOwnIfDue(actor, new Date());
  const filter = { ownerId: actor._id };
  if (q.status) filter.status = q.status;
  const d = q.sort === 'oldest' ? 1 : -1;
  return page(Policy, filter, { createdAt: d, _id: d }, q, policyDTO);
}
export async function getPolicy(actor, id) {
  allow(actor, 'worker');
  await expireOwnIfDue(actor, new Date());
  const p = await Policy.findOne({ _id: id, ownerId: actor._id }).lean();
  if (!p) throw missing('Policy');
  return policyDTO(p);
}
const overlap = () =>
  new ApiError(
    409,
    'ACTIVE_POLICY_EXISTS',
    'End your current coverage before activating another policy.',
  );
export async function activatePolicy(actor, id) {
  needProfile(actor);
  await expireOwnIfDue(actor, new Date());
  try {
    return await transaction(async (session) => {
      const now = new Date();
      const p = await Policy.findOne({ _id: id, ownerId: actor._id }).session(session);
      if (!p) throw missing('Policy');
      if (p.status === 'ACTIVE' && now < p.endsAt) return policyDTO(p);
      if (p.status !== 'DRAFT')
        throw new ApiError(409, 'NOT_DRAFT', 'Only a draft policy can be activated.');
      if (actor.profile.city !== p.coverageCity || actor.profile.occupation !== p.occupation)
        throw new ApiError(
          409,
          'PROFILE_CHANGED',
          'Your work area or occupation changed. Create a new draft.',
        );
      if (!(await Plan.exists({ _id: p.planId, active: true }).session(session)))
        throw new ApiError(409, 'PLAN_ARCHIVED', 'This offering is no longer available.');
      if (await Policy.exists({ ownerId: actor._id, status: 'ACTIVE' }).session(session))
        throw overlap();
      p.startsAt = now;
      p.endsAt = new Date(+now + p.snapshot.terms.termDays * DAY_MS);
      p.status = 'ACTIVE';
      await p.save({ session });
      await record(
        p._id,
        actor._id,
        'policy.activated',
        {
          startsAt: p.startsAt,
          endsAt: p.endsAt,
          version: p.snapshot.version,
          premiumPaise: p.premium.premiumPaise,
        },
        session,
      );
      return policyDTO(p);
    });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.ownerId) throw overlap();
    throw err;
  }
}
export async function cancelPolicy(actor, id) {
  allow(actor, 'worker');
  await expireOwnIfDue(actor, new Date());
  return transaction(async (session) => {
    const now = new Date();
    const p = await Policy.findOne({ _id: id, ownerId: actor._id }).session(session);
    if (!p) throw missing('Policy');
    if (p.status === 'CANCELLED') return policyDTO(p);
    if (p.status !== 'ACTIVE' || now >= p.endsAt)
      throw new ApiError(409, 'NOT_ACTIVE', 'Only current active coverage can be cancelled.');
    p.cancelledAt = now;
    p.status = 'CANCELLED';
    if (p.renewWeekly) p.renewWeekly = false;
    await p.save({ session });
    await record(p._id, actor._id, 'policy.cancelled', { effectiveAt: now }, session);
    return policyDTO(p);
  });
}

// Illustrative synthetic demo terms only. These are data inserted on first run;
// all subsequent estimates, snapshots and evaluations use database documents.
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { Plan, PlanRevision } from '../models/Plan.js';
import { Policy } from '../models/Policy.js';
import { User } from '../models/User.js';
import { Audit } from '../models/Audit.js';
import { recordPlanVersion } from '../services/plans.js';
import { draftFields } from '../services/policies.js';
import { appendAudit } from '../services/audit.js';
const fixedId = (key) =>
  new mongoose.Types.ObjectId(
    createHash('sha256')
      .update('zylocover:demo:coverage:v1:' + key)
      .digest('hex')
      .slice(0, 24),
  );
export function illustrativePlans() {
  const base = {
    basePremiumPaise: 12000,
    dailyBenefitPaise: 60000,
    perEventLimitPaise: 180000,
    annualLimitPaise: 1200000,
    waitingHours: 0,
    termDays: 365,
    tierPercent: 100,
    occupationPercent: { delivery: 100, courier: 105, other: 95 },
    cityPercent: { Mumbai: 110, Delhi: 105, Bengaluru: 100, Chennai: 100 },
    coveredTypes: ['rain', 'heat', 'aqi'],
    rules: {
      rain: { threshold: 64.5, durationHours: 24, severe: 115.6, extreme: 204.5 },
      heat: { threshold: 42, durationHours: 3, severe: 44, extreme: 46 },
      aqi: { threshold: 401, durationHours: 3, severe: 450, extreme: 480 },
    },
    severityPercent: { moderate: 100, severe: 150, extreme: 200 },
    excludedOccupations: [],
  };
  return [
    { key: 'essential', name: 'Shift Essential', terms: base },
    {
      key: 'plus',
      name: 'Shift Plus',
      terms: {
        ...structuredClone(base),
        basePremiumPaise: 18000,
        dailyBenefitPaise: 85000,
        perEventLimitPaise: 300000,
        annualLimitPaise: 2500000,
        tierPercent: 125,
        waitingHours: 24,
      },
    },
  ];
}
export const initCoverageFixtures = () =>
  Promise.all([Plan, PlanRevision, Policy, Audit].map((m) => m.init()));
export async function seedCoverage(session, insertedWorkers) {
  const plans = [];
  for (const def of illustrativePlans()) {
    const id = fixedId('plan:' + def.key);
    let p = await Plan.findById(id).session(session);
    if (p && p.seedKey !== def.key) throw new Error('Reserved plan identity is already in use.');
    if (!p) {
      p = await new Plan({
        _id: id,
        seedKey: def.key,
        name: def.name,
        terms: def.terms,
        version: 1,
        active: true,
      }).save({ session });
      await recordPlanVersion(p, null, 'plan.seeded', session);
    }
    plans.push(p);
  }
  // Seed history only at the initial insertion of these explicitly fictional
  // users. A cancelled/expired/removed demo policy is never resurrected.
  for (const [i, email] of ['mira@zylo.example', 'dev@zylo.example'].entries()) {
    if (!insertedWorkers.has(email) || !plans[i].active) continue;
    const actor = await User.findOne({ email, role: 'worker' }).session(session);
    const startsAt = new Date(Date.now() - 7 * 86400000),
      endsAt = new Date(+startsAt + plans[i].terms.termDays * 86400000);
    const p = await new Policy({
      ...draftFields(actor, plans[i]),
      _id: fixedId('policy:' + email),
      startsAt,
      endsAt,
      status: 'ACTIVE',
    }).save({ session });
    await appendAudit(
      {
        actorId: null,
        action: 'policy.seeded_active',
        entityType: 'policy',
        entityId: p._id,
        details: { synthetic: true, startsAt, endsAt, version: p.snapshot.version },
      },
      session,
    );
  }
}

import { Policy } from '../models/Policy.js';
import { Payout } from '../models/Payout.js';
import { User } from '../models/User.js';
import { Event } from '../models/Event.js';
import { PricingHistory } from '../models/PricingHistory.js';
import { weeklyBalances } from '../domain/weekly.js';
import { previousYearInstant } from './pricingHistory.js';

export async function overview(user, now = new Date()) {
  const ownerId = user._id;
  const policy = await Policy.findOne({
    ownerId,
    status: 'ACTIVE',
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  }).lean();
  const city = policy?.coverageCity ?? user.profile?.city;
  const [archive, reading] = city
    ? await Promise.all([
        PricingHistory.findOne({ city }, 'validDays calibratedAt to').lean(),
        Event.findOne(
          {
            city,
            source: 'live',
            canonical: true,
            verifiedAt: { $ne: null },
            windowEnd: { $lte: now },
          },
          'windowEnd providerId type',
        )
          .sort({ windowEnd: -1 })
          .lean(),
      ])
    : [null, null];
  const result = { now, city, archive, reading, coverage: null };
  if (!policy) return result;
  const t = policy.snapshot.terms;
  const annualRemainingPaise = Math.max(
    0,
    t.annualLimitPaise - policy.paidPaise - policy.reservedPaise,
  );
  const history = t.weekly
    ? await Payout.find(
        {
          ownerId,
          amountPaise: { $gt: 0 },
          weeklyAt: { $gt: new Date(previousYearInstant(+now)), $lte: now },
        },
        'amountPaise weeklyAt weeklyPeril policyId calculation.annualLimitPaise',
      ).lean()
    : [];
  result.coverage = {
    id: policy._id,
    name: policy.snapshot.name,
    ready: new Date(+policy.startsAt + t.waitingHours * 3600000),
    ends: policy.endsAt,
    renew: policy.renewWeekly,
    premium: policy.premium.premiumPaise,
    daily: t.dailyBenefitPaise,
    eventLimit: t.perEventLimitPaise,
    annualRemainingPaise,
    ...(t.weekly
      ? {
          ...weeklyBalances(policy, +now, history, annualRemainingPaise),
          weeklyLimit: t.weekly.weeklyLimitPaise,
        }
      : {}),
  };
  return result;
}

export async function operations() {
  const now = new Date();
  const [workers, active, failed, pending, latest] = await Promise.all([
    User.countDocuments({ role: 'worker', disabled: false }),
    Policy.countDocuments({ status: 'ACTIVE', startsAt: { $lte: now }, endsAt: { $gt: now } }),
    Payout.countDocuments({ status: 'FAILED' }),
    Payout.countDocuments({ status: 'PENDING' }),
    Event.findOne(
      { source: 'live', canonical: true, verifiedAt: { $ne: null }, windowEnd: { $lte: now } },
      'city windowEnd',
    )
      .sort({ windowEnd: -1 })
      .lean(),
  ]);
  return { workers, active, failed, pending, latest };
}

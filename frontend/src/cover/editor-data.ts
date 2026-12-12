import { cities, occupations } from '../account/session';
import {
  eventTypes,
  levels,
  type Plan,
  type Terms,
  type Trigger,
} from './domain';
export type PlanWrite = Pick<Plan, 'name' | 'terms'>;
export const moneyFields = [
  ['basePremiumPaise', 'Base premium'],
  ['dailyBenefitPaise', 'Daily benefit'],
  ['perEventLimitPaise', 'Per-event limit'],
  ['annualLimitPaise', 'Annual limit'],
] as const;
export const ruleFields = [
  ['threshold', 'Minimum trigger'],
  ['durationHours', 'Duration (hours)'],
  ['severe', 'Severe from'],
  ['extreme', 'Extreme from'],
] as const;
function text(f: FormData, k: string) {
  const v = f.get(k);
  return typeof v === 'string' ? v.trim() : '';
}
function numeric(
  f: FormData,
  k: string,
  {
    integer = true,
    min = 0,
    max = Number.MAX_SAFE_INTEGER,
  }: { integer?: boolean; min?: number; max?: number } = {},
) {
  const raw = text(f, k),
    n = Number(raw);
  if (
    !raw ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isSafeInteger(n))
  )
    throw new Error(`Check the value for ${k}.`);
  return n;
}
// Keep INR conversion exact at the paise boundary instead of multiplying a float.
function paise(f: FormData, k: string) {
  const s = text(f, k);
  if (!/^\d+(?:\.\d{1,2})?$/.test(s))
    throw new Error(
      'Use a non-negative rupee amount with at most two decimal places.',
    );
  const [r, d = ''] = s.split('.');
  const n = Number(BigInt(r!) * 100n + BigInt(d.padEnd(2, '0')));
  if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000_000)
    throw new Error('Use a positive amount between ₹0.01 and ₹1,00,00,000.');
  return n;
}
function map<K extends string, V>(
  keys: readonly K[],
  fn: (k: K) => V,
): Record<K, V> {
  return Object.fromEntries(keys.map((k) => [k, fn(k)])) as Record<K, V>;
}
export function readEditor(f: FormData): PlanWrite {
  const name = text(f, 'name');
  if (!name) throw new Error('Enter a plan name.');
  const covered = eventTypes.filter((k) => f.has(`cover-${k}`));
  if (!covered.length)
    throw new Error('Select at least one covered disruption.');
  const rules = map(eventTypes, (k) => {
    const r = map(
      ruleFields.map(([v]) => v),
      (key) =>
        numeric(f, `${k}-${key}`, {
          integer: key === 'durationHours',
          min:
            key === 'durationHours'
              ? k === 'rain'
                ? 24
                : 1
              : k === 'heat'
                ? -60
                : 0,
          max:
            key === 'durationHours'
              ? 24
              : k === 'heat'
                ? 65
                : k === 'rain'
                  ? 3000
                  : 500,
        }),
    ) as Trigger;
    if (r.severe <= r.threshold || r.extreme <= r.severe)
      throw new Error(
        `Check the severity ordering for ${k}: minimum < severe < extreme.`,
      );
    return r;
  });
  const terms: Terms = {
    ...map(
      moneyFields.map(([key]) => key),
      (key) => paise(f, key),
    ),
    waitingHours: numeric(f, 'waitingHours'),
    termDays: numeric(f, 'termDays', { min: 1, max: 365 }),
    tierPercent: numeric(f, 'tierPercent', { min: 1, max: 1000 }),
    occupationPercent: map(occupations, (k) =>
      numeric(f, `occupation-${k}`, { min: 1, max: 1000 }),
    ),
    cityPercent: map(
      cities.filter((k) => k !== 'Chennai' || text(f, `city-${k}`)),
      (k) => numeric(f, `city-${k}`, { min: 1, max: 1000 }),
    ),
    severityPercent: map(levels, (k) =>
      numeric(f, `severity-${k}`, { min: 1, max: 1000 }),
    ),
    coveredTypes: covered,
    rules,
    excludedOccupations: occupations.filter((k) => f.has(`exclude-${k}`)),
  };
  if (terms.waitingHours >= 24 * terms.termDays)
    throw new Error('The waiting period must end before the policy term.');
  if (terms.perEventLimitPaise > terms.annualLimitPaise)
    throw new Error('The per-event limit cannot exceed the annual limit.');
  if (
    terms.severityPercent.moderate > terms.severityPercent.severe ||
    terms.severityPercent.severe > terms.severityPercent.extreme
  )
    throw new Error('Benefit multipliers must not decrease with severity.');
  return { name, terms };
}

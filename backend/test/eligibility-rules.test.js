import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePolicy } from '../src/domain/eligibility.js';
const start = Date.UTC(2025, 6, 1),
  hour = 3_600_000,
  day = 24 * hour;
const at = (n) => new Date(start + n);
const terms = () => ({
  coveredTypes: ['rain', 'heat', 'aqi'],
  waitingHours: 0,
  perEventLimitPaise: 100_000,
  annualLimitPaise: 200_000,
  excludedOccupations: [],
  rules: {
    rain: { threshold: 64.5, severe: 115.6, extreme: 204.5, durationHours: 24 },
    heat: { threshold: 42, severe: 44, extreme: 46, durationHours: 3 },
    aqi: { threshold: 401, severe: 450, extreme: 480, durationHours: 3 },
  },
});
const policy = () => ({
  status: 'ACTIVE',
  startsAt: at(0),
  endsAt: at(20 * day),
  cancelledAt: null,
  snapshot: { terms: terms() },
  coverageCity: 'Mumbai',
  occupation: 'delivery',
  paidPaise: 0,
  reservedPaise: 0,
});
const evt = () => ({
  type: 'rain',
  city: 'Mumbai',
  value: 64.5,
  unit: 'mm',
  durationHours: 24,
  aggregation: 'total',
  source: 'simulated',
  canonical: true,
  windowEnd: at(2 * day),
  verifiedAt: at(2 * day + hour),
  status: 'VERIFIED',
});
const facts = () => ({ hasPayout: false, pairUsedPaise: 0, otherSourceWindow: false });
const codes = [
  'VERIFIED_SUPPORTED',
  'ACTIVE_AFTER_WAIT',
  'COVERAGE_AREA',
  'THRESHOLD_DURATION',
  'NO_EXCLUSION',
  'AVAILABLE_LIMITS',
  'NO_EXISTING_PAYOUT',
];
function check(edit, expected, code, passed = false) {
  const e = evt(),
    p = policy(),
    f = facts();
  edit(e, p, f);
  const x = evaluatePolicy(e, p, f);
  assert.equal(x.outcome, expected);
  assert.deepEqual(
    x.ruleResults.map((r) => r.code),
    codes,
  );
  assert.ok(x.ruleResults.every((r) => r.label && r.reason));
  if (code) assert.equal(x.ruleResults.find((r) => r.code === code).passed, passed);
  return x;
}
const blank = () => {};
test('deterministic, complete ordered decision includes true reasons, exact thresholds and immutable inputs', () => {
  const e = evt(),
    p = policy(),
    f = facts();
  const frozen = structuredClone([e, p, f]);
  const a = evaluatePolicy(e, p, f);
  assert.deepEqual(evaluatePolicy(e, p, f), a);
  assert.deepEqual([e, p, f], frozen);
  assert.equal(a.outcome, 'ELIGIBLE');
  assert.equal(a.severity, 'moderate');
  assert.equal(a.coveredDays, 1);
  assert.equal(a.annualRemainingPaise, 200000);
  assert.equal(a.ruleVersion, 'zylo-eligibility/1');
  assert.ok(a.ruleResults.every((x) => x.passed === true));
  check(blank, 'ELIGIBLE');
});
test('verification and plan support cannot be substituted by measurement or source', () => {
  for (const edit of [
    (e) => (e.verifiedAt = null),
    (e) => (e.status = 'REJECTED'),
    (e) => (e.status = 'RECEIVED'),
    (e) => (e.canonical = false),
    (e, p) => (p.snapshot.terms.coveredTypes = ['heat']),
  ])
    check(edit, 'INELIGIBLE', codes[0]);
  for (const edit of [
    (e) => (e.source = undefined),
    (e, p) => delete p.snapshot.terms.coveredTypes,
    (e, p, f) => delete f.otherSourceWindow,
  ])
    check(edit, 'NEEDS_REVIEW', codes[0], null);
  check((e) => {
    e.status = 'PROCESSED';
    e.source = 'live';
  }, 'ELIGIBLE');
  check((e) => (e.status = 'FAILED'), 'ELIGIBLE');
});
test('as-of half-open interval, inclusive start and waiting boundary, draft, expiry, intervening cancellation', () => {
  check((e, p) => (p.status = 'DRAFT'), 'INELIGIBLE', codes[1]);
  check((e) => (e.windowEnd = at(-1)), 'INELIGIBLE', codes[1]);
  check((e, p) => (e.windowEnd = p.endsAt), 'INELIGIBLE', codes[1]);
  check(
    (e, p) => {
      p.status = 'CANCELLED';
      p.cancelledAt = e.windowEnd;
    },
    'INELIGIBLE',
    codes[1],
  );
  check((e, p) => {
    p.status = 'CANCELLED';
    p.cancelledAt = at(3 * day);
  }, 'ELIGIBLE');
  check((e, p) => (p.status = 'EXPIRED'), 'ELIGIBLE');
  check((e, p) => (p.snapshot.terms.waitingHours = 49), 'INELIGIBLE', codes[1]);
  check((e, p) => (p.snapshot.terms.waitingHours = 48), 'ELIGIBLE');
  check((e, p) => (e.windowEnd = p.startsAt), 'ELIGIBLE');
  for (const edit of [
    (e, p) => (p.startsAt = null),
    (e, p) => (p.endsAt = p.startsAt),
    (e, p) => (p.status = 'CANCELLED'),
    (e, p) => delete p.snapshot.terms.waitingHours,
    (e) => (e.windowEnd = 'invalid'),
  ])
    check(edit, 'NEEDS_REVIEW', codes[1], null);
});
test('location is the snapshot area, not a mutable worker address', () => {
  check((e, p) => (p.coverageCity = 'Delhi'), 'INELIGIBLE', codes[2]);
  check((e) => delete e.city, 'NEEDS_REVIEW', codes[2], null);
});
test('configurable measurement bands, duration and units determine severity for each observation type', () => {
  check((e) => (e.value = 64.499), 'INELIGIBLE', codes[3]);
  check((e, p) => (p.snapshot.terms.rules.rain.threshold = 70), 'INELIGIBLE', codes[3]);
  assert.equal(check((e) => (e.value = 115.6), 'ELIGIBLE').severity, 'severe');
  assert.equal(check((e) => (e.value = 204.5), 'ELIGIBLE').severity, 'extreme');
  const heat = (e) =>
    Object.assign(e, {
      type: 'heat',
      unit: 'C',
      aggregation: 'sustained',
      durationHours: 3,
      value: 42,
    });
  check(heat, 'ELIGIBLE');
  check(
    (e) => {
      heat(e);
      e.durationHours = 2;
    },
    'INELIGIBLE',
    codes[3],
  );
  check(
    (e) => {
      heat(e);
      e.aggregation = 'average24h';
    },
    'INELIGIBLE',
    codes[3],
  );
  const aqi = (e) =>
    Object.assign(e, {
      type: 'aqi',
      unit: 'CPCB_AQI',
      aggregation: 'sustained',
      durationHours: 3,
      value: 401,
    });
  check(aqi, 'ELIGIBLE');
  check(
    (e) => {
      aqi(e);
      e.unit = 'US_AQI';
    },
    'INELIGIBLE',
    codes[3],
  );
  check(
    (e) => {
      aqi(e);
      e.aggregation = 'average24h';
    },
    'INELIGIBLE',
    codes[3],
  );
  check((e) => {
    aqi(e);
    e.aggregation = 'average24h';
    e.durationHours = 24;
  }, 'ELIGIBLE');
  check((e) => (e.aggregation = 'sustained'), 'INELIGIBLE', codes[3]);
  check((e) => (e.durationHours = 12), 'INELIGIBLE', codes[3]);
  for (const edit of [
    (e) => (e.value = NaN),
    (e) => (e.unit = null),
    (e, p) => delete p.snapshot.terms.rules.rain.extreme,
    (e, p) => (p.snapshot.terms.rules.rain.severe = 10),
  ])
    check(edit, 'NEEDS_REVIEW', codes[3], null);
});
test('benefit days round up insured fractions, never include whole days before coverage or waiting', () => {
  const heat = (e) =>
    Object.assign(e, {
      type: 'heat',
      unit: 'C',
      aggregation: 'sustained',
      durationHours: 49,
      value: 46,
      windowEnd: at(4 * day),
    });
  assert.equal(check(heat, 'ELIGIBLE').coveredDays, 3);
  assert.equal(
    check((e, p) => {
      heat(e);
      p.snapshot.terms.waitingHours = 95;
    }, 'ELIGIBLE').coveredDays,
    1,
  );
  assert.equal(
    check((e, p) => {
      heat(e);
      p.snapshot.terms.waitingHours = 97;
    }, 'INELIGIBLE').coveredDays,
    0,
  );
});
test('snapshot exclusions, limits after reservations, exhaustion and an existing payout are independent rules', () => {
  check((e, p) => (p.snapshot.terms.excludedOccupations = ['delivery']), 'INELIGIBLE', codes[4]);
  check((e, p) => (p.occupation = null), 'NEEDS_REVIEW', codes[4], null);
  check(
    (e, p) => {
      p.paidPaise = 180000;
      p.reservedPaise = 20000;
    },
    'INELIGIBLE',
    codes[5],
  );
  check((e, p, f) => (f.pairUsedPaise = 100000), 'INELIGIBLE', codes[5]);
  check((e, p) => (p.snapshot.terms.perEventLimitPaise = 0), 'INELIGIBLE', codes[5]);
  check((e, p) => (p.reservedPaise = -1), 'NEEDS_REVIEW', codes[5], null);
  const x = check((e, p) => {
    p.paidPaise = 180000;
    p.reservedPaise = 19999;
  }, 'ELIGIBLE');
  assert.equal(x.annualRemainingPaise, 1);
  check((e, p, f) => (f.hasPayout = true), 'INELIGIBLE', codes[6]);
  check((e, p, f) => delete f.hasPayout, 'NEEDS_REVIEW', codes[6], null);
});
test('deterministic second-source review never overrides a hard exclusion; missing ledger facts do not authorize', () => {
  const x = check((e, p, f) => (f.otherSourceWindow = true), 'NEEDS_REVIEW', codes[0], null);
  assert.ok(x.reviewReasons.some((r) => r.includes('reconcile')));
  check(
    (e, p, f) => {
      f.otherSourceWindow = true;
      p.coverageCity = 'Delhi';
    },
    'INELIGIBLE',
    codes[2],
  );
  assert.equal(evaluatePolicy(evt(), policy()).outcome, 'NEEDS_REVIEW');
});

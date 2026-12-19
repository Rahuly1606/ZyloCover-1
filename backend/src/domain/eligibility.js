// Pure rules: no current clock, network, DB, worker profile lookup, or model score.
// Use the stored plan and coverage area; later edits to a plan/profile are irrelevant.
export const RULE_VERSION = 'zylo-eligibility/1';
export const OUTCOMES = Object.freeze(['ELIGIBLE', 'INELIGIBLE', 'NEEDS_REVIEW']);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const amount = (n) => Number.isSafeInteger(n) && n >= 0;
const epoch = (v) => (v instanceof Date || typeof v === 'string' ? new Date(v).getTime() : NaN);
const known = (s) => typeof s === 'string' && s.length > 0;
const rule = (code, label, passed, reason) => ({ code, label, passed, reason });
const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = (n) => INR.format(n / 100);

function evidence(event, terms, secondSource) {
  const r = (p, s) => rule('VERIFIED_SUPPORTED', 'Verified, covered observation', p, s);
  if (
    !Number.isFinite(epoch(event.verifiedAt)) ||
    !['VERIFIED', 'FAILED', 'PROCESSED'].includes(event.status) ||
    event.canonical === false
  )
    return r(false, 'This observation does not have a verified receipt.');
  if (!Array.isArray(terms?.coveredTypes) || !known(event.type))
    return r(null, 'The covered event types or observation type are missing.');
  if (!terms.coveredTypes.includes(event.type))
    return r(false, 'This policy version does not cover this type of disruption.');
  if (!['live', 'simulated'].includes(event.source))
    return r(null, 'The observation source is not recorded.');
  if (secondSource === true)
    return r(
      null,
      'Another verified source already recorded this same area, disruption and time window. An operator must reconcile the two observations.',
    );
  if (secondSource !== false) return r(null, 'A check for another verified source is needed.');
  return r(
    true,
    `The ${event.source} observation was verified and its type is covered by the saved plan.`,
  );
}
function interval(event, policy, terms) {
  const r = (p, s) => rule('ACTIVE_AFTER_WAIT', 'Active and past waiting period', p, s);
  if (policy.status === 'DRAFT') return r(false, 'This policy has not been activated.');
  const at = epoch(event.windowEnd),
    start = epoch(policy.startsAt),
    end = epoch(policy.endsAt);
  const cancel = policy.cancelledAt == null ? Infinity : epoch(policy.cancelledAt);
  if (
    !['ACTIVE', 'CANCELLED', 'EXPIRED'].includes(policy.status) ||
    ![at, start, end].every(Number.isFinite) ||
    end <= start ||
    !(cancel >= start) ||
    (policy.status === 'CANCELLED' && !Number.isFinite(cancel)) ||
    !amount(terms?.waitingHours)
  )
    return r(null, 'The saved policy interval or waiting period needs checking.');
  if (at < start) return r(false, 'The observation window ended before this policy started.');
  if (at >= Math.min(end, cancel))
    return r(
      false,
      at >= cancel && cancel <= end
        ? 'The policy had been cancelled by the end of the observation window.'
        : 'The policy had expired by the end of the observation window.',
    );
  const ready = start + terms.waitingHours * HOUR;
  if (!Number.isFinite(ready) || !Number.isFinite(new Date(ready).getTime()))
    return r(null, 'The saved waiting period cannot be evaluated.');
  if (terms.weekly && at - event.durationHours * HOUR < ready)
    return r(false, 'The complete observation must start after the initial wait.');
  if (at < ready)
    return r(
      false,
      `The ${terms.waitingHours}-hour waiting period ended at ${new Date(ready).toISOString()}, after this observation.`,
    );
  return r(true, 'The observation window ended during active coverage, after any waiting period.');
}
function measurement(event, terms) {
  const r = (p, s) => rule('THRESHOLD_DURATION', 'Measurement and duration', p, s);
  const bands = terms?.weekly?.perils[event.type];
  const t = terms?.weekly
    ? { threshold: bands?.[0]?.threshold, durationHours: event.type === 'heat' ? 3 : 24 }
    : terms?.rules?.[event.type];
  if (
    !t ||
    ![t.threshold, event.value].every(Number.isFinite) ||
    (!terms.weekly &&
      !(
        Number.isFinite(t.severe) &&
        Number.isFinite(t.extreme) &&
        t.threshold < t.severe &&
        t.severe < t.extreme
      )) ||
    !Number.isSafeInteger(t.durationHours) ||
    t.durationHours < 1 ||
    !Number.isSafeInteger(event.durationHours) ||
    event.durationHours < 1 ||
    !known(event.unit) ||
    !known(event.aggregation)
  )
    return r(null, 'The reading or saved trigger bands are incomplete.');
  const requiredUnit = { rain: 'mm', heat: 'C', aqi: 'CPCB_AQI' }[event.type];
  if (!requiredUnit || event.unit !== requiredUnit)
    return r(
      false,
      'The measurement unit does not match this trigger. A different AQI scale is not interchangeable.',
    );
  const okWindow =
    event.type === 'rain'
      ? event.aggregation === 'total' && event.durationHours === 24
      : event.aggregation === 'sustained' ||
        (event.type === 'aqi' && event.aggregation === 'average24h' && event.durationHours === 24);
  if (
    terms.weekly &&
    (event.durationHours !== t.durationHours ||
      (event.type === 'aqi' && event.aggregation !== 'average24h'))
  )
    return r(false, 'Weekly coverage requires the calibrated observation window.');
  if (!okWindow)
    return r(false, 'The aggregation or observation window is not valid for this trigger.');
  const unit = { mm: 'mm', C: '°C', CPCB_AQI: 'CPCB AQI' }[event.unit];
  if (event.value < t.threshold)
    return r(false, `${event.value} ${unit} is below the saved trigger of ${t.threshold} ${unit}.`);
  if (event.durationHours < t.durationHours)
    return r(
      false,
      `The ${event.durationHours}-hour observation does not reach the saved ${t.durationHours}-hour duration.`,
    );
  return r(
    true,
    `${event.value} ${unit} meets the ${t.threshold} ${unit} trigger over the qualifying ${event.durationHours}-hour window.`,
  );
}

/** Inputs: verified event, immutable policy, and server-supplied pair/source facts.
 * hasPayout is consulted for ANY recorded payout status; a failed payout must be
 * retried, not authorized again. pairUsedPaise includes committed/reserved amount
 * for that pair. Missing facts mean review, never silent zero. */
export function evaluatePolicy(
  event,
  policy,
  { hasPayout, pairUsedPaise, otherSourceWindow } = {},
) {
  const terms = policy.snapshot?.terms;
  const v = evidence(event, terms, otherSourceWindow),
    a = interval(event, policy, terms);
  const area =
    known(event.city) && known(policy.coverageCity) ? event.city === policy.coverageCity : null;
  const location = rule(
    'COVERAGE_AREA',
    'Covered work area',
    area,
    area === null
      ? 'The observation or policy area is missing.'
      : area
        ? `The observation is in the policy’s saved work area, ${policy.coverageCity}.`
        : `The observation is in ${event.city}; this policy covers ${policy.coverageCity}.`,
  );
  const m = measurement(event, terms);
  const noExclusion =
    Array.isArray(terms?.excludedOccupations) && known(policy.occupation)
      ? !terms.excludedOccupations.includes(policy.occupation)
      : null;
  const exclusion = rule(
    'NO_EXCLUSION',
    'Applicable exclusions',
    noExclusion,
    noExclusion === null
      ? 'The occupation or saved exclusions are missing.'
      : noExclusion
        ? 'No saved occupational exclusion applies.'
        : 'The saved policy excludes this occupation.',
  );
  const balances = [
    terms?.perEventLimitPaise,
    terms?.annualLimitPaise,
    policy.paidPaise,
    policy.reservedPaise,
    pairUsedPaise,
  ];
  const okBalances =
    balances.every(amount) && Number.isSafeInteger(policy.paidPaise + policy.reservedPaise);
  const annualRemainingPaise = okBalances
    ? Math.max(0, terms.annualLimitPaise - policy.paidPaise - policy.reservedPaise)
    : null;
  const perEventRemainingPaise = okBalances
    ? Math.max(0, terms.perEventLimitPaise - pairUsedPaise)
    : null;
  const budget = okBalances ? perEventRemainingPaise > 0 && annualRemainingPaise > 0 : null;
  const limits = rule(
    'AVAILABLE_LIMITS',
    'Remaining simulated limits',
    budget,
    budget === null
      ? 'The saved limits or ledger balances need checking.'
      : `Available at evaluation: ${money(perEventRemainingPaise)} for this event and ${money(annualRemainingPaise)} for this policy year, after reservations.`,
  );
  const fresh = typeof hasPayout === 'boolean' ? !hasPayout : null;
  const duplicate = rule(
    'NO_EXISTING_PAYOUT',
    'No existing payout',
    fresh,
    fresh === null
      ? 'The payment record for this policy and event needs checking.'
      : fresh
        ? 'No payout was recorded for this policy and event at evaluation.'
        : 'A payout record already exists for this policy and event. Do not create another.',
  );
  const ruleResults = [v, a, location, m, exclusion, limits, duplicate];
  const reviewReasons = ruleResults.filter((x) => x.passed === null).map((x) => x.reason);
  const outcome = ruleResults.some((x) => x.passed === false)
    ? 'INELIGIBLE'
    : reviewReasons.length
      ? 'NEEDS_REVIEW'
      : 'ELIGIBLE';
  const tier = terms?.rules?.[event.type];
  const band = terms?.weekly?.perils[event.type]?.findLast((b) => event.value >= b.threshold);
  const severity =
    band && m.passed
      ? { T0: 'moderate', T1: 'moderate', T2: 'severe', T3: 'extreme' }[band.id]
      : m.passed === true
        ? event.value >= tier.extreme
          ? 'extreme'
          : event.value >= tier.severe
            ? 'severe'
            : 'moderate'
        : null;
  // Trigger instant = inclusive end of observed data, compared to the policy's
  // half-open coverage interval. Round any insured fraction of a day up to one;
  // don't multiply benefits for days entirely before coverage or the wait ended.
  const eligibleStart = epoch(policy.startsAt) + (terms?.waitingHours ?? 0) * HOUR;
  const coveredDays =
    a.passed === true && Number.isSafeInteger(event.durationHours) && event.durationHours > 0
      ? Math.max(
          1,
          Math.ceil(
            Math.min(event.durationHours * HOUR, epoch(event.windowEnd) - eligibleStart) / DAY,
          ),
        )
      : 0;
  return {
    ruleVersion: RULE_VERSION,
    outcome,
    ruleResults,
    reviewReasons,
    severity,
    coveredDays,
    annualRemainingPaise,
    perEventRemainingPaise,
  };
}

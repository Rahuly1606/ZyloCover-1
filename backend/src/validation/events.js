import { z } from 'zod';
import { TYPES } from '../domain/planTerms.js';
import { CITIES } from '../models/User.js';
import { pagination } from './accounts.js';

export const SOURCES = Object.freeze(['simulated', 'live']);
export const EVENT_STATES = Object.freeze([
  'RECEIVED',
  'VALIDATED',
  'VERIFIED',
  'REJECTED',
  'PROCESSED',
  'FAILED',
]);
export const UNITS = Object.freeze(['mm', 'C', 'CPCB_AQI']);
export const AGGREGATIONS = Object.freeze(['total', 'sustained', 'average24h']);

// These are representation and plausibility limits, not eligibility triggers. A
// low reading is a valid environmental observation; plans decide its effect.
const timestamp = z.iso
  .datetime()
  .refine(
    (s) => /:\d{2}(?:\.\d{1,3})?Z$/.test(s) && Number.isFinite(Date.parse(s)),
    'Use UTC, to millisecond precision or less',
  );
export const observationInput = z.strictObject({
  type: z.enum(TYPES),
  city: z.enum(CITIES),
  value: z.number(),
  unit: z.enum(UNITS),
  durationHours: z.int().min(1).max(168),
  timestamp,
  aggregation: z.enum(AGGREGATIONS),
});
const measurements = Object.freeze({
  rain: { unit: 'mm', min: 0, max: 3000 },
  heat: { unit: 'C', min: -60, max: 65 },
  aqi: { unit: 'CPCB_AQI', min: 0, max: 500 },
});
export function inspectObservation(o, receivedAt) {
  const issues = [];
  const issue = (field, code, message) => issues.push({ field, code, message });
  const { unit, min, max } = measurements[o.type];
  if (o.unit !== unit)
    issue('unit', 'UNIT_MISMATCH', `The unit for this observation must be ${unit}.`);
  if (o.value < min || o.value > max)
    issue(
      'value',
      'IMPLAUSIBLE_VALUE',
      `The reading is outside the supported range (${min}–${max} ${unit}).`,
    );
  if (Date.parse(o.timestamp) > receivedAt.getTime())
    issue('timestamp', 'FUTURE_WINDOW', 'The observation window has not yet ended.');
  if (o.type === 'rain') {
    if (o.aggregation !== 'total')
      issue('aggregation', 'RAIN_TOTAL_REQUIRED', 'Rainfall must be a window total.');
    if (o.durationHours !== 24)
      issue('durationHours', 'RAIN_WINDOW', 'A rainfall total must cover exactly 24 hours.');
  } else if (o.type === 'heat' && o.aggregation !== 'sustained') {
    issue(
      'aggregation',
      'SUSTAINED_HEAT_REQUIRED',
      'Use the minimum reading across consecutive hourly temperatures, not a single maximum.',
    );
  } else if (o.type === 'aqi') {
    if (!['sustained', 'average24h'].includes(o.aggregation))
      issue(
        'aggregation',
        'AQI_AGGREGATION',
        'Use consecutive sustained CPCB AQI or a 24-hour CPCB AQI average.',
      );
    if (o.aggregation === 'average24h' && o.durationHours !== 24)
      issue('durationHours', 'AQI_AVERAGE_WINDOW', 'An average must cover exactly 24 hours.');
  }
  return issues;
}
const history = z.strictObject({
  ...pagination,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  type: z.enum(TYPES).optional(),
  source: z.enum(SOURCES).optional(),
});
export const conditionsQuery = history;
export const adminEventQuery = history.extend({
  city: z.enum(CITIES).optional(),
  status: z.enum(EVENT_STATES).optional(),
});
